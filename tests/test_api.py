"""Tests for FastAPI endpoints."""
from __future__ import annotations

import json
import hashlib
import zipfile
from io import BytesIO, StringIO
from pathlib import Path
from types import SimpleNamespace
import time

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageStat

import run_backend
from server.main import app


@pytest.fixture
def client(temp_data_dir) -> TestClient:
    """Create a test client."""
    return TestClient(app, client=("127.0.0.1", 50000))


class TestHealthEndpoint:
    """Tests for /api/health endpoint."""

    def test_health_check(self, client):
        response = client.get("/api/health")
        assert response.status_code == 200
        data = response.json()
        assert data["ok"] is True
        assert "time" in data


class TestMediaDirectorySettings:
    def test_get_media_directory(self, client, temp_data_dir):
        response = client.get("/api/settings/media-directory")
        assert response.status_code == 200
        assert response.json() == {
            "path": str(temp_data_dir.resolve()),
            "activePath": str(temp_data_dir.resolve()),
            "restartRequired": False,
        }

    def test_pick_media_directory_persists_and_requires_restart(self, client, temp_data_dir, tmp_path, monkeypatch):
        selected = tmp_path / "selected-media"
        selected.mkdir()
        monkeypatch.setattr("server.settings_routes.pick_directory", lambda *args: selected)

        response = client.post("/api/settings/media-directory/pick")

        assert response.status_code == 200, response.text
        assert response.json() == {
            "cancelled": False,
            "path": str(selected.resolve()),
            "activePath": str(temp_data_dir.resolve()),
            "restartRequired": True,
        }
        assert json.loads((temp_data_dir / "settings.json").read_text(encoding="utf-8")) == {
            "media_dir": str(selected.resolve())
        }

    def test_packaged_first_run_applies_selected_directory(self, temp_data_dir, tmp_path, monkeypatch):
        selected = tmp_path / "first-run-media"
        selected.mkdir()
        monkeypatch.setattr(run_backend.sys, "frozen", True, raising=False)
        monkeypatch.setattr("run_backend.config.load_media_dir_setting", lambda: None)
        monkeypatch.setattr("server.folder_picker.pick_directory", lambda *args: selected)
        monkeypatch.setenv("DIARY_MEDIA_DIR", "")

        assert run_backend.configure_packaged_media_directory() is True

        from server import config

        assert config.MEDIA_DIR == selected
        assert config.PHOTOS_INBOX_DIR == selected / "photos" / "inbox"
        assert json.loads((temp_data_dir / "settings.json").read_text(encoding="utf-8")) == {
            "media_dir": str(selected.resolve())
        }


