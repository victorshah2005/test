// Run: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const QM = require('../src/qmath.js');

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b}`);

test('number theory basics', () => {
  assert.equal(QM.gcd(91, 35), 7);
  assert.equal(QM.modpow(7, 4, 15), 1);
  assert.equal(QM.order(2, 91), 12);
  assert.equal(QM.order(4, 21), 3);
  // Regression: an empty N box once reached order(a, 0) and froze the page.
  assert.throws(() => QM.order(2, 0), RangeError);
  assert.throws(() => QM.order(3, 21), RangeError);
});

test('continued fractions find the period hidden in c/Q', () => {
  const conv = QM.cf(1365, 16384, 91);
  assert.ok(conv.some(([h, k]) => h === 1 && k === 12));
  assert.ok(conv.every(([, k]) => k <= 91));
});

test('closed-form Shor distribution equals a brute-force state-vector calculation', () => {
  for (const [N, a] of [[15, 7], [15, 2], [21, 2], [33, 5], [35, 3]]) {
    const D = QM.shorDist(N, a), B = QM.shorDistBrute(N, a);
    let sum = 0, maxErr = 0;
    for (let c = 0; c < D.Q; c++) { sum += D.P[c]; maxErr = Math.max(maxErr, Math.abs(D.P[c] - B[c])); }
    close(sum, 1, 1e-12, `sum N=${N}`);
    assert.ok(maxErr < 1e-12, `N=${N} a=${a} max error ${maxErr}`);
  }
});

test('when r divides Q all probability sits exactly on multiples of Q/r', () => {
  const D = QM.shorDist(15, 7); // r = 4, Q = 256
  assert.equal(D.r, 4);
  for (let c = 0; c < D.Q; c++) close(D.P[c], c % 64 === 0 ? 0.25 : 0, 1e-12, `c=${c}`);
});

test('post-processing turns a good measurement into factors', () => {
  assert.deepEqual(QM.postprocess(64, 256, 15, 7).factors, [3, 5]);
  assert.equal(QM.postprocess(128, 256, 15, 7).status, 'miss'); // 1/2 gives d = 2, and 7^2 ≠ 1 mod 15
  assert.equal(QM.postprocess(0, 256, 15, 7).status, 'zero');
  // Regression: a convergent that is a multiple of an odd period must not report N = N × 1.
  for (let c = 1; c < 1024; c++) { const R = QM.postprocess(c, 1024, 21, 4); assert.notEqual(R.status, 'ok', `c=${c}`); }
});

test('exact success probability per shot', () => {
  close(QM.successProb(15, 7, QM.shorDist(15, 7)), 0.5, 1e-12, 'N=15 a=7');
  assert.equal(QM.successProb(21, 4, QM.shorDist(21, 4)), 0, 'odd period can never work');
  const p = QM.successProb(91, 2, QM.shorDist(91, 2));
  assert.ok(p > 0.3 && p < 0.4, `N=91 a=2 gives ${p}`); // roughly phi(12)/12 = 1/3
});

test('sampling follows the cumulative distribution', () => {
  const cdf = QM.cumulative(new Float64Array([0.1, 0, 0.6, 0.3]));
  assert.equal(QM.sample(cdf, 0.05), 0);
  assert.equal(QM.sample(cdf, 0.1), 0);
  assert.equal(QM.sample(cdf, 0.5), 2);
  assert.equal(QM.sample(cdf, 0.95), 3);
});

test('log-scale fit recovers an exact exponential and lines cross where expected', () => {
  const pts = [2000, 2001, 2002, 2003].map(y => ({ y, q: 10 ** (2 * (y - 2000)) }));
  const F = QM.fit(pts);
  close(F.b, 2, 1e-12); close(F.f(2005), 10, 1e-9); close(F.sb, 0, 1e-9);
  const A = { my: 4, mx: 2020, b: -1 }, B = { my: 0, mx: 2020, b: 1 };
  close(QM.crossOf(A, B), 2022, 1e-12);
  assert.equal(QM.crossOf(B, A), Infinity);
  const R = QM.anchor({ b: 0.3 }, 1121, 2026.95);
  close(R.f(2026.95), Math.log10(1121), 1e-12);
});

test('crossing range on the page data is wide and starts after today', () => {
  // Copy of the data in src/page.html.
  const EST = [[2012.6, 1e9, 'surface'], [2019.4, 2e7, 'surface'], [2025.4, 9e5, 'surface'], [2026.2, 1e5, 'qLDPC'], [2026.45, 1.02e5, 'qLDPC'], [2026.83, 22593, 'cat']].map(([y, q, code]) => ({ y, q, code }));
  const HW = [[2016.3, 5], [2019.8, 53], [2021.9, 127], [2022.9, 433], [2023.95, 1121]].map(([y, q]) => ({ y, q }));
  const CR = QM.crossRange(EST, HW, 1121, 2026.95, [() => true, p => p.code === 'surface', p => p.y > 2026]);
  assert.ok(CR.lo > 2026.95, `lo ${CR.lo}`);
  assert.ok(CR.hi - CR.lo > 5, `range ${CR.lo}–${CR.hi} should span years`);
});

test('expert curve passes through both survey points', () => {
  const F = QM.lognormalThrough(10, 0.28, 15, 0.51);
  close(F(10), 0.28, 1e-4); close(F(15), 0.51, 1e-4);
  assert.equal(F(0), 0);
  assert.ok(F(40) > F(20));
});

test('surface-code sizing', () => {
  const now = QM.surfaceCode(2.14), good = QM.surfaceCode(10);
  assert.equal(now.d, 87); assert.equal(good.d, 33);
  close(good.target, 0.1 / (1399 * 5 * 86400e6), 1e-30);
  assert.equal(good.per, 2 * 33 * 33 - 1);
  assert.ok(now.total > 2e7 && good.total < 3.1e6 && good.total > 2.9e6);
  let prev = Infinity;
  for (let L = 1.5; L <= 12; L += 0.5) { const t = QM.surfaceCode(L).total; assert.ok(t <= prev); prev = t; }
});

test('cost curves are calibrated to their anchors', () => {
  close(QM.classicalYears(829, 1), 2700, 1e-9);
  close(QM.quantumYears(2048), 5 / 365, 1e-12);
  const c = QM.classicalYears(2048);
  assert.ok(c > 1e8 && c < 1e9, `2048-bit classical ${c} years on a million cores`);
  close(QM.quantumYears(4096) / QM.quantumYears(2048), 8, 1e-12);
});

test('elimination solves noiseless equations mod q and fails on singular ones', () => {
  let seed = 1; const R = () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 97;
  for (let trial = 0; trial < 50; trial++) {
    const s = [R(), R(), R(), R()], A = Array.from({ length: 10 }, () => [R(), R(), R(), R()]);
    const b = A.map(r => r.reduce((t, a, j) => t + a * s[j], 0) % 97);
    const got = QM.solveMod(A, b, 97);
    if (got) assert.deepEqual(got, s);
  }
  assert.equal(QM.solveMod([[1, 2], [2, 4]], [0, 0], 97), null);
});

test('choosing N for Shor', () => {
  assert.ok(QM.checkN(91).ok); assert.ok(QM.checkN(1023).ok); assert.ok(QM.checkN(15).ok);
  for (const bad of [13, 97, 1021, 27, 125, 343, 92, 14, 1025, 91.5]) assert.equal(QM.checkN(bad).ok, false, `N=${bad}`);
  assert.match(QM.checkN(27).reason, /power of 3/);
  assert.match(QM.checkN(97).reason, /prime/);
});

test('modular distance wraps around', () => {
  assert.equal(QM.modDist(1, 96, 97), 2);
  assert.equal(QM.modDist(50, 2, 97), 48);
  assert.equal(QM.modDist(5, 5, 97), 0);
});

test('Grover closed form matches a step-by-step simulation', () => {
  for (const N of [4, 16, 64, 1024]) for (let t = 0; t <= 3 * QM.groverBest(N); t++) {
    const v = QM.groverBrute(N, t), G = QM.grover(N, t);
    close(v[0], G.marked, 1e-10, `N=${N} t=${t} marked`);
    close(v[1], G.other, 1e-10, `N=${N} t=${t} other`);
  }
  assert.equal(QM.grover(4, 1).p.toFixed(12), '1.000000000000'); // N = 4 is solved in exactly one step
  assert.equal(QM.groverBest(1024), 25);
  assert.ok(QM.grover(1024, 25).p > 0.999);
  assert.ok(QM.grover(1024, 50).p < 0.01, 'overshooting undoes the gain');
});
