#!/usr/bin/env bash
# Grants or removes backoffice access, or lists the admins, in a database given by URL.
# Use it for the first admin; after that, admins manage each other in the backoffice.
#
#   bash scripts/admin.sh create <username>         a backoffice admin with a password
#   bash scripts/admin.sh set-password <username>   set or replace a backoffice password
#   bash scripts/admin.sh grant <github-login>      asks for the database URL (hidden)
#   bash scripts/admin.sh revoke <github-login>
#   bash scripts/admin.sh list
#   DATABASE_URL=... bash scripts/admin.sh grant <github-login>
#
# grant and revoke need the person to have signed in with GitHub once, so the account exists.
# The database must already have migration 0010 (run scripts/migrate.sh first).
set -euo pipefail

cd "$(dirname "$0")/.."

if [ $# -lt 1 ]; then
  echo "Usage: bash scripts/admin.sh create|set-password <username> | grant|revoke <github-login> | list" >&2
  exit 2
fi

if [ -x .venv/Scripts/python.exe ]; then
  PY=.venv/Scripts/python.exe
elif [ -x .venv/bin/python ]; then
  PY=.venv/bin/python
else
  PY=$(command -v python3 || command -v python)
fi

if [ -z "${DATABASE_URL:-}" ]; then
  printf 'Database URL (hidden): '
  read -rs DATABASE_URL
  echo
fi
if [ -z "$DATABASE_URL" ]; then
  echo "No database URL given; nothing done." >&2
  exit 1
fi

target=$(printf '%s' "$DATABASE_URL" | sed -E 's#^[a-z+]+://([^@]*@)?##; s#\?.*$##')
echo "Database: ${target}"

# The settings require these keys, but this command never uses them. Set here, they also
# override anything in backend/.env.
export DATABASE_URL
export ENVIRONMENT=development
export SECRET_KEY=$("$PY" -c "import secrets; print(secrets.token_hex(32))")
export TOKEN_ENCRYPTION_KEY=$("$PY" -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())")

if [ "$1" = "create" ] || [ "$1" = "set-password" ]; then
  printf 'New password (at least 12 characters, hidden): '
  read -rs ARDIGROUND_NEW_PASSWORD
  echo
  printf 'Repeat it: '
  read -rs repeat
  echo
  if [ "$ARDIGROUND_NEW_PASSWORD" != "$repeat" ]; then
    echo "The two passwords don't match; nothing changed." >&2
    exit 1
  fi
  export ARDIGROUND_NEW_PASSWORD
fi

"$PY" -m app.services.admin "$@"
