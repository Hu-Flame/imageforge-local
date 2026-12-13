#!/bin/sh
set -eu
for interpreter in python3 python; do
  if "$interpreter" -I -B -X utf8 -c 'import sys; sys.exit(sys.version_info < (3, 7))' >/dev/null 2>&1; then
    exec "$interpreter" -I -B -X utf8 "$(dirname "$0")/serve.py" "$@"
  fi
done
echo '未找到 Python 3.7 或更高版本，可直接在浏览器打开 index.html。' >&2
exit 1
