FROM python:3.12-slim

WORKDIR /srv/backend
COPY pyproject.toml ./
COPY app ./app
RUN pip install --no-cache-dir .

COPY alembic.ini ./
COPY migrations ./migrations

RUN useradd --create-home --uid 10001 ardiground
USER ardiground

EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && python -m app.services.hardware.seed && exec uvicorn app.main:app --no-access-log --host 0.0.0.0 --port 8000"]
