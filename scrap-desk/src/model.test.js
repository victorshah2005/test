// Run with: node --test src/
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./model.js');

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('at calibration anchors every grade reproduces its source price', () => {
  for (const g of S.GRADES) near(S.price(g, S.ANCHORS), g.yard);
});

test('indexed grades scale linearly with their anchor; fixed grades do not move', () => {
  const up = { ...S.ANCHORS, comex: S.ANCHORS.comex * 1.1 };
  const bb = S.GRADES.find(g => g.id === 'bb');
  const ss = S.GRADES.find(g => g.id === 'ss304');
  near(S.price(bb, up), bb.yard * 1.1);
  near(S.price(ss, up), ss.yard);
});

test('copper grade ladder is ordered bare bright > #1 > #2 > insulated', () => {
  const r = id => S.ratio(S.GRADES.find(g => g.id === id));
  assert.ok(r('bb') > r('cu1') && r('cu1') > r('cu2') && r('cu2') > r('ins'));
});

test('valueLoad sums lines, ignores unknown ids and zero weights, applies spread', () => {
  const v = S.valueLoad([{ id: 'cu1', lb: 10 }, { id: 'nope', lb: 5 }, { id: 'ubc', lb: 0 }], S.ANCHORS, 0.1);
  assert.equal(v.lines.length, 1);
  near(v.mid, 42.9, 1e-9);
  near(v.low, 42.9 * 0.9);
  near(v.high, 42.9 * 1.1);
});

test('wire: stripping gain equals recovered copper times the bare bright vs discounted #1 gap', () => {
  const w = S.wire({ lb: 100, recovery: 0.8, rate: 20, cu1: 4, bb: 4.5, discount: 0.85 });
  near(w.asIs, 100 * 0.8 * 4 * 0.85);
  near(w.stripped, 100 * 0.8 * 4.5);
  near(w.hours, 5);
  near(w.perHour, (360 - 272) / 5);
});

test('seeded rng is repeatable and normal() has mean ~0, sd ~1', () => {
  const a = S.rng(7), b = S.rng(7);
  for (let i = 0; i < 5; i++) assert.equal(a(), b());
  const r = S.rng(1); let s = 0, s2 = 0; const n = 20000;
  for (let i = 0; i < n; i++) { const z = S.normal(r); s += z; s2 += z * z; }
  assert.ok(Math.abs(s / n) < 0.03);
  assert.ok(Math.abs(Math.sqrt(s2 / n) - 1) < 0.03);
});

test('realisedVol of a constant-growth series is zero; of known returns matches hand calc', () => {
  near(S.realisedVol([1, 1.01, 1.0201, 1.030301]), 0, 1e-12);
  const v = S.realisedVol([100, 101, 100]);
  const r1 = Math.log(1.01), r2 = Math.log(100 / 101), m = (r1 + r2) / 2;
  near(v, Math.sqrt((((r1 - m) ** 2 + (r2 - m) ** 2) / 1) * 252));
});

test('yard break-even: scaling volume by breakEven makes EBITDA zero', () => {
  const p = { feTons: 400, feSell: 380, feMargin: 0.2, nfLb: 30000, nfSell: 3, nfMargin: 0.12, freight: 25, staff: 5, wage: 4500, rent: 8000, equip: 9000, other: 6000 };
  const k = S.yard(p).breakEven;
  const scaled = { ...p, feTons: p.feTons * k, nfLb: p.nfLb * k };
  near(S.yard(scaled).ebitda, 0, 1e-6);
});

test('yardRisk with zero volatility collapses to the deterministic EBITDA', () => {
  const p = { feTons: 400, feSell: 380, feMargin: 0.2, nfLb: 30000, nfSell: 3, nfMargin: 0.12, freight: 25, staff: 5, wage: 4500, rent: 8000, equip: 9000, other: 6000, holdDays: 14, nfVol: 0, feVol: 0, rho: 0.5 };
  const r = S.yardRisk(p, 500, 3);
  near(r.p10, r.base.ebitda, 1e-6);
  near(r.p90, r.base.ebitda, 1e-6);
});

test('dataCentreCopper: 1 GW at 30 t/MW is 30,000 t', () => {
  const d = S.dataCentreCopper(1, 30, 5);
  near(d.tonnes, 30000);
  near(d.value, 30000 * S.LB_PER_T * 5, 1e-3);
});

test('trip: 10 miles each way at 20 mpg and $3/gal costs $3 of fuel', () => {
  const r = S.trip({ value: 100, miles: 10, mpg: 20, fuel: 3, hourly: 20, mph: 30, waitMin: 15 });
  near(r.fuelCost, 3);
  near(r.hours, 20 / 30 + 0.25);
  near(r.net, 100 - 3 - r.hours * 20);
});

test('upgrades: #2 to #1 gains the price gap on the full weight; wire uses recovery', () => {
  const p = id => S.price(S.GRADES.find(g => g.id === id), S.ANCHORS);
  const u = S.upgrades([{ id: 'cu2', lb: 10 }, { id: 'ins', lb: 10 }, { id: 'bb', lb: 5 }], S.ANCHORS, 0.8);
  const cu = u.find(x => x.id === 'cu2'), w = u.find(x => x.id === 'ins');
  near(cu.gain, 10 * (p('cu1') - p('cu2')));
  near(w.gain, 10 * 0.8 * p('bb') - 10 * p('ins'));
  assert.equal(u.length, 2);
});

