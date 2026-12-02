from __future__ import annotations

from io import StringIO

from fastapi import APIRouter, Body, HTTPException, Request, Response

from ..local_requests import check_local_request
from tools.sortepub import (
    LibrarySortPlan,
    create_library_sort_plan,
    create_sort_plan,
    list_book_library,
    sort_books,
    sort_library,
)

router = APIRouter(prefix="/api/books", tags=["books"])


def _library_sort_payload(plan: LibrarySortPlan) -> dict[str, object]:
    return {
        "ok": True,
        "sourceFolder": str(plan.source_folder),
        "totalBooks": len(plan.items),
        "booksToMove": plan.books_to_move,
        "skipped": plan.skipped,
        "alreadySorted": plan.already_sorted,
        "conflicts": plan.conflicts,
        "emptyDirectoriesToRemove": plan.empty_directories_to_remove,
        "genres": list(plan.genres),
        "items": [
            {
                "relativePath": item.relative_path,
                "title": item.title,
                "author": item.author,
                "series": item.series,
                "genreCandidates": list(item.genre_candidates),
                "suggestedGenre": item.suggested_genre,
                "genre": item.genre,
                "destination": str(item.destination) if item.destination else None,
                "skipReason": item.skip_reason,
            }
            for item in plan.items
        ],
    }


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
            }
            for item in plan.items
        ],
    }


@router.get("/library-sort-preview")
def preview_library_sort(request: Request, response: Response):
    check_local_request(request)
    try:
        plan = create_library_sort_plan()
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=500, detail=f"Could not preview library sorting: {exc}") from exc

    response.headers["Cache-Control"] = "no-store"
    return _library_sort_payload(plan)


@router.post("/library-sort-preview")
def preview_library_sort_with_genres(
    request: Request,
    response: Response,
    genre_overrides: dict[str, str] = Body(default={}),
):
    check_local_request(request)
    try:
        plan = create_library_sort_plan(genre_overrides)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=f"Could not preview library sorting: {exc}") from exc

    response.headers["Cache-Control"] = "no-store"
    return _library_sort_payload(plan)


@router.post("/library-sort")
def sort_library_endpoint(
    request: Request,
    genre_overrides: dict[str, str] = Body(default={}),
):
    check_local_request(request)
    output = StringIO()
    try:
        sort_library(genre_overrides, output=output)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Could not sort the EPUB library: {exc}\n{output.getvalue()}",
        ) from exc
    return {"ok": True, "output": output.getvalue()}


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