class TestBackupEndpoints:
    def test_export_and_restore_data_zip(self, client, temp_data_dir, tmp_path, monkeypatch):
        empty_status = client.get("/api/backup/status")
        assert empty_status.status_code == 200
        assert empty_status.json()["valid"] is False

        (temp_data_dir / "settings.json").write_text('{"private": true}', encoding="utf-8")
        media_dir = tmp_path / "external-media"
        media_dir.mkdir()
        (media_dir / "original.jpg").write_bytes(b"media stays outside the data backup")
        monkeypatch.setattr("server.backups.routes.MEDIA_DIR", media_dir)

        started = client.post("/api/backup/export")
        assert started.status_code == 200
        job_id = started.json()["jobId"]
        for _ in range(200):
            status = client.get(f"/api/backup/export/{job_id}")
            assert status.status_code == 200
            if status.json()["status"] != "running":
                break
            time.sleep(0.01)
        assert status.json()["status"] == "ready"
        saved = client.post(f"/api/backup/export/{job_id}/save-to-media")
        assert saved.status_code == 200, saved.text
        backup_path = Path(saved.json()["path"])
        assert backup_path.parent == media_dir
        with zipfile.ZipFile(backup_path) as archive:
            assert archive.read("settings.json") == b'{"private": true}'
            assert "original.jpg" not in archive.namelist()
            assert json.loads(archive.read("__diary_backup__.json"))["format"] == "diary-data-backup"

        latest = client.get("/api/backup/status")
        assert latest.status_code == 200
        assert latest.json()["valid"] is True
        assert latest.json()["filename"] == backup_path.name
        (media_dir / "diary-backup-99999999-999999.zip").write_bytes(b"not a ZIP")
        latest_after_corrupt = client.get("/api/backup/status").json()
        assert latest_after_corrupt["valid"] is True
        assert latest_after_corrupt["filename"] == backup_path.name

        backup = BytesIO()
        with zipfile.ZipFile(backup, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("photos/custom.json", '{"tags":["saved"]}')
        backup.seek(0)
        restored = client.post(
            "/api/backup/import",
            files={"file": ("diary-data.zip", backup.getvalue(), "application/zip")},
            data={"confirm_replace": "true"},
        )
        assert restored.status_code == 200, restored.text
        assert restored.json()["files"] == 1
        assert not (temp_data_dir / "settings.json").exists()
        assert json.loads((temp_data_dir / "photos" / "custom.json").read_text(encoding="utf-8")) == {
            "tags": ["saved"]
        }
        assert (media_dir / "original.jpg").read_bytes() == b"media stays outside the data backup"
        assert backup_path.is_file()

    def test_import_rejects_unsafe_zip_without_replacing_data(self, client, temp_data_dir):
        marker = temp_data_dir / "keep.json"
        marker.write_text("keep", encoding="utf-8")
        unsafe_zip = BytesIO()
        with zipfile.ZipFile(unsafe_zip, "w") as archive:
            archive.writestr("../outside.json", "unsafe")

        response = client.post(
            "/api/backup/import",
            files={"file": ("bad.zip", unsafe_zip.getvalue(), "application/zip")},
            data={"confirm_replace": "true"},
        )
        assert response.status_code == 400
        assert marker.read_text(encoding="utf-8") == "keep"


class TestPhotosEndpoints:
    """Tests for photo-related endpoints."""

    def test_list_inbox_empty(self, client, temp_data_dir):
        """Test listing empty inbox."""
        response = client.get("/api/photos/inbox/all")
        assert response.status_code == 200
        data = response.json()
        assert data["ok"] is True
        assert data["count"] == 0
        assert data["items"] == []
        assert data["hasMore"] is False

    def test_list_inbox_page_does_not_require_full_scan(self, client, temp_data_dir):
        """A limited page returns before every sidecar is needed."""
        inbox = temp_data_dir / "photos" / "inbox"
        for name, created in (
            ("a.jpg", "2024-01-01T12:00:00"),
            ("b.jpg", "2024-03-01T12:00:00"),
            ("c.jpg", "2024-02-01T12:00:00"),
        ):
            (inbox / name).write_bytes(b"not-a-real-image")
            (inbox / f"{name}.json").write_text(
                '{"people":[],"tags":[],"createdAt":"%s"}' % created,
                encoding="utf-8",
            )

        response = client.get("/api/photos/inbox/all?offset=0&limit=2")
        assert response.status_code == 200
        data = response.json()
        assert data["count"] == 2
        assert data["hasMore"] is True
        assert data["total"] in (None, 3)
        assert [it["path"].rsplit("/", 1)[-1] for it in data["items"]] == ["b.jpg", "c.jpg"]
        assert all(it["addedAt"] for it in data["items"])

    def test_list_inbox_page_appends_undated_after_dated(self, client, temp_data_dir):
        """Photos with no date still load, after every dated photo."""
        inbox = temp_data_dir / "photos" / "inbox"
        (inbox / "new.jpg").write_bytes(b"not-a-real-image")
        (inbox / "new.jpg.json").write_text('{"createdAt":"2024-06-01T12:00:00"}', encoding="utf-8")
        (inbox / "nodate.jpg").write_bytes(b"not-a-real-image")
        (inbox / "nodate.jpg.json").write_text('{"people":[],"tags":[]}', encoding="utf-8")

        client.get("/api/photos/inbox/all")
        first = client.get("/api/photos/inbox/all?limit=1").json()
        assert first["items"][0]["path"].endswith("new.jpg")
        assert first["hasMore"] is True

        rest = client.get("/api/photos/inbox/all", params={"before": first["items"][0]["path"], "limit": 5}).json()
        assert [it["path"].rsplit("/", 1)[-1] for it in rest["items"]] == ["nodate.jpg"]
        assert rest["hasMore"] is False

    def test_paged_gallery_includes_photos_added_after_cache(self, client, temp_data_dir):
        """Folder/file uploads must show up even when the date cache already exists."""
        inbox = temp_data_dir / "photos" / "inbox"
        (inbox / "old.jpg").write_bytes(b"not-a-real-image")
        (inbox / "old.jpg.json").write_text('{"createdAt":"2020-01-01T12:00:00"}', encoding="utf-8")
        client.get("/api/photos/inbox/all")

        batch = inbox / "2026-09-28_0010"
        batch.mkdir()
        (batch / "uploaded.jpg").write_bytes(b"not-a-real-image")
        (batch / "uploaded.jpg.json").write_text(
            '{"createdAt":"2021-08-11T14:09:17+02:00"}',
            encoding="utf-8",
        )

        page = client.get("/api/photos/inbox/all?limit=10").json()
        names = [it["path"].rsplit("/", 1)[-1] for it in page["items"]]
        assert names[0] == "uploaded.jpg"
        assert "old.jpg" in names
        assert page["total"] == 2

    def test_live_photo_mov_is_rejected(self, client, temp_data_dir):
        payload = b"\x00\x00\x00\x00ftypqt  com.apple.quicktime.content.identifier"
        up = client.post(
            "/api/photos/upload",
            files=[("files", ("IMG_8834.mov", payload, "video/quicktime"))],
        )
        assert up.status_code == 200, up.text
        assert up.json()["count"] == 0, up.text

        page = client.get("/api/photos/inbox/all").json()
        assert page["items"] == []
        assert list((temp_data_dir / "photos" / "inbox").rglob("IMG_8834.mov")) == []

    def test_video_upload_is_listed_and_playable(self, client, temp_data_dir, monkeypatch):
        monkeypatch.setattr("server.thumbnails.subprocess.run", lambda *a, **k: None)
        payload = b"\x00\x00\x00\x18ftypmp42"
        up = client.post(
            "/api/photos/upload",
            files=[("files", ("clip.mp4", payload, "video/mp4"))],
        )
        assert up.status_code == 200, up.text
        assert up.json()["count"] == 1, up.text

        page = client.get("/api/photos/inbox/all").json()
        item = next(it for it in page["items"] if it["path"].endswith(".mp4"))
        assert item["kind"] == "video"
        assert item["url"] == f"/media/{item['path']}"
        assert (temp_data_dir / item["path"]).read_bytes() == payload


class TestMoviesEndpoints:
    def test_movie_folder_lists_posters_and_range_playback(self, client, temp_data_dir, monkeypatch):
        movie_root = temp_data_dir / "movie-library"
        nested = movie_root / "Sci-Fi"
        nested.mkdir(parents=True)
        payload = b"0123456789"
        (nested / "Arrival.mp4").write_bytes(payload)

        sample_times = []

        def create_poster(args, **kwargs):
            if args[0] == "ffprobe":
                return SimpleNamespace(stdout="100\n")
            sample_times.append(args[args.index("-ss") + 1])
            color = "black" if len(sample_times) == 1 else "white"
            Image.new("RGB", (16, 16), color=color).save(args[-1], format="JPEG")
            return SimpleNamespace(returncode=0)

        monkeypatch.setattr("server.thumbnails.subprocess.run", create_poster)
        selected = client.post("/api/movies/folder", json={"path": str(movie_root)})
        assert selected.status_code == 200, selected.text
        data = selected.json()
        assert data["folder"] == str(movie_root)
        assert data["count"] == 1
        item = data["items"][0]
        assert item["title"] == "Arrival"
        assert item["path"] == "Sci-Fi/Arrival.mp4"

        opened_paths = []
        monkeypatch.setattr("server.movies.routes.sys.platform", "win32")
        monkeypatch.setattr("server.movies.routes.os.startfile", opened_paths.append, raising=False)
        opened = client.post("/api/movies/open", json={"path": item["path"]})
        assert opened.status_code == 200, opened.text
        assert opened_paths == [str(nested / "Arrival.mp4")]

        poster = client.get(item["posterUrl"])
        assert poster.status_code == 200
        assert sample_times == ["10.000", "25.000"]
        with Image.open(BytesIO(poster.content)) as poster_image:
            assert ImageStat.Stat(poster_image.convert("L")).mean[0] >= 12

        stream = client.get(item["url"], headers={"Range": "bytes=2-5"})
        assert stream.status_code == 206
        assert stream.content == b"2345"
        assert stream.headers["content-range"] == "bytes 2-5/10"

        traversal = client.get("/api/movies/stream/%2E%2E%2Foutside.mp4")
        assert traversal.status_code == 404

    def test_upload_separates_media_from_app_data(self, client, temp_data_dir, tmp_path, monkeypatch, sample_image):
        media_dir = tmp_path / "archive"
        inbox_dir = media_dir / "photos" / "inbox"
        inbox_dir.mkdir(parents=True)
        monkeypatch.setattr("server.photos.upload_service.MEDIA_DIR", media_dir)
        monkeypatch.setattr("server.photos.upload_service.PHOTOS_INBOX_DIR", inbox_dir)
        monkeypatch.setattr("server.photos.repository.MEDIA_DIR", media_dir)
        monkeypatch.setattr("server.photos.repository.PHOTOS_INBOX_DIR", inbox_dir)

        response = client.post(
            "/api/photos/upload",
            files=[("files", ("photo.jpg", sample_image.read_bytes(), "image/jpeg"))],
        )

        assert response.status_code == 200, response.text
        saved = response.json()["saved"][0]
        assert (media_dir / saved["file"]).is_file()
        assert (temp_data_dir / saved["sidecar"]).is_file()
        assert not (media_dir / f"{saved['file']}.json").exists()
        assert (temp_data_dir / "photos" / "_sha256_index.json").exists()

    def test_suggest_photos_invalid_date(self, client):
        """Test photo suggestion with invalid date."""
        response = client.get("/api/photos/suggest?date=invalid")
        assert response.status_code == 400

    def test_suggest_photos_valid_date(self, client, temp_data_dir):
        """Test photo suggestion with valid date."""
        response = client.get("/api/photos/suggest?date=2024-01-15")
        assert response.status_code == 200
        data = response.json()
        assert data["ok"] is True
        assert "items" in data

    def test_get_sidecar_nonexistent(self, client):
        """Test getting sidecar for nonexistent image."""
        response = client.get("/api/photos/sidecar?path=photos/inbox/nonexistent.jpg")
        assert response.status_code == 404

    def test_update_sidecar_nonexistent(self, client):
        """Test updating sidecar for nonexistent image."""
        response = client.post(
            "/api/photos/sidecar",
            json={
                "path": "photos/inbox/nonexistent.jpg",
                "people": [],
                "tags": [],
                "caption": "",
            },
        )
        assert response.status_code == 404

class TestSidecarEndpoints:
    def test_sidecar_update_and_bulk_update(self, client, temp_data_dir):
        image = temp_data_dir / "photos" / "inbox" / "sidecar-test.jpg"
        image.write_bytes(b"photo")
        path = "photos/inbox/sidecar-test.jpg"

        updated = client.post(
            "/api/photos/sidecar",
            json={"path": path, "people": ["Alice"], "tags": ["hiking"], "caption": "Trail"},
        )
        assert updated.status_code == 200
        assert updated.json()["sidecar"]["caption"] == "Trail"

        bulk = client.post(
            "/api/photos/sidecar/bulk",
            json={"paths": [path], "addTags": ["summer"]},
        )
        assert bulk.status_code == 200
        assert bulk.json()["updated"] == 1

        retrieved = client.get("/api/photos/sidecar", params={"path": path})
        assert retrieved.status_code == 200
        assert retrieved.json()["sidecar"]["tags"] == ["hiking", "summer"]


class TestPhotoTrashEndpoints:
    def test_trash_moves_photo_sidecar_thumbnail_and_indexes(self, client, temp_data_dir):
        rel = "photos/inbox/trash-test.jpg"
        image = temp_data_dir / rel
        image.write_bytes(b"trash me")
        file_hash = hashlib.sha256(b"trash me").hexdigest()

        sidecar = temp_data_dir / f"{rel}.json"
        sidecar.write_text(json.dumps({"sha256": file_hash}), encoding="utf-8")
        thumbnail = temp_data_dir / "photos" / "_thumbs" / rel
        thumbnail.parent.mkdir(parents=True, exist_ok=True)
        thumbnail.write_bytes(b"thumbnail")

        (temp_data_dir / "photos" / "_sha256_index.json").write_text(
            json.dumps({file_hash: rel}), encoding="utf-8"
        )
        (temp_data_dir / "photos" / "_gallery_paths.json").write_text(
            json.dumps([rel]), encoding="utf-8"
        )
        (temp_data_dir / "photos" / "_gallery_order.json").write_text(
            json.dumps({rel: "2024-01-01T00:00:00"}), encoding="utf-8"
        )

        response = client.post("/api/photos/trash", json={"paths": [rel]})
        assert response.status_code == 200, response.text
        data = response.json()
        batch = data["batch"].split("/")[-1]
        assert data["trashed"] == 1

        trashed_rel = f"photos/_trash/{batch}/trash-test.jpg"
        assert (temp_data_dir / trashed_rel).is_file()
        assert not image.exists()
        assert (temp_data_dir / f"{trashed_rel}.json").is_file()
        assert (temp_data_dir / "photos" / "_thumbs" / "_trash" / batch / rel).is_file()
        assert json.loads((temp_data_dir / "photos" / "_sha256_index.json").read_text()) == {}
        assert json.loads((temp_data_dir / "photos" / "_gallery_paths.json").read_text()) == []
        assert json.loads((temp_data_dir / "photos" / "_gallery_order.json").read_text()) == {}


class TestPhotoZipUploadEndpoints:
    def test_zip_upload_extracts_media_and_creates_sidecar(self, client, temp_data_dir, sample_image):
        archive_data = BytesIO()
        with zipfile.ZipFile(archive_data, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("nested/zip-photo.jpg", sample_image.read_bytes())

        response = client.post(
            "/api/photos/upload-zip",
            files={"file": ("photos.zip", archive_data.getvalue(), "application/zip")},
        )

        assert response.status_code == 200, response.text
        data = response.json()
        assert data["count"] == 1
        saved = data["saved"][0]
        assert saved["originalName"] == "zip-photo.jpg"
        assert (temp_data_dir / saved["file"]).is_file()
        assert (temp_data_dir / saved["sidecar"]).is_file()

    def test_zip_upload_rejects_invalid_archive(self, client):
        response = client.post(
            "/api/photos/upload-zip",
            files={"file": ("photos.zip", b"not a zip", "application/zip")},
        )

        assert response.status_code == 400
        assert response.json()["error"] == "Invalid ZIP"


class TestTripsEndpoints:
    """Tests for trip-related endpoints."""

    def test_gpx_import_separates_route_from_trip_metadata(self, tmp_path, monkeypatch):
        from tools import import_gpx_inbox

        app_data = tmp_path / "app-data"
        media_data = tmp_path / "media-data"
        source_dir = tmp_path / "downloads"
        source_dir.mkdir()
        source_gpx = source_dir / "2024-01-01_123456_Cycling.gpx"
        source_gpx.write_text(
            '<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>'
            '<trkpt lat="50.0" lon="6.0"><time>2024-01-01T10:00:00Z</time></trkpt>'
            '<trkpt lat="50.1" lon="6.1"><time>2024-01-01T10:10:00Z</time></trkpt>'
            '</trkseg></trk></gpx>',
            encoding="utf-8",
        )

        trips_dir = app_data / "trips"
        media_trips_dir = media_data / "trips"
        import_dir = media_data / "import" / "gpx"
        monkeypatch.setattr(import_gpx_inbox, "DATA_DIR", app_data)
        monkeypatch.setattr(import_gpx_inbox, "MEDIA_DIR", media_data)
        monkeypatch.setattr(import_gpx_inbox, "IMPORT_DIR", import_dir)
        monkeypatch.setattr(import_gpx_inbox, "DONE_DIR", import_dir / "_done")
        monkeypatch.setattr(import_gpx_inbox, "TRIPS_DIR", trips_dir)
        monkeypatch.setattr(import_gpx_inbox, "TRIPS_MEDIA_DIR", media_trips_dir)
        monkeypatch.setattr(import_gpx_inbox, "INDEX_PATH", trips_dir / "index.json")
        monkeypatch.setattr(
            "sys.argv",
            ["import_gpx_inbox", "--source", str(source_dir)],
        )

        assert import_gpx_inbox.main() == 0

        index = json.loads((trips_dir / "index.json").read_text(encoding="utf-8"))
        entry = index["trips"][0]
        meta_path = trips_dir / entry["path"] / "meta.json"
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        route_path = media_trips_dir / entry["path"] / meta["gpx"]

        assert route_path.is_file()
        assert meta_path.is_file()
        assert not (trips_dir / entry["path"] / meta["gpx"]).exists()
        assert (import_dir / "_done" / source_gpx.name).is_file()

    def test_update_trip_meta_no_index(self, client, temp_data_dir):
        """Return not found when the trips index is missing."""
        response = client.post(
            "/api/trips/meta",
            json={
                "id": "test-trip",
                "title": "Test Trip",
                "tags": [],
            },
        )
        assert response.status_code == 404
        data = response.json()
        assert data["ok"] is False
        assert data["error"] == "Trips index not found"

    def test_trash_trips_no_index(self, client, temp_data_dir):
        """Test trashing trips when index doesn't exist."""
        response = client.post(
            "/api/trips/trash",
            json={"ids": ["test-trip"]},
        )
        assert response.status_code == 200
        data = response.json()
        assert data["trashed"] == 0

    def test_trash_trip_moves_data_and_media(self, client, temp_data_dir):
        trip_id = "trip-to-trash"
        trip_rel = "2024-01-01-cycling"
        data_trip = temp_data_dir / "trips" / trip_rel
        media_trip = temp_data_dir / "media" / "trips" / trip_rel
        data_trip.mkdir(parents=True)
        media_trip.mkdir(parents=True)
        (data_trip / "meta.json").write_text('{"title":"Ride"}', encoding="utf-8")
        (media_trip / "route.gpx").write_text("<gpx />", encoding="utf-8")
        (temp_data_dir / "trips" / "index.json").write_text(
            json.dumps({"trips": [{"id": trip_id, "path": trip_rel}]}),
            encoding="utf-8",
        )

        response = client.post("/api/trips/trash", json={"ids": [trip_id]})
        assert response.status_code == 200, response.text
        data = response.json()
        assert data["trashed"] == 1
        batch = data["batch"].split("/")[-1]
        assert (temp_data_dir / "trips" / "_trash" / batch / trip_rel / "meta.json").is_file()
        assert (temp_data_dir / "media" / "trips" / "_trash" / batch / trip_rel / "route.gpx").is_file()
        assert json.loads((temp_data_dir / "trips" / "index.json").read_text(encoding="utf-8"))["trips"] == []


class TestFitnessEndpoints:
    def test_log_appends_sets_to_same_day(self, client, temp_data_dir):
        first = client.post("/api/fitness/log", json={"exercise": "dips", "sets": "10,8"})
        second = client.post("/api/fitness/log", json={"exercise": "dips", "sets": "9,7"})

        assert first.status_code == 200
        assert second.status_code == 200
        assert first.json()["ok"] is True
        lines = (temp_data_dir / "fitness" / "dips.csv").read_text(encoding="utf-8").splitlines()
        assert lines[0] == "date,sets"
        assert lines[1].endswith(',"10,8,9,7"')


class TestBooksEndpoints:
    def test_library_lists_author_books_and_series_folders(self, client, tmp_path, monkeypatch):
        from tools import sortepub

        target_root = tmp_path / "library"
        author_dir = target_root / "Series Author"
        (author_dir / "Saga").mkdir(parents=True)
        (author_dir / "Standalone.epub").write_bytes(b"book")
        (author_dir / "Saga" / "Book 1.epub").write_bytes(b"book")
        (author_dir / "Saga" / "notes.txt").write_text("not an EPUB")
        (target_root / "Empty Author").mkdir()
        monkeypatch.setattr(sortepub, "TARGET_ROOT", target_root)

        response = client.get("/api/books/library")

        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "no-store"
        data = response.json()
        assert data["root"] == str(target_root)
        assert data["available"] is True
        assert [author["name"] for author in data["authors"]] == ["Empty Author", "Series Author"]
        series_author = data["authors"][1]
        assert [book["name"] for book in series_author["books"]] == ["Standalone.epub"]
        assert series_author["series"][0]["name"] == "Saga"
        assert [book["name"] for book in series_author["series"][0]["books"]] == ["Book 1.epub"]

    def test_library_returns_empty_for_missing_target_folder(self, client, tmp_path, monkeypatch):
        from tools import sortepub

        target_root = tmp_path / "missing-library"
        monkeypatch.setattr(sortepub, "TARGET_ROOT", target_root)

        response = client.get("/api/books/library")

        assert response.status_code == 200, response.text
        assert response.json()["available"] is False
        assert response.json()["authors"] == []

    def test_sort_books_writes_summary_to_requested_stream(self, tmp_path, monkeypatch):
        from tools import sortepub

        source_dir = tmp_path / "downloads"
        source_dir.mkdir()
        monkeypatch.setattr(sortepub, "SOURCE_DIR", source_dir)
        monkeypatch.setattr(sortepub, "TARGET_ROOT", tmp_path / "books")

        output = StringIO()
        sortepub.sort_books(output=output)

        assert "Bücher gesamt:         0" in output.getvalue()

    def test_library_sort_preview_applies_genre_overrides(self, client, tmp_path, monkeypatch):
        destination = tmp_path / "Fantasy" / "Ada Author" / "Book.epub"
        item = SimpleNamespace(
            relative_path="Old Author/Book.epub",
            title="Book",
            author="Ada Author",
            series=None,
            genre_candidates=("Fantasy", "Mystery"),
            suggested_genre=None,
            genre="Fantasy",
            destination=destination,
            skip_reason=None,
        )
        plan = SimpleNamespace(
            source_folder=tmp_path,
            items=(item,),
            books_to_move=1,
            skipped=0,
            already_sorted=0,
            conflicts=0,
            empty_directories_to_remove=0,
            genres=("Fantasy",),
        )
        received = {}
        monkeypatch.setattr(
            "server.books.routes.create_library_sort_plan",
            lambda overrides: (received.update(overrides=overrides) or plan),
        )

        response = client.post(
            "/api/books/library-sort-preview",
            json={"Old Author/Book.epub": "Fantasy"},
        )

        assert response.status_code == 200, response.text
        assert response.json()["items"][0]["genreCandidates"] == ["Fantasy", "Mystery"]
        assert response.json()["items"][0]["destination"] == str(destination)
        assert response.json()["emptyDirectoriesToRemove"] == 0
        assert received["overrides"] == {"Old Author/Book.epub": "Fantasy"}

    def test_library_sort_endpoint_passes_genres_and_returns_output(self, client, monkeypatch):
        received = {}

        def fake_sort_library(overrides, *, output):
            received["overrides"] = overrides
            output.write("Library sorted")

        monkeypatch.setattr("server.books.routes.sort_library", fake_sort_library)

        response = client.post(
            "/api/books/library-sort",
            json={"Old Author/Book.epub": "Fantasy"},
        )

        assert response.status_code == 200, response.text
        assert response.json() == {"ok": True, "output": "Library sorted"}
        assert received["overrides"] == {"Old Author/Book.epub": "Fantasy"}

    def test_preview_reports_counts_and_moves_nothing(self, client, tmp_path, monkeypatch):
        from tools import sortepub

        source_dir = tmp_path / "downloads"
        source_dir.mkdir()
        names = (
            "a-new.epub",
            "z-duplicate.epub",
            "existing-author-new.epub",
            "existing.epub",
            "series-1.epub",
            "series-2.epub",
        )
        for name in names:
            (source_dir / name).write_bytes(b"placeholder")

        target_root = tmp_path / "library"
        (target_root / "Existing Author").mkdir(parents=True)
        (target_root / "Existing Author" / "Already There.epub").write_bytes(b"existing")
        metadata = {
            "a-new.epub": ("New Title", "New Author", None),
            "z-duplicate.epub": ("New Title", "New Author", None),
            "existing-author-new.epub": ("Another Title", "Existing Author", None),
            "existing.epub": ("Already There", "Existing Author", None),
            "series-1.epub": ("Series Book 1", "Series Author", "Saga"),
            "series-2.epub": ("Series Book 2", "Series Author", "Saga"),
        }
        monkeypatch.setattr(sortepub, "SOURCE_DIR", source_dir)
        monkeypatch.setattr(sortepub, "TARGET_ROOT", target_root)
        monkeypatch.setattr(sortepub, "extract_metadata", lambda path: metadata.get(path.name, ("Already There", "Existing Author", None)))

        response = client.post(
            "/api/books/preview",
            json={name: "Fantasy" for name in names},
        )

        assert response.status_code == 200, response.text
        assert response.headers["cache-control"] == "no-store"
        data = response.json()
        assert data["totalBooks"] == 6
        assert data["booksToMove"] == 4
        assert data["alreadyExists"] == 2
        assert data["skipped"] == 0
        assert data["seriesBooks"] == 2
        assert data["newAuthors"] == ["New Author", "Series Author"]
        assert data["existingAuthors"] == ["Existing Author"]
        duplicate_item = next(item for item in data["items"] if item["sourceName"] == "z-duplicate.epub")
        existing_item = next(item for item in data["items"] if item["sourceName"] == "existing.epub")
        assert duplicate_item["skipReason"] == "duplicate_target"
        assert existing_item["skipReason"] == "destination_exists"
        series_item = next(item for item in data["items"] if item["sourceName"] == "series-1.epub")
        assert series_item["series"] == "Saga"
        assert series_item["genre"] == "Fantasy"
        assert series_item["destination"] == str(target_root / "Fantasy" / "Series Author" / "Saga" / "Series Book 1.epub")
        assert all((source_dir / name).is_file() for name in names)

    def test_sort_books_returns_script_output(self, client, monkeypatch):
        def fake_sort_books(*, output, genre_overrides):
            output.write("Sort complete")

        monkeypatch.setattr("server.books.routes.sort_books", fake_sort_books)

        response = client.post("/api/books/sort")

        assert response.status_code == 200, response.text
        assert response.json() == {"ok": True, "output": "Sort complete"}

    def test_sort_books_reports_filesystem_errors(self, client, monkeypatch):
        def fail_sort_books(*, output, genre_overrides):
            output.write("Some files were processed")
            raise PermissionError("target folder is unavailable")

        monkeypatch.setattr("server.books.routes.sort_books", fail_sort_books)

        response = client.post("/api/books/sort")

        assert response.status_code == 500
        assert "target folder is unavailable" in response.json()["detail"]
        assert "Some files were processed" in response.json()["detail"]
