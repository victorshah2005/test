#!/bin/sh
# Inline src/model.js into src/page.html to make the single-file index.html.
set -e
cd "$(dirname "$0")"
python3 - <<'PY'
page = open('src/page.html').read()
model = open('src/model.js').read()
assert '/*MODEL*/' in page
open('index.html', 'w').write(page.replace('/*MODEL*/', model))
PY
echo "built index.html ($(wc -c < index.html) bytes)"
