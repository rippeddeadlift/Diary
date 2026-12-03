from __future__ import annotations

import zipfile
from io import StringIO

import pytest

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


def test_new_book_sort_plan_exposes_existing_genres_without_sending_library_books(tmp_path, monkeypatch):
    source = tmp_path / "downloads"
    target = tmp_path / "library"
    write_epub(source / "New Book.epub", "New Book")
    write_epub(target / "Historical Fiction" / "Ada Author" / "Old Book.epub", "Old Book")
    monkeypatch.setattr(sortepub, "SOURCE_DIR", source)
    monkeypatch.setattr(sortepub, "TARGET_ROOT", target)

    plan = sortepub.create_sort_plan()

    assert plan.existing_genres == ("Historical Fiction",)
    assert [item.title for item in plan.items] == ["New Book"]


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


def test_new_book_transfer_blocks_entire_batch_when_any_genre_is_missing(tmp_path, monkeypatch):
    source = tmp_path / "downloads"
    target = tmp_path / "library"
    write_epub(source / "Classified.epub", "Classified")
    write_epub(source / "Unclassified.epub", "Unclassified")
    monkeypatch.setattr(sortepub, "SOURCE_DIR", source)
    monkeypatch.setattr(sortepub, "TARGET_ROOT", target)

    with pytest.raises(ValueError, match="still have no confirmed genre"):
        sortepub.sort_books(genre_overrides={
            "Classified.epub": "Fantasy",
            "Unclassified.epub": "",
        })

    assert (source / "Classified.epub").is_file()
    assert (source / "Unclassified.epub").is_file()
    assert not target.exists()


def test_new_book_transfer_skips_existing_duplicate_and_moves_other_books(tmp_path, monkeypatch):
    source = tmp_path / "downloads"
    target = tmp_path / "library"
    write_epub(source / "New.epub", "New")
    write_epub(source / "Duplicate.epub", "Duplicate")
    write_epub(target / "Fantasy" / "Ada Author" / "Duplicate.epub", "Duplicate")
    monkeypatch.setattr(sortepub, "SOURCE_DIR", source)
    monkeypatch.setattr(sortepub, "TARGET_ROOT", target)

    output = StringIO()
    sortepub.sort_books(output=output, genre_overrides={
            "New.epub": "Fantasy",
            "Duplicate.epub": "",
        })

    assert not (source / "New.epub").exists()
    assert (source / "Duplicate.epub").is_file()
    assert (target / "Fantasy" / "Ada Author" / "New.epub").is_file()
    assert (target / "Fantasy" / "Ada Author" / "Duplicate.epub").is_file()
    assert "Duplikate überspr.:    1" in output.getvalue()
    assert "DUPLIKAT" in output.getvalue()


def test_new_book_transfer_does_not_remove_other_existing_books(tmp_path, monkeypatch):
    source = tmp_path / "downloads"
    target = tmp_path / "library"
    incoming = "Midnight Sun (Blood on Snow 2).epub"
    snowman_ascii = target / "Crime" / "Jo Nesbo" / "The Snowman.epub"
    snowman_accented = target / "Crime" / "Jo Nesbø" / "The Snowman.epub"
    write_epub(source / incoming, "Midnight Sun", author="Jo Nesbo")
    write_epub(snowman_ascii, "The Snowman", author="Jo Nesbo")
    write_epub(snowman_accented, "The Snowman", author="Jo Nesbø")
    monkeypatch.setattr(sortepub, "SOURCE_DIR", source)
    monkeypatch.setattr(sortepub, "TARGET_ROOT", target)

    sortepub.sort_books(genre_overrides={incoming: "Crime"})

    assert (target / "Crime" / "Jo Nesbo" / "Midnight Sun.epub").is_file()
    assert snowman_ascii.is_file()
    assert snowman_accented.is_file()


def test_new_book_transfer_uses_ascii_author_folder_and_skips_accented_alias_copy(tmp_path, monkeypatch):
    source = tmp_path / "downloads"
    target = tmp_path / "library"
    snowman_accented = target / "Crime" / "Jo Nesbø" / "The Snowman.epub"
    snowman_ascii = target / "Crime" / "Jo Nesbo" / "The Snowman.epub"
    write_epub(source / "a-accented.epub", "Midnight Sun", author="Nesbø, Jo")
    write_epub(source / "b-ascii.epub", "Midnight Sun", author="Nesbo, Jo")
    write_epub(snowman_accented, "The Snowman", author="Nesbø, Jo")
    write_epub(snowman_ascii, "The Snowman", author="Nesbo, Jo")
    monkeypatch.setattr(sortepub, "SOURCE_DIR", source)
    monkeypatch.setattr(sortepub, "TARGET_ROOT", target)

    sortepub.sort_books(genre_overrides={
        "a-accented.epub": "Crime",
        "b-ascii.epub": "Crime",
    })

    assert (target / "Crime" / "Jo Nesbo" / "Midnight Sun.epub").is_file()
    assert not (target / "Crime" / "Jo Nesbø" / "Midnight Sun.epub").exists()
    assert (source / "b-ascii.epub").is_file()
    assert snowman_accented.is_file()
    assert snowman_ascii.is_file()


