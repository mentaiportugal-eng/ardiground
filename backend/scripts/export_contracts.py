"""Write the OpenAPI document and canonical JSON Schema to shared/project-schemas/.

Run after changing API or spec models; tests/test_contracts.py fails if these are stale.
The frontend's TypeScript types are generated from the OpenAPI file (`npm run gen:api`).
"""

import json
import os
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
OUTPUT = BACKEND.parent / "shared" / "project-schemas"


def render() -> dict[str, str]:
    from app.main import create_app
    from app.schemas.project_spec import ProjectSpec

    return {
        "openapi.json": json.dumps(create_app().openapi(), indent=2, sort_keys=True) + "\n",
        "project-spec.v1.schema.json": (
            json.dumps(ProjectSpec.model_json_schema(), indent=2, sort_keys=True) + "\n"
        ),
    }


if __name__ == "__main__":
    sys.path.insert(0, str(BACKEND))
    # Exporting only inspects route and model definitions, so placeholder settings suffice.
    from cryptography.fernet import Fernet

    os.environ.setdefault("DATABASE_URL", "postgresql://unused/unused")
    os.environ.setdefault("SECRET_KEY", "x" * 32)
    os.environ.setdefault("TOKEN_ENCRYPTION_KEY", Fernet.generate_key().decode())
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, content in render().items():
        (OUTPUT / name).write_text(content, encoding="utf-8", newline="\n")
        print(f"wrote {OUTPUT / name}")
