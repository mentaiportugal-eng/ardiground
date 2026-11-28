"""Run the API locally without Docker: embedded PostgreSQL, migrations, seed data, uvicorn.

Uses real GitHub if GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are set (in the environment or
backend/.env); otherwise starts the simulated GitHub in scripts/fake_github.py.
"""

import json
import multiprocessing
import os
import subprocess
import sys
import time
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
FAKE_GITHUB_PORT = 8100
FAKE_ANTHROPIC_PORT = 8101


def load_dotenv() -> None:
    env_file = BACKEND / ".env"
    if env_file.exists():
        for line in env_file.read_text().splitlines():
            if line.strip() and not line.startswith("#") and "=" in line:
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip())


def dev_secrets(data_dir: Path) -> dict[str, str]:
    from cryptography.fernet import Fernet

    path = data_dir / "secrets.json"
    if path.exists():
        return json.loads(path.read_text())
    values = {
        "SECRET_KEY": os.urandom(32).hex(),
        "TOKEN_ENCRYPTION_KEY": Fernet.generate_key().decode(),
    }
    path.write_text(json.dumps(values))
    return values


def start_postgres(path: Path):  # noqa: ANN201
    """Start the embedded database, waiting out crash recovery after an unclean stop."""
    import pgserver

    # pgserver allows PostgreSQL only 10 seconds to start, which recovery can exceed.
    for _ in range(6):
        try:
            return pgserver.get_server(path)
        except subprocess.TimeoutExpired:
            print("PostgreSQL is still recovering; waiting...")
            time.sleep(5)
    return pgserver.get_server(path)


def main() -> None:
    sys.path.insert(0, str(BACKEND / "scripts"))
    os.chdir(BACKEND)
    load_dotenv()
    data_dir = Path(os.environ.get("ARDIGROUND_DEV_DATA", BACKEND / ".devdata")).resolve()
    data_dir.mkdir(parents=True, exist_ok=True)

    server = start_postgres(data_dir / "postgres")
    env = {**os.environ, "DATABASE_URL": server.get_uri(), **dev_secrets(data_dir)}
    # The backoffice app's dev server (`npx ng serve backoffice` in frontend/angular-app).
    env.setdefault("BACKOFFICE_BASE_URL", "http://localhost:4400")
    local_cli = BACKEND / ".tools" / "arduino" / "arduino-cli.exe"
    if local_cli.exists():
        env.setdefault("ARDUINO_CLI_PATH", str(local_cli))
    # The Playground's simulator for boards like the ESP32 builds with zig (compiler/wasm_build.py).
    local_zig = BACKEND / ".tools" / "zig" / "zig.exe"
    if local_zig.exists():
        env.setdefault("ZIG_PATH", str(local_zig))

    fake_github = None
    if not (env.get("GITHUB_CLIENT_ID") and env.get("GITHUB_CLIENT_SECRET")):
        import fake_github as fake

        fake_github = multiprocessing.Process(
            target=fake.serve, args=(FAKE_GITHUB_PORT,), daemon=True
        )
        fake_github.start()
        env.update(
            GITHUB_CLIENT_ID="local-dev-client",
            GITHUB_CLIENT_SECRET="local-dev-secret",  # noqa: S105
            GITHUB_WEB_BASE=f"http://127.0.0.1:{FAKE_GITHUB_PORT}",
            GITHUB_API_BASE=f"http://127.0.0.1:{FAKE_GITHUB_PORT}",
        )
        print("*** GitHub credentials not set: using the SIMULATED GitHub sign-in. ***")

    fake_ai = None
    if env.get("ARDIGROUND_FAKE_AI") == "1":
        import fake_anthropic

        fake_ai = multiprocessing.Process(
            target=fake_anthropic.serve, args=(FAKE_ANTHROPIC_PORT,), daemon=True
        )
        fake_ai.start()
        env.update(
            # The stand-in speaks the Anthropic API: whatever backend/.env chooses (Gemini,
            # OpenAI, a model name) must not send scripted runs to a real, billed service.
            AI_PROVIDER="anthropic",
            ANTHROPIC_API_KEY="local-stand-in",  # noqa: S105
            ANTHROPIC_BASE_URL=f"http://127.0.0.1:{FAKE_ANTHROPIC_PORT}",
        )
        env.pop("AI_MODEL", None)
        print("*** ARDIGROUND_FAKE_AI=1: AI responses are SCRIPTED, not from a real model. ***")
    elif not any(env.get(k) for k in ("ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY")):
        print("*** No AI API key set: the AI Project Creator will report it is not configured. ***")

    python = sys.executable
    subprocess.run([python, "-m", "alembic", "upgrade", "head"], env=env, check=True)
    subprocess.run([python, "-m", "app.services.hardware.seed"], env=env, check=True)
    try:
        subprocess.run(
            [
                python,
                "-m",
                "uvicorn",
                "app.main:app",
                "--no-access-log",  # it would record OAuth codes; the app logs paths only
                "--port",
                env.get("API_PORT", "8000"),
            ],
            env=env,
            check=True,
        )
    finally:
        for process in (fake_github, fake_ai):
            if process:
                process.terminate()
        server.cleanup()


if __name__ == "__main__":
    main()
