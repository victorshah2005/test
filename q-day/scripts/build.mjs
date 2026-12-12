// Inlines src/qmath.js into src/page.html and writes index.html (the single-file page that gets published).
// Usage: node scripts/build.mjs [--check]   --check fails if index.html is out of date.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const page = readFileSync(root + 'src/page.html', 'utf8');
const math = readFileSync(root + 'src/qmath.js', 'utf8').replace("if (typeof module !== 'undefined') module.exports = QM;\n", '');
if (!page.includes('/*QMATH*/')) throw new Error('src/page.html has no /*QMATH*/ marker');
const out = page.replace('/*QMATH*/', () => '\n' + math);
if (process.argv.includes('--check')) {
  let cur = '';
  try { cur = readFileSync(root + 'index.html', 'utf8'); } catch {}
  if (cur !== out) { console.error('index.html is out of date: run node scripts/build.mjs'); process.exit(1); }
  console.log('index.html is up to date');
} else {
  writeFileSync(root + 'index.html', out);
  console.log('wrote index.html', out.length, 'bytes');
}
