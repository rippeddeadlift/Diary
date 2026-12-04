from __future__ import annotations

from io import StringIO

from fastapi import APIRouter, Body, HTTPException, Request, Response

from ..local_requests import check_local_request
from .reading_status import read_book_reading_dates, write_book_reading_dates
from tools.sortepub import (
    create_sort_plan,
    list_book_library,
    sort_books,
)

router = APIRouter(prefix="/api/books", tags=["books"])


@router.get("/reading-dates")
def get_book_reading_dates(request: Request, response: Response):
    check_local_request(request)
    try:
        dates = read_book_reading_dates()
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=500, detail=f"Could not read book reading dates: {exc}") from exc

    response.headers["Cache-Control"] = "no-store"
    return {"dates": dates}


@router.put("/reading-dates")
def update_book_reading_dates(
    request: Request,
    response: Response,
    dates: dict[str, str] = Body(...),
):
    check_local_request(request)
    try:
        saved_dates = write_book_reading_dates(dates)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Could not save book reading dates: {exc}") from exc

    response.headers["Cache-Control"] = "no-store"
    return {"dates": saved_dates}


@router.get("/library")
def get_book_library(request: Request, response: Response):
    check_local_request(request)
    try:
        library = list_book_library()
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Could not read the EPUB library: {exc}") from exc

    response.headers["Cache-Control"] = "no-store"
    return {"ok": True, **library}


@router.get("/preview")
def preview_sort_books(request: Request, response: Response):
    check_local_request(request)
    try:
        plan = create_sort_plan()
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Could not preview EPUB sorting: {exc}") from exc

    response.headers["Cache-Control"] = "no-store"
    return {
        "ok": True,
        "sourceFolder": str(plan.source_folder),
        "targetFolder": str(plan.target_folder),
        "totalBooks": plan.total_books,
        "booksToMove": plan.books_to_move,
        "alreadyExists": plan.already_exists,
        "skipped": plan.skipped,
        "seriesBooks": plan.series_books,
        "existingGenres": list(plan.existing_genres),
        "newAuthors": list(plan.new_authors),
        "existingAuthors": list(plan.existing_authors),
        "items": [
            {
                "sourceName": item.source.name,
                "title": item.title,
                "author": item.author,
                "genre": item.genre,
                "genreCandidates": list(item.genre_candidates),
                "series": item.series,
                "destination": str(item.destination) if item.destination else None,
                "alreadyExists": item.already_exists,
                "skipReason": item.skip_reason,
                "conflictPath": str(item.conflict_path) if item.conflict_path else None,
                "conflictSource": item.conflict_source.name if item.conflict_source else None,
            }
            for item in plan.items
        ],
    }


@router.post("/preview")
def preview_sort_books_with_genres(
    request: Request,
    response: Response,
    genre_overrides: dict[str, str] = Body(default={}),
):
    check_local_request(request)
    try:
        plan = create_sort_plan(genre_overrides)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Could not preview EPUB sorting: {exc}") from exc

    response.headers["Cache-Control"] = "no-store"
    return {
        "ok": True,
        "sourceFolder": str(plan.source_folder),
        "targetFolder": str(plan.target_folder),
        "totalBooks": plan.total_books,
        "booksToMove": plan.books_to_move,
        "alreadyExists": plan.already_exists,
        "skipped": plan.skipped,
        "seriesBooks": plan.series_books,
        "existingGenres": list(plan.existing_genres),
        "newAuthors": list(plan.new_authors),
        "existingAuthors": list(plan.existing_authors),
        "items": [
            {
                "sourceName": item.source.name,
                "title": item.title,
                "author": item.author,
                "genre": item.genre,
                "genreCandidates": list(item.genre_candidates),
                "series": item.series,
                "destination": str(item.destination) if item.destination else None,
                "alreadyExists": item.already_exists,
                "skipReason": item.skip_reason,
                "conflictPath": str(item.conflict_path) if item.conflict_path else None,
                "conflictSource": item.conflict_source.name if item.conflict_source else None,
            }
            for item in plan.items
        ],
    }


@router.post("/sort")
def sort_books_endpoint(
    request: Request,
    genre_overrides: dict[str, str] = Body(default={}),
):
    check_local_request(request)
    output = StringIO()
    try:
        sort_books(output=output, genre_overrides=genre_overrides)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Could not sort EPUB files: {exc}\n{output.getvalue()}",
        ) from exc
    return {"ok": True, "output": output.getvalue()}
