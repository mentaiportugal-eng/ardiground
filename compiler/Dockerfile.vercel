# Ardiground compile service: arduino-cli with the AVR core, behind a small HTTP API.
# Deployed as its own Vercel project (Container Runtime). It holds no database and none of
# the API's secrets; see README.md.
FROM python:3.12-slim

ARG ARDUINO_CLI_VERSION=1.5.1
ARG AVR_CORE_VERSION=1.8.8

ENV ARDUINO_DIRECTORIES_DATA=/opt/arduino/data \
    ARDUINO_DIRECTORIES_DOWNLOADS=/opt/arduino/downloads \
    ARDUINO_DIRECTORIES_USER=/opt/arduino/user \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && curl -fsSL "https://downloads.arduino.cc/arduino-cli/arduino-cli_${ARDUINO_CLI_VERSION}_Linux_64bit.tar.gz" \
    | tar -xz -C /usr/local/bin arduino-cli \
 && arduino-cli core update-index \
 && arduino-cli core install "arduino:avr@${AVR_CORE_VERSION}" \
 && rm -rf /opt/arduino/downloads \
 && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY service.py .

# Vercel sends traffic to port 80 unless the project sets PORT.
CMD ["sh", "-c", "exec uvicorn service:app --host 0.0.0.0 --port ${PORT:-80}"]
