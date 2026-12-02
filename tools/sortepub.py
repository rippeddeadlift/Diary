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


@dataclass(frozen=True)
class LibrarySortEntry:
    source: Path
    relative_path: str
    title: str
    author: str
    series: str | None
    genre_candidates: tuple[str, ...]
    suggested_genre: str | None
    genre: str | None
    destination: Path | None
    skip_reason: str | None


@dataclass(frozen=True)
class LibrarySortPlan:
    source_folder: Path
    items: tuple[LibrarySortEntry, ...]
    books_to_move: int
    skipped: int
    already_sorted: int
    conflicts: int
    empty_directories_to_remove: int
    genres: tuple[str, ...]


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
    transliterated = value.translate(str.maketrans({
        "ø": "o", "Ø": "o", "ł": "l", "Ł": "l", "đ": "d", "Đ": "d",
        "ð": "d", "Ð": "d", "þ": "th", "Þ": "th", "æ": "ae", "Æ": "ae",
        "œ": "oe", "Œ": "oe",
    }))
    decomposed = unicodedata.normalize("NFKD", transliterated.casefold())
    without_marks = "".join(character for character in decomposed if not unicodedata.combining(character))
    return re.sub(r"\s+", " ", re.sub(r"[^\w]+", " ", without_marks)).strip()


def _same_name(left: str, right: str) -> bool:
    return _normalized_name(left) == _normalized_name(right)


def _empty_directories(root: Path) -> tuple[Path, ...]:
    directories = sorted(
        (path for path in root.rglob("*") if path.is_dir() and not path.is_symlink()),
        key=lambda path: len(path.parts),
        reverse=True,
    )
    removable = set()
    for folder in directories:
        entries = list(folder.iterdir())
        if all(entry.is_dir() and not entry.is_symlink() and entry in removable for entry in entries):
            removable.add(folder)
    return tuple(sorted(removable, key=lambda path: len(path.parts), reverse=True))


def _remove_empty_directories(root: Path) -> int:
    directories = _empty_directories(root)
    for folder in directories:
        folder.rmdir()
    return len(directories)


def _available_library_destination(destination: Path, planned_targets: set[str], source: Path) -> Path:
    candidate = destination
    index = 2
    source_key = str(source.resolve()).casefold()
    while (
        str(candidate.resolve()).casefold() in planned_targets
        or (candidate.exists() and str(candidate.resolve()).casefold() != source_key)
    ):
        candidate = destination.with_name(f"{destination.stem} ({index}){destination.suffix}")
        index += 1
    return candidate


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
    if TARGET_ROOT.exists():
        for epub in TARGET_ROOT.rglob("*.epub"):
            parts = epub.relative_to(TARGET_ROOT).parts
            metadata_author = extract_metadata(epub)[1]
            if len(parts) >= 3 and _same_name(parts[1], metadata_author):
                existing_authors.add(normalize_author(parts[1]))
            elif parts:
                existing_authors.add(normalize_author(parts[0]))
            author_candidates = {parts[0]} if parts else set()
            if len(parts) >= 3:
                author_candidates.add(parts[1])
            existing_book_keys.update(
                (_normalized_name(author), _normalized_name(clean_name(epub.stem)))
                for author in author_candidates
            )
    new_authors = set()
    matched_existing_authors = set()
    planned_targets = set()
    ready_books = 0
    already_exists = 0
    skipped = 0
    series_books = 0
    items = []

    for epub, title, author, series, genre_candidates in parsed:
        suggested_genre = genre_candidates[0] if len(genre_candidates) == 1 else None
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
                )
            )
            continue
        use_series = series if (series and series_counts.get((author.lower(), series.lower()), 0) >= MIN_SERIES_BOOKS) else None
        dest_dir = TARGET_ROOT / genre / author / use_series if use_series else TARGET_ROOT / genre / author
        dest_file = dest_dir / f"{title}.epub"
        target_key = str(dest_file).lower()

        destination_exists = dest_file.exists() or (_normalized_name(author), _normalized_name(title)) in existing_book_keys
        duplicate_target = target_key in planned_targets
        if destination_exists or duplicate_target:
            already_exists += 1
            skip_reason = "destination_exists" if destination_exists else "duplicate_target"
        else:
            ready_books += 1
            if use_series:
                series_books += 1
            planned_targets.add(target_key)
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
    )


