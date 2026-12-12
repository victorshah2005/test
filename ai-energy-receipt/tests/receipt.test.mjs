// Zero-dependency tests for the AI energy receipt.
// The page is one self-contained HTML file, so these tests pull the data tables
// and the pure maths functions out of its <script> and check them under Node.
// Run: node --test ai-energy-receipt/tests
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const html = readFileSync(fileURLToPath(new URL('../index.html', import.meta.url)), 'utf8');
const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));

// Grab a top-level `const NAME=[ ... ];` array literal from the script.
function grabArray(name) {
  const start = script.indexOf(`const ${name}=[`);
  assert.ok(start >= 0, `const ${name} not found in page script`);
  let i = script.indexOf('[', start), depth = 0;
  for (let j = i; j < script.length; j++) {
    if (script[j] === '[') depth++;
    else if (script[j] === ']' && --depth === 0) return new Function(`return ${script.slice(i, j + 1)}`)();
  }
  throw new Error(`unterminated array ${name}`);
}
// Grab a `function name(...){...}` definition by matching braces.
function grabFn(name) {
  const start = script.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} not found`);
  let depth = 0;
  for (let j = script.indexOf('{', start); j < script.length; j++) {
    if (script[j] === '{') depth++;
    else if (script[j] === '}' && --depth === 0) return script.slice(start, j + 1) + '\n';
  }
  throw new Error(`unterminated function ${name}`);
}

const T = grabArray('T'); // tasks: {k,n,lo,ref,hi,...}
const P = grabArray('P'); // presets: {n,v,d}
const G = grabArray('G'); // grids: [id,name,kgPerKWh]

// Build the simulation helpers in a sandbox with the globals they expect.
const env = new Function('S', 'val', `${grabFn('rng')}${grabFn('ltri')}${grabFn('sim')}return {rng,ltri,sim};`);
const S = { est: 'ref', my: {} };
const { rng, ltri, sim } = env(S, (t) => t.ref);

const yearly = (v, days, key = 'ref') => T.reduce((a, t) => a + (v[t.k] || 0) * t[key], 0) * days * 52 / 1000;
const itemsOf = (v) => T.filter((t) => v[t.k] > 0).map((t) => ({ t, n: v[t.k] }));

test('every task range is positive and ordered lo <= ref <= hi', () => {
  for (const t of T) {
    assert.ok(t.lo > 0, t.n);
    assert.ok(t.lo <= t.ref && t.ref <= t.hi, `${t.n}: ${t.lo} <= ${t.ref} <= ${t.hi}`);
  }
});

test('preset totals match the figures quoted on the page', () => {
  const byName = Object.fromEntries(P.map((p) => [p.n, yearly(p.v, p.d)]));
  assert.ok(Math.abs(byName['Office worker'] - 52.7) < 0.05, `office ${byName['Office worker']}`);
  assert.ok(Math.abs(byName['Agent developer'] - 600) < 1, `developer ${byName['Agent developer']}`);
  assert.ok(Math.abs(byName['Creator'] - 276) < 1, `creator ${byName['Creator']}`);
  assert.ok(byName['Casual'] < 29.6, 'casual year is under one day of a US home (story mode claim)');
});

test('outer bounds contain every admissible choice of per-task energy (proof step 1)', () => {
  const r = rng(7);
  for (let trial = 0; trial < 500; trial++) {
    const v = Object.fromEntries(T.map((t) => [t.k, Math.floor(r() * 20)]));
    const lo = yearly(v, 5, 'lo'), hi = yearly(v, 5, 'hi');
    const any = T.reduce((a, t) => a + v[t.k] * (t.lo + r() * (t.hi - t.lo)), 0) * 5 * 52 / 1000;
    assert.ok(lo <= any + 1e-9 && any <= hi + 1e-9);
  }
});

test('spread R always sits between the smallest and largest task ratio (mediant inequality, proof step 2)', () => {
  const r = rng(11);
  for (let trial = 0; trial < 2000; trial++) {
    const used = T.filter(() => r() < 0.6);
    if (!used.length) continue;
    const n = used.map(() => 1 + Math.floor(r() * 50));
    const R = used.reduce((a, t, i) => a + n[i] * t.hi, 0) / used.reduce((a, t, i) => a + n[i] * t.lo, 0);
    const ratios = used.map((t) => t.hi / t.lo);
    assert.ok(R >= Math.min(...ratios) - 1e-12 && R <= Math.max(...ratios) + 1e-12);
  }
});

test('log-triangular sampler stays inside [lo, hi] and is monotone in u', () => {
  for (const t of T) {
    let prev = -Infinity;
    for (let u = 0; u <= 1; u += 0.01) {
      const x = ltri(t, u);
      assert.ok(x >= t.lo * (1 - 1e-12) && x <= t.hi * (1 + 1e-12), `${t.n} u=${u}`);
      assert.ok(x >= prev - 1e-12);
      prev = x;
    }
  }
});

test('Monte Carlo ranges are deterministic, ordered and inside the hard bounds', () => {
  for (const p of P) {
    const items = itemsOf(p.v), days = p.d * 52;
    const a = sim(items, days), b = sim(items, days);
    assert.deepEqual(a, b, 'seeded, so identical runs');
    const lo = yearly(p.v, p.d, 'lo'), hi = yearly(p.v, p.d, 'hi');
    assert.ok(lo <= a.i10 && a.i10 <= a.i90 && a.i90 <= hi, p.n);
    assert.ok(lo <= a.c10 && a.c10 <= a.c90 && a.c90 <= hi, p.n);
    // Correlated errors never cancel, so their 80% band is at least as wide.
    assert.ok(a.c90 - a.c10 >= a.i90 - a.i10, `${p.n}: correlated band narrower than independent`);
  }
});

test('simulation noise at N=5000 is about 1%, as the page claims', () => {
  const items = itemsOf(P[1].v), q = [];
  // Re-run the same sampler with different seeds to measure the spread of the 10th percentile.
  for (let seed = 1; seed <= 30; seed++) {
    const r = rng(seed), N = 5000, xs = new Float64Array(N);
    for (let k = 0; k < N; k++) { let s = 0; for (const i of items) s += i.n * ltri(i.t, r()); xs[k] = s; }
    xs.sort();
    q.push(xs[N / 10]);
  }
  const m = q.reduce((a, b) => a + b) / q.length;
  const sd = Math.sqrt(q.reduce((a, b) => a + (b - m) ** 2, 0) / (q.length - 1));
  assert.ok(sd / m < 0.02, `relative sd ${(sd / m * 100).toFixed(2)}%`);
});

test('grid carbon intensities are plausible and unique', () => {
  const ids = new Set();
  for (const [id, , k] of G) {
    assert.ok(k > 0 && k < 1.2, id);
    assert.ok(!ids.has(id), `duplicate grid ${id}`);
    ids.add(id);
  }
});

test('static markup has unique ids and the required page metadata', () => {
  const body = html.slice(0, html.lastIndexOf('<script>'));
  const ids = [...body.matchAll(/\sid="([^"$]+)"/g)].map((m) => m[1]);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert.deepEqual(dup, [], `duplicate ids: ${dup}`);
  assert.match(html, /<meta name="claude:search" content="[^"]{40,600}">/);
  assert.match(html, /<meta name="viewport" content="width=device-width/);
  assert.doesNotMatch(html, /<script src=/, 'page should stay self-contained');
});
