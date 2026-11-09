"""Runs catalogue imports that are due. Call it from cron or a worker: python -m ...import_scheduler

Usage: python -m app.hardware.ingestion.import_scheduler [--force] [--source NAME]
"""

import argparse
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_session_factory
from app.hardware.ingestion.arduino_importer import ArduinoDocsImporter
from app.hardware.ingestion.base_importer import Importer, run_import
from app.hardware.ingestion.kicad_importer import KiCadSymbolImporter
from app.hardware.ingestion.kicad_mechanical import KiCadBoardShapes
from app.hardware.ingestion.platformio_importer import PlatformIOImporter
from app.hardware.taxonomy import seed_taxonomy
from app.models import ImportRun

IMPORTERS: dict[str, Callable[[], Importer]] = {
    "arduino-docs": ArduinoDocsImporter,
    "platformio": PlatformIOImporter,
    "kicad-symbols": KiCadSymbolImporter,
    "kicad-footprints": KiCadBoardShapes,
}
INTERVAL = timedelta(days=7)


def is_due(db: Session, source: str, now: datetime) -> bool:
    last = db.scalars(
        select(ImportRun)
        .where(ImportRun.source == source, ImportRun.status == "finished")
        .order_by(ImportRun.started_at.desc())
        .limit(1)
    ).first()
    return last is None or now - last.started_at >= INTERVAL


def run_due(db: Session, force: bool = False, only: str | None = None) -> list[ImportRun]:
    seed_taxonomy(db)
    db.commit()
    now = datetime.now(UTC)
    runs = []
    for name, factory in IMPORTERS.items():
        if (only is None or only == name) and (force or is_due(db, name, now)):
            importer = factory()
            own_step = getattr(importer, "run", None)
            runs.append(own_step(db) if own_step else run_import(db, importer))
    return runs


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--source", choices=sorted(IMPORTERS))
    options = parser.parse_args()
    with get_session_factory()() as db:
        for run in run_due(db, options.force, options.source):
            print(  # noqa: T201
                f"{run.source}: {run.status}, {run.created} created, {run.updated} updated, "
                f"{run.unchanged} unchanged, {run.rejected} rejected"
            )
            for error in run.errors[:10]:
                print(f"  {error}")  # noqa: T201


if __name__ == "__main__":
    main()