def test_new_book_transfer_normalizes_all_latin_path_components(tmp_path, monkeypatch):
    source = tmp_path / "downloads"
    target = tmp_path / "library"
    write_epub(source / "one.epub", "Été’s Story", author="Jörg Müller", series="Café—Tales")
    write_epub(source / "two.epub", "Second Story", author="Jörg Müller", series="Café—Tales")
    monkeypatch.setattr(sortepub, "SOURCE_DIR", source)
    monkeypatch.setattr(sortepub, "TARGET_ROOT", target)

    sortepub.sort_books(genre_overrides={
        "one.epub": "Fiction Épique",
        "two.epub": "Fiction Épique",
    })

    normalized_series = target / "Fiction Epique" / "Jorg Muller" / "Cafe-Tales"
    assert (normalized_series / "Ete's Story.epub").is_file()
    assert (normalized_series / "Second Story.epub").is_file()


def test_new_book_transfer_preserves_non_latin_path_components(tmp_path, monkeypatch):
    source = tmp_path / "downloads"
    target = tmp_path / "library"
    write_epub(source / "book.epub", "Новая книга", author="Алексей Толстой")
    monkeypatch.setattr(sortepub, "SOURCE_DIR", source)
    monkeypatch.setattr(sortepub, "TARGET_ROOT", target)

    sortepub.sort_books(genre_overrides={"book.epub": "История"})

    assert (target / "История" / "Алексей Толстой" / "Новая книга.epub").is_file()


def test_new_book_transfer_skips_second_copy_inside_batch(tmp_path, monkeypatch):
    source = tmp_path / "downloads"
    target = tmp_path / "library"
    write_epub(source / "a-first.epub", "Same Book")
    write_epub(source / "b-copy.epub", "Same Book")
    write_epub(source / "c-new.epub", "New Book")
    monkeypatch.setattr(sortepub, "SOURCE_DIR", source)
    monkeypatch.setattr(sortepub, "TARGET_ROOT", target)

    plan = sortepub.create_sort_plan({
        "a-first.epub": "Fantasy",
        "b-copy.epub": "",
        "c-new.epub": "Mystery",
    })
    duplicate = next(item for item in plan.items if item.source.name == "b-copy.epub")
    assert duplicate.skip_reason == "duplicate_target"
    assert duplicate.conflict_source == source / "a-first.epub"

    sortepub.sort_books(genre_overrides={
        "a-first.epub": "Fantasy",
        "b-copy.epub": "",
        "c-new.epub": "Mystery",
    })

    assert not (source / "a-first.epub").exists()
    assert (source / "b-copy.epub").is_file()
    assert not (source / "c-new.epub").exists()
    assert (target / "Fantasy" / "Ada Author" / "Same Book.epub").is_file()
    assert (target / "Mystery" / "Ada Author" / "New Book.epub").is_file()


def test_new_book_transfer_blocks_when_incoming_batch_changes_after_review(tmp_path, monkeypatch):
    source = tmp_path / "downloads"
    target = tmp_path / "library"
    write_epub(source / "Reviewed.epub", "Reviewed")
    monkeypatch.setattr(sortepub, "SOURCE_DIR", source)
    monkeypatch.setattr(sortepub, "TARGET_ROOT", target)
    reviewed = sortepub.create_sort_plan()
    write_epub(source / "Added Later.epub", "Added Later")

    with pytest.raises(ValueError, match="batch changed since review"):
        sortepub.sort_books(genre_overrides={
            reviewed.items[0].source.name: "Fantasy",
        })

    assert (source / "Reviewed.epub").is_file()
    assert (source / "Added Later.epub").is_file()
    assert not target.exists()


def test_new_book_transfer_rolls_back_when_a_file_move_fails(tmp_path, monkeypatch):
    source = tmp_path / "downloads"
    target = tmp_path / "library"
    write_epub(source / "First.epub", "First")
    write_epub(source / "Second.epub", "Second")
    monkeypatch.setattr(sortepub, "SOURCE_DIR", source)
    monkeypatch.setattr(sortepub, "TARGET_ROOT", target)
    real_copy = sortepub.shutil.copyfileobj
    copy_count = 0

    def fail_second_copy(source_file, destination_file):
        nonlocal copy_count
        copy_count += 1
        if copy_count == 2:
            raise OSError("simulated transfer failure")
        return real_copy(source_file, destination_file)

    monkeypatch.setattr(sortepub.shutil, "copyfileobj", fail_second_copy)

    with pytest.raises(OSError, match="simulated transfer failure"):
        sortepub.sort_books(genre_overrides={
            "First.epub": "Fantasy",
            "Second.epub": "Mystery",
        })

    assert (source / "First.epub").is_file()
    assert (source / "Second.epub").is_file()
    assert not (target / "Fantasy" / "Ada Author" / "First.epub").exists()


def test_move_refuses_to_overwrite_an_existing_destination(tmp_path):
    source = tmp_path / "source.epub"
    destination = tmp_path / "destination.epub"
    source.write_bytes(b"source book")
    destination.write_bytes(b"existing book")

    with pytest.raises(FileExistsError):
        sortepub._move_without_overwrite(source, destination)

    assert source.read_bytes() == b"source book"
    assert destination.read_bytes() == b"existing book"


def test_move_keeps_source_and_cleans_partial_destination_when_copy_fails(tmp_path, monkeypatch):
    source = tmp_path / "source.epub"
    destination = tmp_path / "destination.epub"
    source.write_bytes(b"source book")

    def fail_copy(source_file, destination_file):
        destination_file.write(b"partial")
        raise OSError("simulated copy failure")

    monkeypatch.setattr(sortepub.shutil, "copyfileobj", fail_copy)

    with pytest.raises(OSError, match="simulated copy failure"):
        sortepub._move_without_overwrite(source, destination)

    assert source.read_bytes() == b"source book"
    assert not destination.exists()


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
