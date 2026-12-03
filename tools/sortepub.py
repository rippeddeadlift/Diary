import re
import shutil
import unicodedata
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import TextIO
import xml.etree.ElementTree as ET

SOURCE_DIR = Path(r"C:\Users\ivank\Downloads")  
TARGET_ROOT = Path(r"F:\documents\Books")      
DRY_RUN = False     # True = Testlauf, keine Dateien verschieben
MIN_SERIES_BOOKS = 2  # Reihe als Unterordner nur ab X Büchern; auf 1 setzen für immer

# Eigene Normalisierungen / Aliase (Schlüssel kleingeschrieben)
AUTHOR_ALIASES: dict[str, str] = {
    "j.k. rowling": "J. K. Rowling",
    "j. k. rowling": "J. K. Rowling",
    "j k rowling": "J. K. Rowling",
    "joanna rowling": "J. K. Rowling",
    "joanne k rowling": "J. K. Rowling",
    "rowling, j k": "J. K. Rowling",
    "rowling, j. k.": "J. K. Rowling",
    "doyle, arthur conan sir": "Arthur Conan Doyle",
    "мария васильевна семено": "Мария Семенова",
    "мария васильевна семеновна": "Мария Семенова",
    "мария семеновна": "Мария Семенова",
    "роман евгеньевич суржиков": "Роман Суржиков",
}
_LATIN_PATH_TRANSLITERATIONS = str.maketrans({
    "ø": "o", "Ø": "O", "ł": "l", "Ł": "L", "đ": "d", "Đ": "D",
    "ð": "d", "Ð": "D", "þ": "th", "Þ": "Th", "æ": "ae", "Æ": "AE",
    "œ": "oe", "Œ": "OE", "ß": "ss", "ẞ": "SS", "ı": "i", "ĸ": "k",
    "ŧ": "t", "Ŧ": "T", "ŋ": "ng", "Ŋ": "NG",
})
_PATH_PUNCTUATION_TRANSLATIONS = str.maketrans({
    "‘": "'", "’": "'", "‚": "'", "‛": "'",
    "“": '"', "”": '"', "„": '"',
    "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "―": "-", "−": "-",
    "…": "...",
})


@dataclass(frozen=True)
class BookSortEntry:
    source: Path
    title: str
    author: str
    genre: str | None
    genre_candidates: tuple[str, ...]
    series: str | None
    destination: Path | None
    already_exists: bool
    skip_reason: str | None
    conflict_path: Path | None
    conflict_source: Path | None


@dataclass(frozen=True)
class BookSortPlan:
    source_folder: Path
    target_folder: Path
    items: tuple[BookSortEntry, ...]
    total_books: int
    books_to_move: int
    already_exists: int
    skipped: int
    series_books: int
    new_authors: tuple[str, ...]
    existing_authors: tuple[str, ...]
    existing_genres: tuple[str, ...]


GENRE_MARKERS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("Fantasy", ("fantasy", "fantast", "sword & sorcery", "sword and sorcery")),
    ("Science Fiction", ("science fiction", "sci-fi", "sci fi", "science-fiction", "space opera")),
    ("Mystery", ("mystery", "detective", "police procedural", "hard-boiled")),
    ("Thriller", ("thriller", "suspense", "psychological fiction")),
    ("Horror", ("horror",)),
    ("Crime", ("crime", "true crime")),
    ("Romance", ("romance",)),
    ("Historical Fiction", ("historical fiction",)),
    ("Dystopian", ("dystopian",)),
    ("Biography & Memoir", ("biography", "memoir")),
    ("Children's", ("children's", "children:", "juvenile fiction")),
    ("Young Adult", ("young adult",)),
    ("Action & Adventure", ("action & adventure", "action and adventure", "adventure")),
    ("Literary Fiction", ("literary fiction",)),
    ("Humor", ("humor", "humorous", "satire")),
)


