from __future__ import annotations

import zipfile
from io import StringIO

from tools import sortepub


def write_epub(path, title, author="Ada Author", subjects=(), series=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    series_meta = f'<meta name="calibre:series" content="{series}" />' if series else ""
    subject_elements = "".join(f"<dc:subject>{subject}</dc:subject>" for subject in subjects)
    opf = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<package xmlns="http://www.idpf.org/2007/opf" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/">'
        f"<metadata><dc:title>{title}</dc:title><dc:creator>{author}</dc:creator>"
        f"{subject_elements}{series_meta}</metadata></package>"
    )
    container = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
        '<rootfiles><rootfile full-path="OEBPS/content.opf" /></rootfiles></container>'
    )
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("META-INF/container.xml", container)
        archive.writestr("OEBPS/content.opf", opf)


def test_genre_candidates_ignore_non_genre_subjects(tmp_path):
    epub = tmp_path / "book.epub"
    write_epub(epub, "Book", subjects=("Fantasy fiction", "United States", "Fiction - General"))

    assert sortepub.extract_genre_candidates(epub) == ("Fantasy",)


def test_new_book_sort_plan_uses_genre_before_author_and_title(tmp_path, monkeypatch):
    source = tmp_path / "downloads"
    target = tmp_path / "library"
    write_epub(source / "Book.epub", "Book", subjects=("Science Fiction",))
    monkeypatch.setattr(sortepub, "SOURCE_DIR", source)
    monkeypatch.setattr(sortepub, "TARGET_ROOT", target)

    plan = sortepub.create_sort_plan()

    assert plan.items[0].genre == "Science Fiction"
    assert plan.items[0].destination == target / "Science Fiction" / "Ada Author" / "Book.epub"


def test_new_book_without_clear_genre_waits_for_a_manual_choice(tmp_path, monkeypatch):
    source = tmp_path / "downloads"
    target = tmp_path / "library"
    write_epub(source / "Book.epub", "Book", subjects=("Fantasy", "Mystery"))
    monkeypatch.setattr(sortepub, "SOURCE_DIR", source)
    monkeypatch.setattr(sortepub, "TARGET_ROOT", target)

    unreviewed = sortepub.create_sort_plan()
    reviewed = sortepub.create_sort_plan({"Book.epub": "Mystery"})

    assert unreviewed.skipped == 1
    assert unreviewed.items[0].destination is None
    assert reviewed.items[0].destination == target / "Mystery" / "Ada Author" / "Book.epub"


def test_library_sort_review_allows_custom_genres_and_skips(tmp_path, monkeypatch):
    root = tmp_path / "library"
    write_epub(root / "Old Author" / "Book.epub", "Book", subjects=("Fantasy", "Mystery"))
    write_epub(root / "Old Author" / "Unclassified.epub", "Unclassified")
    monkeypatch.setattr(sortepub, "TARGET_ROOT", root)

    plan = sortepub.create_library_sort_plan({
        "Old Author/Book.epub": "Weird Fiction",
        "Old Author/Unclassified.epub": "",
    })

    book = next(item for item in plan.items if item.title == "Book")
    unclassified = next(item for item in plan.items if item.title == "Unclassified")
    assert book.genre_candidates == ("Fantasy", "Mystery")
    assert book.destination == root / "Weird Fiction" / "Ada Author" / "Book.epub"
    assert unclassified.destination is None
    assert unclassified.skip_reason == "genre_not_selected"
    assert plan.books_to_move == 1
    assert plan.skipped == 1

    sortepub.sort_library(
        {"Old Author/Book.epub": "Weird Fiction", "Old Author/Unclassified.epub": ""},
        output=StringIO(),
    )

    assert (root / "Weird Fiction" / "Ada Author" / "Book.epub").is_file()
    assert (root / "Old Author" / "Unclassified.epub").is_file()


