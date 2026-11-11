"""Arduino libraries people can add to a project, from the Arduino Library Manager."""

from typing import Annotated

from fastapi import APIRouter, Query, status
from pydantic import BaseModel

from app.api.deps import AppSettings, CurrentUser
from app.core.errors import AppError
from app.firmware.services.library_catalogue import (
    CatalogueUnavailable,
    LibraryInfo,
    LibraryNotFound,
    ResolvedLibrary,
    catalogue_reason,
    resolve_library,
    search_libraries,
)

router = APIRouter(prefix="/libraries", tags=["libraries"])


class LibrarySearch(BaseModel):
    available: bool
    reason: str | None = None
    libraries: list[LibraryInfo] = []


class LibraryResolution(BaseModel):
    """The library and everything it needs, each at an exact version, ready to add."""

    libraries: list[ResolvedLibrary]


@router.get("/search", response_model=LibrarySearch)
def search(
    settings: AppSettings,
    _: CurrentUser,
    q: Annotated[str, Query(max_length=80)] = "",
) -> LibrarySearch:
    reason = catalogue_reason(settings)
    if reason:
        return LibrarySearch(available=False, reason=reason)
    try:
        return LibrarySearch(available=True, libraries=search_libraries(settings, q))
    except CatalogueUnavailable as exc:
        return LibrarySearch(available=False, reason=str(exc))


@router.get("/resolve", response_model=LibraryResolution)
def resolve(
    settings: AppSettings,
    _: CurrentUser,
    name: Annotated[str, Query(min_length=1, max_length=80)],
    version: Annotated[str, Query(min_length=1, max_length=40)],
) -> LibraryResolution:
    try:
        return LibraryResolution(libraries=resolve_library(settings, name, version))
    except LibraryNotFound as exc:
        raise AppError(status.HTTP_404_NOT_FOUND, "library_not_found", str(exc)) from exc
    except CatalogueUnavailable as exc:
        raise AppError(
            status.HTTP_503_SERVICE_UNAVAILABLE, "catalogue_unavailable", str(exc)
        ) from exc