def list_book_library() -> dict:
    """Return the folder tree and legacy author/series view under TARGET_ROOT."""
    authors = []
    if not TARGET_ROOT.exists():
        return {"root": str(TARGET_ROOT), "available": False, "authors": authors, "tree": []}

    def folder_tree(folder: Path) -> list[dict]:
        nodes = []
        for path in sorted(folder.iterdir(), key=lambda item: item.name.casefold()):
            if path.is_dir():
                nodes.append({
                    "name": path.name,
                    "books": sorted(
                        (entry.name for entry in path.iterdir() if entry.is_file() and entry.suffix.lower() == ".epub"),
                        key=str.casefold,
                    ),
                    "folders": folder_tree(path),
                })
        return nodes

    for author_dir in sorted((path for path in TARGET_ROOT.iterdir() if path.is_dir()), key=lambda path: path.name.casefold()):
        direct_books = []
        series_folders = []
        for entry in sorted(author_dir.iterdir(), key=lambda path: path.name.casefold()):
            if entry.is_file() and entry.suffix.lower() == ".epub":
                direct_books.append({"name": entry.name, "path": str(entry)})
            elif entry.is_dir():
                books = [
                    {"name": book.name, "path": str(book)}
                    for book in sorted(entry.iterdir(), key=lambda path: path.name.casefold())
                    if book.is_file() and book.suffix.lower() == ".epub"
                ]
                if books:
                    series_folders.append({"name": entry.name, "path": str(entry), "books": books})

        authors.append({
            "name": author_dir.name,
            "path": str(author_dir),
            "books": direct_books,
            "series": series_folders,
        })

    return {"root": str(TARGET_ROOT), "available": True, "authors": authors, "tree": folder_tree(TARGET_ROOT)}


def clean_name(value: str) -> str:
    """Bereinigt ungültige Zeichen und überflüssige Leerzeichen für Pfadsegmente."""
    value = value.replace("ё", "е").replace("Ё", "Е")
    value = re.sub(r'[\\/:*?"<>|]+', " ", value)
    value = re.sub(r"\s+", " ", value).strip(" .")
    return value or "Unbekannt"


def _normalize_path_component(value: str) -> str:
    translated = clean_name(value).translate(_LATIN_PATH_TRANSLITERATIONS).translate(
        _PATH_PUNCTUATION_TRANSLATIONS
    )
    normalized = []
    previous_character_was_latin = False
    for character in unicodedata.normalize("NFKD", translated):
        if unicodedata.combining(character):
            if not previous_character_was_latin:
                normalized.append(character)
            continue
        if character.isascii():
            normalized.append(character)
            previous_character_was_latin = character.isalpha()
        elif character.isspace():
            normalized.append(" ")
            previous_character_was_latin = False
        elif unicodedata.category(character)[0] in {"L", "M", "N"}:
            if unicodedata.name(character, "").startswith("LATIN "):
                raise ValueError(f"Unsupported Latin letter in path component: {character!r}")
            normalized.append(character)
            previous_character_was_latin = False
        else:
            normalized.append(character)
            previous_character_was_latin = False

    result = unicodedata.normalize("NFC", "".join(normalized))
    result = re.sub(r"\s+", " ", result).strip(" .")
    if not result:
        raise ValueError(f"Path component contains no supported characters: {value!r}")
    return result


def clean_genre(value: str | None) -> str | None:
    if not value or not value.strip():
        return None
    if not value.strip(" ."):
        raise ValueError("A genre name cannot consist only of dots or spaces.")
    genre = clean_name(value)
    if genre == "Unbekannt" and value.strip().casefold() not in {"unbekannt", "unknown"}:
        raise ValueError("The genre name contains no usable characters.")
    return genre


def _normalized_name(value: str) -> str:
    transliterated = value.translate(_LATIN_PATH_TRANSLITERATIONS)
    decomposed = unicodedata.normalize("NFKD", transliterated.casefold())
    without_marks = "".join(character for character in decomposed if not unicodedata.combining(character))
    return re.sub(r"\s+", " ", re.sub(r"[^\w]+", " ", without_marks)).strip()


def _same_name(left: str, right: str) -> bool:
    return _normalized_name(left) == _normalized_name(right)