def create_library_sort_plan(genre_overrides: dict[str, str] | None = None) -> LibrarySortPlan:
    """Build a reviewable plan to reorganize EPUBs already in TARGET_ROOT."""
    if not TARGET_ROOT.exists():
        raise FileNotFoundError(f"Library folder does not exist: {TARGET_ROOT}")

    epub_files = sorted(TARGET_ROOT.rglob("*.epub"), key=lambda path: str(path).casefold())
    parsed = []
    valid_paths = set()
    overrides = genre_overrides or {}

    for epub in epub_files:
        relative_path = epub.relative_to(TARGET_ROOT).as_posix()
        valid_paths.add(relative_path)
        title, author, series = extract_metadata(epub)
        genres = extract_genre_candidates(epub)
        parts = epub.relative_to(TARGET_ROOT).parts
        existing_genre = None
        if len(parts) >= 4 and _same_name(parts[-3], author):
            author = normalize_author(parts[-3])
            series = series or clean_series(parts[-2], author)
        if len(parts) >= 3 and _same_name(parts[1], author):
            existing_genre = clean_name(parts[0])
            author = normalize_author(parts[1])
        elif len(parts) >= 3 and _same_name(parts[-3], author):
            author = normalize_author(parts[-3])
            series = series or clean_series(parts[-2], author)
        elif len(parts) == 2 and _same_name(parts[0], author):
            author = normalize_author(parts[0])
        suggested_genre = existing_genre or (genres[0] if len(genres) == 1 else None)
        parsed.append((epub, relative_path, title, author, series, genres, suggested_genre))

    unknown_override_paths = set(overrides) - valid_paths
    if unknown_override_paths:
        raise ValueError("The library changed since preview; refresh the genre review before sorting.")

    series_counts: dict[tuple[str, str], int] = {}
    for _, _, _, author, series, _, _ in parsed:
        if series:
            key = (author.casefold(), series.casefold())
            series_counts[key] = series_counts.get(key, 0) + 1

    items = []
    genres = set()
    planned_targets = set()
    books_to_move = already_sorted = conflicts = skipped = 0

    for epub, relative_path, title, author, series, candidates, suggested in parsed:
        selected = overrides.get(relative_path, suggested)
        genre = clean_genre(selected)
        if genre is None:
            skipped += 1
            items.append(LibrarySortEntry(
                source=epub,
                relative_path=relative_path,
                title=title,
                author=author,
                series=series,
                genre_candidates=candidates,
                suggested_genre=suggested,
                genre=None,
                destination=None,
                skip_reason="genre_not_selected",
            ))
            continue

        genres.add(genre)
        use_series = series if series and series_counts.get((author.casefold(), series.casefold()), 0) >= MIN_SERIES_BOOKS else None
        dest_dir = TARGET_ROOT / genre / author / use_series if use_series else TARGET_ROOT / genre / author
        destination = dest_dir / f"{title}.epub"
        source_key = str(epub.resolve()).casefold()
        destination_key = str(destination.resolve()).casefold()

        if source_key == destination_key:
            skip_reason = "already_sorted"
            already_sorted += 1
        else:
            destination = _available_library_destination(destination, planned_targets, epub)
            destination_key = str(destination.resolve()).casefold()
            if source_key == destination_key:
                skip_reason = "already_sorted"
                already_sorted += 1
            else:
                skip_reason = None
                books_to_move += 1
                planned_targets.add(destination_key)

        items.append(LibrarySortEntry(
            source=epub,
            relative_path=relative_path,
            title=title,
            author=author,
            series=use_series,
            genre_candidates=candidates,
            suggested_genre=suggested,
            genre=genre,
            destination=destination,
            skip_reason=skip_reason,
        ))

    return LibrarySortPlan(
        source_folder=TARGET_ROOT,
        items=tuple(items),
        books_to_move=books_to_move,
        skipped=skipped,
        already_sorted=already_sorted,
        conflicts=conflicts,
        empty_directories_to_remove=len(_empty_directories(TARGET_ROOT)),
        genres=tuple(sorted(genres, key=str.casefold)),
    )


def sort_library(genre_overrides: dict[str, str], output: TextIO | None = None):
    """Move reviewed library EPUBs into Genre/Author/[Series]/Title folders."""
    plan = create_library_sort_plan(genre_overrides)
    for item in plan.items:
        if item.skip_reason == "genre_not_selected":
            status = "SKIP"
        elif item.skip_reason == "already_sorted":
            status = "OK"
        elif item.skip_reason:
            status = "VORHANDEN"
        else:
            item.destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(item.source), str(item.destination))
            status = "OK"
        destination = str(item.destination) if item.destination else "Genre nicht ausgewählt"
        print(f"[{status:9}] {item.source} -> {destination}", file=output)

    removed_directories = _remove_empty_directories(TARGET_ROOT)
    print("\n" + "=" * 50, file=output)
    print(f"Bücher gesamt:         {len(plan.items)}", file=output)
    print(f"Verschoben:            {plan.books_to_move}", file=output)
    print(f"Bereits sortiert:      {plan.already_sorted}", file=output)
    print(f"Übersprungen:          {plan.skipped}", file=output)
    print(f"Zielkonflikte:         {plan.conflicts}", file=output)
    print(f"Leere Ordner entfernt: {removed_directories}", file=output)
    print("=" * 50, file=output)


def sort_books(output: TextIO | None = None, genre_overrides: dict[str, str] | None = None):
    """Sortiert neue EPUBs in books/Genre/Autor/[Reihe/]Titel.epub."""
    plan = create_sort_plan(genre_overrides)

    for item in plan.items:
        if item.skip_reason == "genre_not_selected":
            status = "SKIP"
        elif item.already_exists:
            status = "VORHANDEN"
        else:
            status = "TEST" if DRY_RUN else "OK"
            if not DRY_RUN and item.destination:
                item.destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(item.source), str(item.destination))

        destination = str(item.destination) if item.destination else "Genre nicht ausgewählt"
        print(f"[{status:9}] {item.source.name} -> {destination}", file=output)

    print("\n" + "=" * 50, file=output)
    print(f"Modus:                 {'DRY RUN (Test)' if DRY_RUN else 'ECHTER LAUF'}", file=output)
    print(f"Bücher gesamt:         {plan.total_books}", file=output)
    print(f"Sortierbar / versch.:  {plan.books_to_move} (davon in Reihe: {plan.series_books})", file=output)
    print(f"Bereits vorhanden:     {plan.already_exists}", file=output)
    print(f"Ohne Genre überspr.:   {plan.skipped}", file=output)
    print(f"Neue Autorenordner:    {len(plan.new_authors)}", file=output)
    if plan.new_authors:
        print("  -> " + ", ".join(plan.new_authors), file=output)
    print(f"Bestehende Autoren:    {len(plan.existing_authors)}", file=output)
    if plan.existing_authors:
        print("  -> " + ", ".join(plan.existing_authors), file=output)
    print("=" * 50, file=output)


if __name__ == "__main__":
    sort_books()