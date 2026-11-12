#!/usr/bin/env bash
# Production deploy guard. Usage: deploy-guard.sh <git ref> <CI conclusion> <CI status>
# Exits 1 (naming the reason) unless the ref is main and CI completed with success.
set -u

ref="${1:-}"
conclusion="${2:-}"
status="${3:-}"

if [ "$ref" != "refs/heads/main" ]; then
  echo "::error::Deploys run only from main (ref is '$ref')."
  exit 1
fi

if [ "$status" != "completed" ] || [ "$conclusion" != "success" ]; then
  echo "::error::CI for this commit has not passed (status '${status:-none}', conclusion '${conclusion:-none}')."
  exit 1
fi

echo "Guard passed: main, CI green."
