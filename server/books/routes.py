from __future__ import annotations

from io import StringIO

from fastapi import APIRouter, HTTPException, Request, Response

from ..local_requests import check_local_request
from tools.sortepub import create_sort_plan, list_book_library, sort_books

router = APIRouter(prefix="/api/books", tags=["books"])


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
        "seriesBooks": plan.series_books,
        "newAuthors": list(plan.new_authors),
        "existingAuthors": list(plan.existing_authors),
        "items": [
            {
                "sourceName": item.source.name,
                "title": item.title,
                "author": item.author,
                "series": item.series,
                "destination": str(item.destination),
                "alreadyExists": item.already_exists,
                "skipReason": item.skip_reason,
            }
            for item in plan.items
        ],
    }


@router.post("/sort")
def sort_books_endpoint(request: Request):
    check_local_request(request)
    output = StringIO()
    try:
        sort_books(output=output)
    except OSError as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Could not sort EPUB files: {exc}\n{output.getvalue()}",
        ) from exc
    return {"ok": True, "output": output.getvalue()}
