import re
import shutil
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
    series: str | None
    destination: Path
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
    series_books: int
    new_authors: tuple[str, ...]
    existing_authors: tuple[str, ...]


def list_book_library() -> dict:
    """Return the existing author/series folder structure under TARGET_ROOT."""
    authors = []
    if not TARGET_ROOT.exists():
        return {"root": str(TARGET_ROOT), "available": False, "authors": authors}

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

    return {"root": str(TARGET_ROOT), "available": True, "authors": authors}


def clean_name(value: str) -> str:
    """Bereinigt ungültige Zeichen und überflüssige Leerzeichen für Pfadsegmente."""
    value = value.replace("ё", "е").replace("Ё", "Е")
    value = re.sub(r'[\\/:*?"<>|]+', " ", value)
    value = re.sub(r"\s+", " ", value).strip(" .")
    return value or "Unbekannt"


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


def create_sort_plan() -> BookSortPlan:
    """Build the same destination plan as sort_books without moving any files."""
    epub_files = sorted(SOURCE_DIR.glob("*.epub"))
    parsed = [(epub, *extract_metadata(epub)) for epub in epub_files]

    series_counts: dict[tuple[str, str], int] = {}
    for _, _, author, series in parsed:
        if series:
            key = (author.lower(), series.lower())
            series_counts[key] = series_counts.get(key, 0) + 1

    existing_authors = {p.name for p in TARGET_ROOT.iterdir() if p.is_dir()} if TARGET_ROOT.exists() else set()
    new_authors = set()
    matched_existing_authors = set()
    planned_targets = set()
    ready_books = 0
    already_exists = 0
    series_books = 0
    items = []

    for epub, title, author, series in parsed:
        use_series = series if (series and series_counts.get((author.lower(), series.lower()), 0) >= MIN_SERIES_BOOKS) else None
        dest_dir = TARGET_ROOT / author / use_series if use_series else TARGET_ROOT / author
        dest_file = dest_dir / f"{title}.epub"
        target_key = str(dest_file).lower()

        destination_exists = dest_file.exists()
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
        series_books=series_books,
        new_authors=tuple(sorted(new_authors)),
        existing_authors=tuple(sorted(matched_existing_authors)),
    )


def sort_books(output: TextIO | None = None):
    """Sortiert EPUBs in books/Autor/[Reihe/]Titel.epub mit Übersicht am Ende."""
    plan = create_sort_plan()

    for item in plan.items:
        if item.already_exists:
            status = "VORHANDEN"
        else:
            status = "TEST" if DRY_RUN else "OK"
            if not DRY_RUN:
                item.destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.move(str(item.source), str(item.destination))

        print(f"[{status:9}] {item.source.name} -> {item.destination}", file=output)

    print("\n" + "=" * 50, file=output)
    print(f"Modus:                 {'DRY RUN (Test)' if DRY_RUN else 'ECHTER LAUF'}", file=output)
    print(f"Bücher gesamt:         {plan.total_books}", file=output)
    print(f"Sortierbar / versch.:  {plan.books_to_move} (davon in Reihe: {plan.series_books})", file=output)
    print(f"Bereits vorhanden:     {plan.already_exists}", file=output)
    print(f"Neue Autorenordner:    {len(plan.new_authors)}", file=output)
    if plan.new_authors:
        print("  -> " + ", ".join(plan.new_authors), file=output)
    print(f"Bestehende Autoren:    {len(plan.existing_authors)}", file=output)
    if plan.existing_authors:
        print("  -> " + ", ".join(plan.existing_authors), file=output)
    print("=" * 50, file=output)


if __name__ == "__main__":
    sort_books()