# Diary (local)

Folder layout (Windows path):
- `C:\Users\ivank\Documents\Diary\diary-app` — React app source
- `C:\Users\ivank\Documents\Diary\data` — app data: sidecars, indexes, thumbnails, trip metadata, fitness logs
- `E:\Diary\data` — media archive: photos, videos, and GPX files

The backend uses `E:\Diary\data` for media by default on Windows. Set
`DIARY_MEDIA_DIR` before starting the backend to use another media root. The
backend writes media-relative `.json` sidecars and indexes under the C: `data`
folder; it does not use duplicate JSON files copied to the media archive.
Existing media on C: is left untouched and is not removed automatically.

## Run (dev)

From WSL/Ubuntu:

```bash
cd /mnt/c/Users/ivank/Documents/Diary/diary-app
npm install
npm run dev -- --host 0.0.0.0 --port 5173
```

Open in Windows browser:
- http://localhost:5173/

## EPUB library sorting

The Books page can sort new EPUBs or review the existing library. The default
folder layout is `Genre\Author\[Series]\Title.epub`. Genre suggestions come
from recognized EPUB subject metadata; the app makes no automatic AI or online
lookups. Optionally, copy a prompt containing every book's title, author,
current genre, and metadata suggestions to an AI yourself, then paste its JSON
genre assignments back into the app. No EPUB files or local paths are copied.
AI assignments can replace existing genres; `SKIP` leaves the current genre
unchanged. For books without a clear genre, choose a suggestion, type a custom
one, or leave the field blank to skip that book. The preview must be refreshed
before sorting. Destination filename collisions are preserved with a numbered
suffix, and empty folders are removed when sorting is run. Series folders are
preserved.
The library view and its copy action use a flat numbered list in the format
`1. (Genre) Author (Series: name) - Book.epub` so entries are easy to scan and
reference in a prompt.

## Server tests (Windows / PowerShell)

```powershell
# Create venv (once)
python -m venv server\.venv

# Activate venv
.\server\.venv\Scripts\Activate.ps1

# Install deps (includes pytest)
pip install -r server\requirements.txt

# Run tests
python -m pytest -v
```

## Frontend tests (Vitest)

```powershell
cd diary-app
npm install
npm test -- --run
```

## Add a new trip

Create folder: `trips/YYYY-MM-DD-something/`

Required files:
- `route.gpx`


