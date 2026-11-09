"""Run the hardware importers against the local embedded database used by dev_local.py.

    python scripts/import_hardware.py [--source arduino-docs|platformio]

Elsewhere, set DATABASE_URL and run: python -m app.hardware.ingestion.import_scheduler --force
"""

import argparse
import os
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source")
    args = parser.parse_args()
    sys.path[:0] = [str(BACKEND), str(BACKEND / "scripts")]
    os.chdir(BACKEND)

    import dev_local

    dev_local.load_dotenv()
    data_dir = Path(os.environ.get("ARDIGROUND_DEV_DATA", BACKEND / ".devdata")).resolve()
    server = dev_local.start_postgres(data_dir / "postgres")
    os.environ.update(DATABASE_URL=server.get_uri(), **dev_local.dev_secrets(data_dir))

    from app.core.db import get_session_factory
    from app.hardware.ingestion.import_scheduler import run_due

    with get_session_factory()() as session:
        for run in run_due(session, force=True, only=args.source):
            print(
                f"{run.source}: {run.status}, {run.created} created, {run.updated} updated, "
                f"{run.unchanged} unchanged, {run.rejected} rejected"
            )
            for error in run.errors[:10]:
                print(f"  {error}")


if __name__ == "__main__":
    main()