def test_library_sort_preserves_series_and_detects_already_sorted_books(tmp_path, monkeypatch):
    root = tmp_path / "library"
    write_epub(root / "Old Author" / "one.epub", "Book One", subjects=("Fantasy",), series="Saga")
    write_epub(root / "Old Author" / "two.epub", "Book Two", subjects=("Fantasy",), series="Saga")
    monkeypatch.setattr(sortepub, "TARGET_ROOT", root)

    sortepub.sort_library({
        "Old Author/one.epub": "Fantasy",
        "Old Author/two.epub": "Fantasy",
    }, output=StringIO())
    plan = sortepub.create_library_sort_plan()

    assert plan.books_to_move == 0
    assert plan.already_sorted == 2
    assert (root / "Fantasy" / "Ada Author" / "Saga" / "Book One.epub").is_file()


def test_library_sort_recognizes_accented_author_folder_as_existing_genre_path(tmp_path, monkeypatch):
    root = tmp_path / "library"
    epub = root / "Crime" / "Jo Nesbø" / "Book.epub"
    write_epub(epub, "Book", author="Jo Nesbo")
    monkeypatch.setattr(sortepub, "TARGET_ROOT", root)

    plan = sortepub.create_library_sort_plan()

    assert plan.items[0].suggested_genre == "Crime"
    assert plan.items[0].destination == epub
    assert plan.items[0].skip_reason == "already_sorted"


def test_library_sort_renames_duplicate_destination_instead_of_skipping_book(tmp_path, monkeypatch):
    root = tmp_path / "library"
    existing = root / "Fantasy" / "Ada Author" / "Book.epub"
    source = root / "Old Author" / "Book.epub"
    write_epub(existing, "Book")
    write_epub(source, "Book")
    monkeypatch.setattr(sortepub, "TARGET_ROOT", root)

    plan = sortepub.create_library_sort_plan({"Old Author/Book.epub": "Fantasy"})
    duplicate = next(item for item in plan.items if item.relative_path == "Old Author/Book.epub")

    assert duplicate.destination == root / "Fantasy" / "Ada Author" / "Book (2).epub"
    assert duplicate.skip_reason is None

    sortepub.sort_library({"Old Author/Book.epub": "Fantasy"}, output=StringIO())

    assert existing.is_file()
    assert (root / "Fantasy" / "Ada Author" / "Book (2).epub").is_file()
    assert not source.exists()
    rerun_plan = sortepub.create_library_sort_plan({"Fantasy/Ada Author/Book (2).epub": "Fantasy"})
    assert rerun_plan.books_to_move == 0


def test_library_sort_removes_only_empty_directories_even_when_no_books_move(tmp_path, monkeypatch):
    root = tmp_path / "library"
    write_epub(root / "Fantasy" / "Ada Author" / "Book.epub", "Book", subjects=("Fantasy",))
    (root / "Empty Author").mkdir(parents=True)
    (root / "Old Author" / "Empty Series").mkdir(parents=True)
    (root / "Unclassified Author").mkdir(parents=True)
    (root / "Unclassified Author" / "notes.txt").write_text("keep", encoding="utf-8")
    monkeypatch.setattr(sortepub, "TARGET_ROOT", root)

    plan = sortepub.create_library_sort_plan()
    assert plan.books_to_move == 0
    assert plan.empty_directories_to_remove == 3

    output = StringIO()
    sortepub.sort_library({}, output=output)

    assert not (root / "Empty Author").exists()
    assert not (root / "Old Author").exists()
    assert (root / "Unclassified Author" / "notes.txt").is_file()
    assert "Leere Ordner entfernt: 3" in output.getvalue()


def test_library_tree_reports_genre_author_and_series_folders(tmp_path, monkeypatch):
    root = tmp_path / "library"
    write_epub(root / "Fantasy" / "Ada Author" / "Saga" / "Book.epub", "Book")
    monkeypatch.setattr(sortepub, "TARGET_ROOT", root)

    tree = sortepub.list_book_library()["tree"]

    assert tree == [{
        "name": "Fantasy",
        "books": [],
        "folders": [{
            "name": "Ada Author",
            "books": [],
            "folders": [{
                "name": "Saga",
                "books": ["Book.epub"],
                "folders": [],
            }],
        }],
    }]
