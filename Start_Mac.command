#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"

echo "=============================================="
echo "  BlueSky 3D Flight Simulator"
echo "=============================================="

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is not installed. Download it from https://nodejs.org/"
  read -r -p "Press Enter to exit..."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies (first run only)..."
  npm install
fi

# Open browser automatically once the local server is ready
(sleep 2 && open "http://127.0.0.1:5173/") &

echo "Starting simulator at http://127.0.0.1:5173/ (close this window to stop)"
npm run dev -- --port 5173 --host 127.0.0.1
