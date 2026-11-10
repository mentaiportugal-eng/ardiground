# Ardiground compile service

Written for whoever deploys and maintains Ardiground.

This is a small web service that compiles Arduino sketches with `arduino-cli`. The API sends it each build when `COMPILER_URL` is set, and gets back the compiler output and, for AVR boards, the firmware the simulator runs.

## Why it is separate

Compiling processes code people wrote. A sketch can try to `#include` files from the machine, and compiler errors would echo them back. On the API, that would expose the database password and the session and encryption keys. This service has no database and none of those secrets. The API also rejects the obvious tricks (absolute or `..` includes, `.incbin`, `__has_include`) before sending anything, and the service checks them again.

The only secret here is `COMPILER_TOKEN`, which the API sends with each request. The service reads it at start-up and removes it from its environment, and the compiler runs with only `PATH` and its own folders.

## What it compiles

Arduino AVR boards: Uno, Nano and Mega 2560. The simulator only runs AVR firmware. Other boards (ESP32, Raspberry Pi Pico) get "isn't available yet", not a failed build. Adding one means installing its core in `Dockerfile.vercel` and adding its FQBN to `FQBNS` in `service.py`. ESP32 makes the image several times larger.

Versions are pinned in `Dockerfile.vercel`: arduino-cli 1.5.1 and `arduino:avr` 1.8.8.

## Deploy on Vercel

It runs on Vercel's Container Runtime (Beta, all plans) as its own project:

1. **New project** from this repository, with **Root Directory** `compiler`. Vercel selects the Container preset because of `Dockerfile.vercel` (named that way so it wins over the FastAPI it would otherwise detect from `requirements.txt`). If the project was created as FastAPI, set Settings → Build and Deployment → Framework Preset to **Container**.
2. **Environment variable** `COMPILER_TOKEN`: a long random value, for example from `python -c "import secrets; print(secrets.token_urlsafe(32))"`. Add nothing else; the service needs no other secrets.
3. Deploy. `https://<compiler address>/health` should answer `{"status":"ok","arduino_cli":true,"avr":true}`.
4. On **ardiground-api**, set `COMPILER_URL` to `https://<compiler address>` and `COMPILER_TOKEN` to the same value, then redeploy the API.

The service scales to zero after 5 minutes without traffic, so the first compile after a quiet spell includes a cold start. The API waits up to 280 seconds, under the 300-second function limit on the Hobby plan.

## API

- `GET /health`: whether arduino-cli and the AVR core are installed.
- `POST /compile` with `Authorization: Bearer <COMPILER_TOKEN>` and `{"fqbn", "main", "files": [{"path", "content"}]}`. The answer is `{"status": "passed" | "failed" | "unavailable", "message", "output", "size", "hex"}`, where `hex` is the base64 Intel HEX file.

## Run it locally

With the toolchain from `backend/scripts/setup_toolchain.py`, from `backend/`:

```
set ARDUINO_CLI=.tools\arduino\arduino-cli.exe
set ARDUINO_DIRECTORIES_DATA=.tools\arduino\data
set COMPILER_TOKEN=local-test-token
.venv\Scripts\python.exe -m uvicorn --app-dir ..\compiler service:app --port 8200
```

Then start the API with `COMPILER_URL=http://127.0.0.1:8200` and the same `COMPILER_TOKEN`. Without `COMPILER_URL`, the API compiles with its own `ARDUINO_CLI_PATH`, as before.

The Docker image hasn't been built locally (no Docker on the development machine); Vercel builds it on deploy.
