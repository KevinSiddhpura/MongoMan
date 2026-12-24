#!/bin/sh
# Double-click on macOS. On Linux, run: sh linux.command
cd "$(dirname "$0")" || exit 1
export PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
if ! command -v node >/dev/null || ! node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=24)?0:1)"; then
  echo "MongoMan needs Node.js 22.24 or newer. Install the LTS version from https://nodejs.org/en/download, then start this file again."
  printf "Press Enter to close. "; read -r _
  exit 1
fi
# An update that was cut off at the worst moment is put right here, and by src/start.js.
if [ ! -f src/start.js ] && [ -d .update/old/src ]; then mv .update/old/src src; fi
if [ ! -d node_modules/mongodb ]; then
  echo "Setting up for the first time. This takes a minute..."
  npm ci --omit=dev --no-fund --no-audit || { printf "Setup didn't finish. Check your internet connection. Press Enter to close. "; read -r _; exit 1; }
fi
exec node src/start.js
