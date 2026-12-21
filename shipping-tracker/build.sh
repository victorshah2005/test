#!/bin/sh
# Assemble the single-file index.html from src/: page.html + shim.js + d3 + the JSON files in src/data/.
# ./build.sh --check exits non-zero if index.html is out of date (used in CI).
set -e
cd "$(dirname "$0")"
python3 - "$1" <<'PY'
import sys, json, glob, os
page = open('src/page.html').read()
shim = open('src/shim.js').read()
d3 = open('src/d3.min.js').read().replace('</script', '<\\/script')
data = {os.path.basename(f)[:-5]: json.load(open(f)) for f in sorted(glob.glob('src/data/*.json'))}
assert '/*DATA*/ {}' in shim
shim = shim.replace('/*DATA*/ {}', json.dumps(data, separators=(',', ':')).replace('</', '<\\/'))
# the page markup ends with its own <script>; the shim and d3 must load before it
i = page.index('<script>')
out = '''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Metals shipping tracker</title>
<meta name="description" content="A terminal-style tracker of where metals move by sea: chokepoint risk, key ports, a snapshot of AIS ship positions, LME and COMEX stocks, freight and price forecasts for copper, aluminium, nickel, zinc, iron ore and steel.">
<style>
html{color-scheme:dark}body{margin:0;background:#0a0a0b}
.home{display:block;padding:6px 12px;background:#000;color:#8d8d95;font:12px ui-monospace,SFMono-Regular,Menlo,monospace;text-decoration:none}
.home:hover,.home:focus-visible{color:#ffb000}
.dash-select{background:#000;color:#e8e8ea;border:1px solid #2a2a2e;padding:4px 8px;font:inherit}
</style>
</head>
<body>
<a class="home" href="../">&larr; All projects</a>
<div id="dash-root">
@@HEAD@@
<script>@@D3@@</script>
<script>@@SHIM@@</script>
@@TAIL@@
</div>
</body>
</html>
'''
out = out.replace('@@HEAD@@', page[:i]).replace('@@D3@@', d3).replace('@@SHIM@@', shim).replace('@@TAIL@@', page[i:])
if sys.argv[1:] == ['--check']:
    if open('index.html').read() != out:
        sys.exit('index.html is out of date: run ./build.sh')
    print('index.html is up to date')
else:
    open('index.html', 'w').write(out)
    print('built index.html (%d bytes)' % len(out.encode()))
PY