test('sensitivity: a cost input has a negative upside swing and results are sorted', () => {
  const p = { feTons: 400, feSell: 380, feMargin: 0.4, nfLb: 30000, nfSell: 3, nfMargin: 0.12, freight: 25, staff: 5, wage: 4500, rent: 8000, equip: 9000, other: 6000 };
  const s = S.sensitivity(p, ['rent', 'feMargin', 'staff'], 0.1);
  assert.equal(s[0].k, 'feMargin');
  const rent = s.find(x => x.k === 'rent');
  near(rent.hi, -800);
  for (let i = 1; i < s.length; i++) assert.ok(s[i - 1].swing >= s[i].swing);
});

test('teardowns: parts add up to the stated total weight, and every grade id exists', () => {
  for (const k of Object.keys(S.TEARDOWNS)) {
    const t = S.TEARDOWNS[k];
    near(t.parts.reduce((s, x) => s + x.lb, 0), t.total, 1e-9);
    for (const x of t.parts) if (x.id) assert.ok(S.GRADES.some(g => g.id === x.id), x.id);
  }
});

test('teardown value is the sum of priced parts and ignores unpriced ones', () => {
  const r = S.teardown('server', S.ANCHORS);
  const manual = r.parts.filter(x => x.id).reduce((s, x) => s + x.value, 0);
  near(r.value, manual);
  assert.ok(r.metalLb < r.total);
});

test('localFactors: group median, fallback to overall, ignores junk', () => {
  const A = S.ANCHORS;
  const p = id => S.price(S.GRADES.find(g => g.id === id), A);
  const f = S.localFactors({ bb: p('bb') * 1.05, cu1: p('cu1') * 0.95, cu2: p('cu2') * 1.0, ubc: p('ubc') * 0.8, nope: 3, cast: 0 }, A);
  near(f.Copper, 1.0);
  near(f.Aluminium, 0.8);
  near(f.all, (0.95 + 1.0) / 2);
  const steel = S.GRADES.find(g => g.id === 'p1');
  near(S.price(steel, A, f), steel.yard * f.all);
  assert.equal(S.localFactors({}, A), null);
});

test('median handles odd and even lengths and does not mutate input', () => {
  const x = [3, 1, 2];
  assert.equal(S.median(x), 2);
  assert.deepEqual(x, [3, 1, 2]);
  assert.equal(S.median([4, 1, 3, 2]), 2.5);
});

test('ncdf matches known values', () => {
  near(S.ncdf(0), 0.5, 1e-7);
  near(S.ncdf(1.959964), 0.975, 1e-6);
  near(S.ncdf(-1), 0.158655, 1e-6);
});

test('hold: with no drift and no cost, waiting wins slightly less than half the time', () => {
  const r = S.hold({ value: 1000, days: 20, sigma: 0.3, mu: 0, costPerDay: 0 });
  assert.ok(r.pWin < 0.5 && r.pWin > 0.45);
  near(r.expected, 1000);
});

test('hold: closed form agrees with a seeded Monte Carlo', () => {
  const p = { value: 800, days: 15, sigma: 0.35, mu: 0.1, costPerDay: 2 };
  const r = S.hold(p), rand = S.rng(11), t = p.days / 252, n = 200000;
  let win = 0;
  for (let i = 0; i < n; i++) {
    const v = p.value * Math.exp((p.mu - p.sigma ** 2 / 2) * t + p.sigma * Math.sqrt(t) * S.normal(rand)) - p.days * p.costPerDay;
    if (v > p.value) win++;
  }
  near(win / n, r.pWin, 0.005);
});

test('hold: costs lower the win probability and zero days returns the value', () => {
  const a = S.hold({ value: 500, days: 10, sigma: 0.3, mu: 0, costPerDay: 0 });
  const b = S.hold({ value: 500, days: 10, sigma: 0.3, mu: 0, costPerDay: 3 });
  assert.ok(b.pWin < a.pWin);
  const z = S.hold({ value: 500, days: 0, sigma: 0.3, mu: 0, costPerDay: 3 });
  near(z.p50, 500);
});

test('quiz bank: every question has 4 distinct options, a valid answer and an explanation', () => {
  assert.ok(S.QUIZ.length >= 12);
  for (const x of S.QUIZ) {
    assert.equal(x.o.length, 4);
    assert.equal(new Set(x.o).size, 4);
    assert.ok(Number.isInteger(x.a) && x.a >= 0 && x.a < 4);
    assert.ok(x.why.length > 20);
  }
});

test('score counts answered and correct', () => {
  const bank = [{ a: 1 }, { a: 0 }, { a: 2 }];
  assert.deepEqual(S.score([1, 3, undefined], bank), { right: 1, done: 2, total: 3 });
});

test('shuffle is a repeatable permutation', () => {
  const a = S.shuffle(16, 5), b = S.shuffle(16, 5);
  assert.deepEqual(a, b);
  assert.deepEqual([...a].sort((x, y) => x - y), [...Array(16).keys()]);
});
