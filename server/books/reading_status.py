from __future__ import annotations

import json
from datetime import date

from ..config import DATA_DIR

READING_DATES_PATH = DATA_DIR / "books" / "reading-dates.json"


def read_book_reading_dates() -> dict[str, str]:
    try:
        value = json.loads(READING_DATES_PATH.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except json.JSONDecodeError as exc:
        raise ValueError("The saved book reading dates file is invalid JSON") from exc

    return _validate_reading_dates(value)


def write_book_reading_dates(dates: dict[str, str]) -> dict[str, str]:
    validated = _validate_reading_dates(dates)
    READING_DATES_PATH.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = READING_DATES_PATH.with_suffix(".tmp")
    temporary_path.write_text(json.dumps(validated, indent=2) + "\n", encoding="utf-8")
    temporary_path.replace(READING_DATES_PATH)
    return validated


def _validate_reading_dates(value: object) -> dict[str, str]:
    if not isinstance(value, dict):
        raise ValueError("Reading dates must be an object")

    dates: dict[str, str] = {}
    for book_key, read_date in value.items():
        if not isinstance(book_key, str) or not book_key:
            raise ValueError("Book keys must be non-empty strings")
        if not isinstance(read_date, str):
            raise ValueError(f"Reading date for {book_key!r} must be a string")
        try:
            parsed = date.fromisoformat(read_date)
        except ValueError as exc:
            raise ValueError(f"Reading date for {book_key!r} must use YYYY-MM-DD format") from exc
        if parsed.isoformat() != read_date:
            raise ValueError(f"Reading date for {book_key!r} must use YYYY-MM-DD format")
        dates[book_key] = read_date
    return dates