def _move_without_overwrite(source: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    created_destination = False
    try:
        with source.open("rb") as source_file:
            with destination.open("xb") as destination_file:
                created_destination = True
                shutil.copyfileobj(source_file, destination_file)
        shutil.copystat(source, destination)
    except OSError as exc:
        if created_destination:
            try:
                destination.unlink()
            except FileNotFoundError:
                pass
            except OSError as cleanup_error:
                raise OSError(
                    f"Transfer failed and the incomplete destination could not be removed: {destination}: {cleanup_error}"
                ) from exc
        raise

    try:
        source.unlink()
    except OSError as exc:
        try:
            destination.unlink()
        except OSError as cleanup_error:
            raise OSError(
                f"Source could not be removed after copying; both copies were kept: {source}, {destination}. "
                f"Destination cleanup failed: {cleanup_error}"
            ) from exc
        raise OSError(f"Source could not be removed after copying; destination copy was rolled back: {source}") from exc


def normalize_initials(name: str) -> str:
    """Vereinheitlicht Initialen wie 'J.K.' oder 'J K' zu 'J. K.'."""
    name = re.sub(r"\b([A-Za-zА-Яа-яЁё])\.(?=[A-Za-zА-Яа-яЁё])", r"\1. ", name)
    name = re.sub(r"(?<!\w)([A-Za-zА-Яа-яЁё])(?:\s+([A-Za-zА-Яа-яЁё]))+(?!\w)", lambda m: " ".join(f"{c}." for c in m.group(0).split()), name)
    return re.sub(r"\s+", " ", name).strip()


def normalize_author(raw_author: str) -> str:
    """Vereinheitlicht Autorennamen inklusive Initialen, Kommas und Alias-Mapping."""
    author = re.sub(r"\[.*?\]", "", raw_author).strip()
    author = author.replace("_", " ")
    author = re.sub(r"\s+", " ", author).strip()

    if ";" in author:
        author = author.split(";")[0].strip()

    # Bei mehreren durch Komma getrennten Namen nur bei "Nachname, Vorname" drehen
    if "," in author:
        parts = [p.strip() for p in author.split(",") if p.strip()]
        if len(parts) == 2:
            author = f"{parts[1]} {parts[0]}"
        elif len(parts) > 2:
            author = parts[0]

    author = re.sub(r"\bSir\b", "", author, flags=re.IGNORECASE).strip()

    if author.isupper():
        author = author.title()

    author = normalize_initials(author)
    cleaned = clean_name(author)

    key = cleaned.lower().replace(".", "").strip()
    if key in AUTHOR_ALIASES:
        return AUTHOR_ALIASES[key]
    return AUTHOR_ALIASES.get(cleaned.lower(), cleaned)


def clean_series(raw_series: str | None, author: str) -> str | None:
    """Bereinigt Reihennamen und entfernt Bandnummern am Ende."""
    if not raw_series:
        return None
    series = raw_series.replace("_", " ").strip()
    series = re.sub(r"\s*(?:#|Book|Vol\.?|Band|Teil)\s*\d+.*$", "", series, flags=re.IGNORECASE).strip()
    series = re.sub(r"\s+\d+$", "", series).strip()
    if not series or series.lower() == author.lower():
        return None
    return clean_name(series)


def detect_series_from_text(text: str) -> str | None:
    """Sucht nach Reihenhinweisen in Klammern oder typischen Mustern."""
    match = re.search(r"\(([^()]+?)(?:,\s*(?:Book|Vol\.?|Band|#)\s*[\dIVX]+|\s*#\s*\d+)\)", text, flags=re.IGNORECASE)
    if match:
        return clean_series(match.group(1), "")
    return None


def clean_title(raw_title: str, author: str, series: str | None) -> str:
    """Entfernt Reihen-Zusätze, Klammern und vorangestellte Autorennamen aus dem Titel."""
    title = raw_title.replace("_", ": ")

    author_parts = author.split()
    if len(author_parts) >= 2:
        last_name = re.escape(author_parts[-1])
        first_name = re.escape(author_parts[0])
        title = re.sub(
            rf"^(?:{last_name},?\s*{first_name}|{first_name}\s+{last_name})\s*[-–:]\s*",
            "",
            title,
            flags=re.IGNORECASE,
        )

    title = re.sub(r"\s*\([^)]*\)\s*$", "", title)
    title = re.sub(r"^(?:[A-Z]{2,5}\s*\d+\s*[-–]\s*)", "", title)
    title = re.sub(r"^.*?\bBook\s+(?:One|Two|Three|Four|Five|\d+|[IVX]+)\s*[-–:]\s*", "", title, flags=re.IGNORECASE)
    title = re.sub(r":\s*(?:A Novel|Book\s+.*|The\s+First\s+Law.*|Dungeon\s+Crawler.*)$", "", title, flags=re.IGNORECASE)

    if series:
        title = re.sub(rf"\s*[-–:]\s*{re.escape(series)}$", "", title, flags=re.IGNORECASE)

    return clean_name(title)


def parse_from_filename(epub_path: Path) -> tuple[str, str, str | None]:
    """Extrahiert Titel, Autor und ggf. Reihe aus dem Dateinamen."""
    parts = [p.strip() for p in epub_path.stem.split(" -- ")]
    if len(parts) >= 2:
        raw_title = parts[0]
        raw_author = parts[1]
        raw_series = parts[2] if len(parts) >= 3 else None
        return raw_title, raw_author, raw_series
    return epub_path.stem, "Unbekannt", None


def extract_metadata(epub_path: Path) -> tuple[str, str, str | None]:
    """Liest Titel, Autor und Reihe aus EPUB-Metadaten mit Fallback auf den Dateinamen."""
    fb_title, fb_author, fb_series = parse_from_filename(epub_path)
    title, author, series = fb_title, fb_author, fb_series

    try:
        with zipfile.ZipFile(epub_path, "r") as zf:
            container = ET.fromstring(zf.read("META-INF/container.xml"))
            rootfile = container.find(".//{*}rootfile")
            if rootfile is not None:
                opf = ET.fromstring(zf.read(rootfile.attrib["full-path"]))
                t_el = opf.find(".//{http://purl.org/dc/elements/1.1/}title")
                a_el = opf.find(".//{http://purl.org/dc/elements/1.1/}creator")

                if t_el is not None and t_el.text and len(t_el.text.strip()) > 1:
                    title = t_el.text.strip()
                if a_el is not None and a_el.text and len(a_el.text.strip()) > 1:
                    author = a_el.text.strip()

                # Calibre- oder EPUB3-Reihe suchen
                meta_series = opf.find(".//{*}meta[@name='calibre:series']")
                if meta_series is not None and meta_series.attrib.get("content"):
                    series = meta_series.attrib["content"].strip()
                else:
                    coll = opf.find(".//{http://purl.org/dc/elements/1.1/}relation")
                    if coll is not None and coll.text:
                        series = coll.text.strip()
    except (zipfile.BadZipFile, KeyError, ET.ParseError):
        pass

    norm_author = normalize_author(author)
    detected_series = series or detect_series_from_text(title) or detect_series_from_text(fb_title)
    norm_series = clean_series(detected_series, norm_author)
    norm_title = clean_title(title, norm_author, norm_series)
    return norm_title, norm_author, norm_series


def extract_genre_candidates(epub_path: Path) -> tuple[str, ...]:
    """Return recognized genre labels from EPUB subject metadata."""
    subjects = []
    try:
        with zipfile.ZipFile(epub_path, "r") as zf:
            container = ET.fromstring(zf.read("META-INF/container.xml"))
            rootfile = container.find(".//{*}rootfile")
            if rootfile is not None:
                opf = ET.fromstring(zf.read(rootfile.attrib["full-path"]))
                subjects = [
                    element.text.strip()
                    for element in opf.findall(".//{http://purl.org/dc/elements/1.1/}subject")
                    if element.text and element.text.strip()
                ]
    except (zipfile.BadZipFile, KeyError, ET.ParseError):
        return ()

    found = set()
    for subject in subjects:
        normalized = re.sub(r"\s+", " ", subject.casefold()).strip()
        for genre, markers in GENRE_MARKERS:
            if any(marker in normalized for marker in markers):
                found.add(genre)
    return tuple(sorted(found, key=str.casefold))


def create_sort_plan(genre_overrides: dict[str, str] | None = None) -> BookSortPlan:
    """Build the same destination plan as sort_books without moving any files."""
    epub_files = sorted(SOURCE_DIR.glob("*.epub"))
    parsed = [(epub, *extract_metadata(epub), extract_genre_candidates(epub)) for epub in epub_files]
    overrides = genre_overrides or {}
    source_names = {epub.name for epub in epub_files}
    if set(overrides) - source_names:
        raise ValueError("The source folder changed since preview; refresh it before sorting.")

    series_counts: dict[tuple[str, str], int] = {}
    for _, _, author, series, _ in parsed:
        if series:
            key = (author.lower(), series.lower())
            series_counts[key] = series_counts.get(key, 0) + 1

    existing_authors = set()
    existing_book_keys = set()
    existing_book_paths: dict[tuple[str, str], Path] = {}
    existing_genres = set()
    if TARGET_ROOT.exists():
        for epub in TARGET_ROOT.rglob("*.epub"):
            parts = epub.relative_to(TARGET_ROOT).parts
            metadata_author = extract_metadata(epub)[1]
            if len(parts) >= 3 and _same_name(parts[1], metadata_author):
                existing_authors.add(normalize_author(parts[1]))
                existing_genres.add(clean_name(parts[0]))
            elif parts:
                existing_authors.add(normalize_author(parts[0]))
            author_candidates = {parts[0]} if parts else set()
            if len(parts) >= 3:
                author_candidates.add(parts[1])
            for candidate_author in author_candidates:
                key = (_normalized_name(candidate_author), _normalized_name(clean_name(epub.stem)))
                existing_book_keys.add(key)
                existing_book_paths.setdefault(key, epub)
    new_authors = set()
    matched_existing_authors = set()
    planned_targets: dict[str, Path] = {}
    planned_book_keys: dict[tuple[str, str], Path] = {}
    ready_books = 0
    already_exists = 0
    skipped = 0
    series_books = 0
    items = []

    for epub, title, author, series, genre_candidates in parsed:
        suggested_genre = genre_candidates[0] if len(genre_candidates) == 1 else None
        book_key = (_normalized_name(author), _normalized_name(title))
        existing_path = existing_book_paths.get(book_key)
        duplicate_source = planned_book_keys.get(book_key)
        if existing_path or duplicate_source:
            already_exists += 1
            items.append(
                BookSortEntry(
                    source=epub,
                    title=title,
                    author=author,
                    genre=None,
                    genre_candidates=genre_candidates,
                    series=series,
                    destination=existing_path,
                    already_exists=True,
                    skip_reason="destination_exists" if existing_path else "duplicate_target",
                    conflict_path=existing_path,
                    conflict_source=duplicate_source,
                )
            )
            continue

        planned_book_keys[book_key] = epub
        selected_genre = overrides.get(epub.name, suggested_genre)
        genre = clean_genre(selected_genre)
        if genre is None:
            skipped += 1
            items.append(
                BookSortEntry(
                    source=epub,
                    title=title,
                    author=author,
                    genre=None,
                    genre_candidates=genre_candidates,
                    series=series,
                    destination=None,
                    already_exists=False,
                    skip_reason="genre_not_selected",
                    conflict_path=None,
                    conflict_source=None,
                )
            )
            continue
        genre = _normalize_path_component(genre)
        use_series = series if (series and series_counts.get((author.lower(), series.lower()), 0) >= MIN_SERIES_BOOKS) else None
        author_folder = _normalize_path_component(author)
        series_folder = _normalize_path_component(use_series) if use_series else None
        dest_dir = (
            TARGET_ROOT / genre / author_folder / series_folder
            if series_folder
            else TARGET_ROOT / genre / author_folder
        )
        dest_file = dest_dir / f"{_normalize_path_component(title)}.epub"
        target_key = str(dest_file).lower()

        destination_exists = dest_file.exists() or book_key in existing_book_keys
        duplicate_target = target_key in planned_targets
        conflict_path = dest_file if dest_file.exists() else existing_book_paths.get(book_key)
        conflict_source = planned_targets.get(target_key)
        if destination_exists or duplicate_target:
            already_exists += 1
            skip_reason = "destination_exists" if destination_exists else "duplicate_target"
        else:
            ready_books += 1
            if use_series:
                series_books += 1
            planned_targets[target_key] = epub
            skip_reason = None

            if author in existing_authors:
                matched_existing_authors.add(author)
            else:
                new_authors.add(author)

        items.append(
            BookSortEntry(
                source=epub,
                title=title,
                author=author,
                genre=genre,
                genre_candidates=genre_candidates,
                series=use_series,
                destination=dest_file,
                already_exists=skip_reason is not None,
                skip_reason=skip_reason,
                conflict_path=conflict_path,
                conflict_source=conflict_source,
            )
        )

    return BookSortPlan(
        source_folder=SOURCE_DIR,
        target_folder=TARGET_ROOT,
        items=tuple(items),
        total_books=len(parsed),
        books_to_move=ready_books,
        already_exists=already_exists,
        skipped=skipped,
        series_books=series_books,
        new_authors=tuple(sorted(new_authors)),
        existing_authors=tuple(sorted(matched_existing_authors)),
        existing_genres=tuple(sorted(existing_genres, key=str.casefold)),
    )


def sort_books(output: TextIO | None = None, genre_overrides: dict[str, str] | None = None):
    """Sortiert neue EPUBs in books/Genre/Autor/[Reihe/]Titel.epub."""
    plan = create_sort_plan(genre_overrides)
    source_names = {item.source.name for item in plan.items}
    if set(genre_overrides or {}) != source_names:
        raise ValueError("The incoming batch changed since review; refresh the preview and classify every book.")
    if plan.skipped:
        raise ValueError(f"Transfer blocked: {plan.skipped} book(s) still have no confirmed genre.")
    if plan.books_to_move + plan.already_exists != plan.total_books:
        raise ValueError("Transfer blocked: not every book in the incoming batch is ready.")

    moved: list[tuple[Path, Path]] = []
    try:
        for item in plan.items:
            if item.skip_reason in {"destination_exists", "duplicate_target"}:
                continue
            if DRY_RUN:
                continue
            if not item.source.is_file():
                raise FileNotFoundError(f"Incoming book disappeared before transfer: {item.source}")
            if item.destination.exists():
                raise FileExistsError(f"Destination became occupied before transfer: {item.destination}")
            item.destination.parent.mkdir(parents=True, exist_ok=True)
            _move_without_overwrite(item.source, item.destination)
            moved.append((item.source, item.destination))
    except OSError as exc:
        rollback_errors = []
        for source, destination in reversed(moved):
            try:
                source.parent.mkdir(parents=True, exist_ok=True)
                _move_without_overwrite(destination, source)
            except OSError as rollback_error:
                rollback_errors.append(f"{destination} -> {source}: {rollback_error}")
        if rollback_errors:
            details = "; ".join(rollback_errors)
            raise OSError(f"Transfer failed: {exc}. Rollback also failed for: {details}") from exc
        raise

    status = "TEST" if DRY_RUN else "OK"
    for item in plan.items:
        if item.skip_reason in {"destination_exists", "duplicate_target"}:
            conflict = item.conflict_path or item.conflict_source or item.destination
            print(f"[{'DUPLIKAT':9}] {item.source.name} -> übersprungen ({conflict})", file=output)
        else:
            print(f"[{status:9}] {item.source.name} -> {item.destination}", file=output)

    print("\n" + "=" * 50, file=output)
    print(f"Modus:                 {'DRY RUN (Test)' if DRY_RUN else 'ECHTER LAUF'}", file=output)
    print(f"Bücher gesamt:         {plan.total_books}", file=output)
    print(f"Verschoben:            {plan.books_to_move} (davon in Reihe: {plan.series_books})", file=output)
    print(f"Duplikate überspr.:    {plan.already_exists}", file=output)
    print("Transfer vollständig:  Ja", file=output)
    print(f"Neue Autorenordner:    {len(plan.new_authors)}", file=output)
    if plan.new_authors:
        print("  -> " + ", ".join(plan.new_authors), file=output)
    print(f"Bestehende Autoren:    {len(plan.existing_authors)}", file=output)
    if plan.existing_authors:
        print("  -> " + ", ".join(plan.existing_authors), file=output)
    print("=" * 50, file=output)


if __name__ == "__main__":
    sort_books()