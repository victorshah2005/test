#!/bin/sh
# Inline src/model.js into src/page.html to make the single-file index.html.
# ./build.sh --check exits non-zero if index.html is out of date (used in CI).
set -e
cd "$(dirname "$0")"
python3 - "$1" <<'PY'
import sys
page = open('src/page.html').read()
model = open('src/model.js').read()
assert '/*MODEL*/' in page
out = page.replace('/*MODEL*/', model)
if sys.argv[1:] == ['--check']:
    if open('index.html').read() != out:
        sys.exit('index.html is out of date: run ./build.sh')
    print('index.html is up to date')
else:
    open('index.html', 'w').write(out)
    print('built index.html (%d bytes)' % len(out.encode()))
PY
