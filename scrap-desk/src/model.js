// Scrap desk model: pure functions, no DOM. Runs in the browser (window.Scrap) and in Node (require).
// Every price here is derived from three market anchors so that changing an anchor reprices everything.
(function (root) {
  const LB_PER_T = 2204.62;   // pounds per metric tonne
  const LB_PER_GT = 2240;     // pounds per gross (long) ton, how US mills settle ferrous scrap
  const LB_PER_NT = 2000;     // pounds per net (short) ton, how most yards quote steel to the public

  // Market anchors as of mid-December 2026. Sources are listed on the page.
  const ANCHORS = {
    comex: 5.4058,   // COMEX HG copper, $/lb, close 11 Dec 2026 (metalcharts.org)
    lmeAl: 3080,     // LME aluminium cash, $/t, 10 Dec 2026 (westmetall.com)
    hms: 425         // #1 HMS delivered to US mills, $/gross ton, December 2026 settle (Steel Market Update)
  };

  // National-average yard buying prices on 11 Dec 2026 (scrapmetalindex.com), used to calibrate ratios.
  // ratio = yard price / anchor in the same unit. Fixed grades are not tied to an anchor.
  const GRADES = [
    { id: 'bb',    name: 'Bare bright copper', group: 'Copper', base: 'comex', yard: 4.43 },
    { id: 'cu1',   name: '#1 copper',          group: 'Copper', base: 'comex', yard: 4.29 },
    { id: 'cu2',   name: '#2 copper',          group: 'Copper', base: 'comex', yard: 4.09 },
    { id: 'ins',   name: 'Insulated wire (THHN/Romex)', group: 'Copper', base: 'comex', yard: 2.82 },
    { id: 'rad',   name: 'Al/Cu radiators',    group: 'Copper', base: 'comex', yard: 2.00 },
    { id: 'motor', name: 'Electric motors',    group: 'Copper', base: 'comex', yard: 0.279 },
    { id: 'red',   name: 'Red brass',          group: 'Brass',  base: 'comex', yard: 3.23 },
    { id: 'yel',   name: 'Yellow brass',       group: 'Brass',  base: 'comex', yard: 2.60 },
    { id: 'ext',   name: 'Aluminium extrusion (6063)', group: 'Aluminium', base: 'lmeAl', yard: 0.860 },
    { id: 'whl',   name: 'Aluminium wheels',   group: 'Aluminium', base: 'lmeAl', yard: 0.853 },
    { id: 'ubc',   name: 'Aluminium cans (UBC)', group: 'Aluminium', base: 'lmeAl', yard: 0.597 },
    { id: 'sid',   name: 'Siding and gutters', group: 'Aluminium', base: 'lmeAl', yard: 0.578 },
    { id: 'sht',   name: 'Clean sheet aluminium', group: 'Aluminium', base: 'lmeAl', yard: 0.552 },
    { id: 'cast',  name: 'Cast aluminium',     group: 'Aluminium', base: 'lmeAl', yard: 0.536 },
    { id: 'ss316', name: '316 stainless',      group: 'Other',  base: null, yard: 0.695 },
    { id: 'ss304', name: '304 stainless',      group: 'Other',  base: null, yard: 0.353 },
    { id: 'pb',    name: 'Clean soft lead',    group: 'Other',  base: null, yard: 0.374 },
    { id: 'zn',    name: 'Die-cast zinc',      group: 'Other',  base: null, yard: 0.351 },
    { id: 'p1',    name: '#1 prepared steel',  group: 'Steel',  base: 'hms', yard: 222 / LB_PER_NT },
    { id: 'p2',    name: '#2 prepared steel',  group: 'Steel',  base: 'hms', yard: 204 / LB_PER_NT },
    { id: 'castfe',name: 'Cast iron / light iron', group: 'Steel', base: 'hms', yard: 204 / LB_PER_NT },
    { id: 'unp',   name: 'Unprepared steel',   group: 'Steel',  base: 'hms', yard: 178 / LB_PER_NT }
  ];

  // Convert an anchor to $/lb so every ratio is unitless.
  function anchorPerLb(key, a) {
    if (key === 'comex') return a.comex;
    if (key === 'lmeAl') return a.lmeAl / LB_PER_T;
    if (key === 'hms') return a.hms / LB_PER_GT;
    throw new Error('unknown anchor ' + key);
  }

  // Ratio of the yard price to its anchor at calibration time.
  function ratio(g) {
    return g.base ? g.yard / anchorPerLb(g.base, ANCHORS) : null;
  }

  // Price one grade ($/lb) for a given set of anchors. Fixed grades keep their calibrated price.
  function price(g, a) {
    return g.base ? ratio(g) * anchorPerLb(g.base, a) : g.yard;
  }

  // Value a load: rows of {id, lb}. spread is the +/- fraction between a stingy and a generous yard.
  function valueLoad(rows, a, spread) {
    const byId = Object.fromEntries(GRADES.map(g => [g.id, g]));
    let mid = 0, lb = 0;
    const lines = rows.filter(r => byId[r.id] && r.lb > 0).map(r => {
      const p = price(byId[r.id], a);
      mid += p * r.lb; lb += r.lb;
      return { id: r.id, name: byId[r.id].name, lb: r.lb, perLb: p, value: p * r.lb };
    });
    return { lines, lb, mid, low: mid * (1 - spread), high: mid * (1 + spread) };
  }

  // Strip or sell as is. recovery = copper fraction by weight; rate = lb stripped per hour.
  // Yards pay for insulated wire roughly as recovery x #1 price x discount (a processing haircut).
  function wire({ lb, recovery, rate, cu1, bb, discount }) {
    const asIs = lb * recovery * cu1 * discount;
    const stripped = lb * recovery * bb;
    const hours = lb / rate;
    const gain = stripped - asIs;
    return { asIs, stripped, hours, gain, perHour: hours > 0 ? gain / hours : 0 };
  }

  // Seeded PRNG (mulberry32) so simulations are repeatable and testable.
  function rng(seed) {
    let t = seed >>> 0;
    return function () {
      t += 0x6D2B79F5;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }
  function normal(rand) { // Box-Muller
    let u = 0; while (u === 0) u = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
  }

  // Annualised volatility from a series of closes (log returns, sample std, 252 trading days).
  function realisedVol(closes) {
    const r = [];
    for (let i = 1; i < closes.length; i++) r.push(Math.log(closes[i] / closes[i - 1]));
    const m = r.reduce((s, x) => s + x, 0) / r.length;
    const v = r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1);
    return Math.sqrt(v * 252);
  }

  // One month of a small yard. Deterministic part: spread x tons minus costs.
  // Risk part: inventory is held `holdDays` before sale, so its value moves with the market.
  function yard(p) {
    const fe = p.feTons * p.feSell * p.feMargin;           // ferrous gross margin, $
    const nf = p.nfLb * p.nfSell * p.nfMargin;             // non-ferrous gross margin, $
    const freight = p.feTons * p.freight + (p.nfLb / LB_PER_NT) * p.freight;
    const costs = p.staff * p.wage + p.rent + p.equip + p.other + freight;
    const ebitda = fe + nf - costs;
    // Break-even scale: multiply both volumes by k so that margins cover fixed costs.
    const fixed = p.staff * p.wage + p.rent + p.equip + p.other;
    const perUnit = fe + nf - freight;
    const breakEven = perUnit > 0 ? fixed / perUnit : Infinity;
    return { fe, nf, freight, costs, ebitda, breakEven };
  }

  // Monte Carlo of the month including price moves on inventory held holdDays.
  function yardRisk(p, n, seed) {
    const base = yard(p);
    const rand = rng(seed);
    const t = p.holdDays / 252;
    const feInv = p.feTons * p.feSell * (1 - p.feMargin);  // what you paid for the ferrous you hold
    const nfInv = p.nfLb * p.nfSell * (1 - p.nfMargin);
    const out = [];
    for (let i = 0; i < n; i++) {
      // Copper and steel are correlated but not tightly; rho is an assumption shown on the page.
      const z1 = normal(rand), z2 = p.rho * z1 + Math.sqrt(1 - p.rho ** 2) * normal(rand);
      const nfMove = Math.exp(p.nfVol * Math.sqrt(t) * z1 - 0.5 * p.nfVol ** 2 * t) - 1;
      const feMove = Math.exp(p.feVol * Math.sqrt(t) * z2 - 0.5 * p.feVol ** 2 * t) - 1;
      out.push(base.ebitda + nfInv * nfMove + feInv * feMove);
    }
    out.sort((a, b) => a - b);
    const q = f => out[Math.min(out.length - 1, Math.floor(f * out.length))];
    return { base, p10: q(0.1), p50: q(0.5), p90: q(0.9), pLoss: out.filter(x => x < 0).length / n, sims: out };
  }

  // Copper locked inside tomorrow's scrap. tPerMW from SMM (20 to 40 t/MW).
  function dataCentreCopper(gw, tPerMW, comex) {
    const t = gw * 1000 * tPerMW;
    return { tonnes: t, value: t * LB_PER_T * comex };
  }


  // Is the drive worth it? Round trip cost of fuel plus your time, against the load value.
  function trip({ value, miles, mpg, fuel, hourly, mph, waitMin }) {
    const fuelCost = (2 * miles / mpg) * fuel;
    const hours = (2 * miles / mph) + waitMin / 60;
    const timeCost = hours * hourly;
    return { fuelCost, hours, timeCost, net: value - fuelCost - timeCost };
  }

  // Grade upgrades a seller can usually make with a little work. to = better grade, how = the work.
  const UPGRADES = {
    cu2: { to: 'cu1', how: 'cut out soldered joints and fittings' },
    ins: { to: 'bb', how: 'strip it (see strip or sell)', factor: 'recovery' },
    unp: { to: 'p1', how: 'cut it to yard size' },
    p2: { to: 'p1', how: 'separate thick pieces from thin sheet', share: 0.3 },
    rad: { to: 'cu2', how: 'cut the copper tubes out of the fins', share: 0.5 },
    sid: { to: 'sht', how: 'pull nails and steel', share: 1 }
  };
  // For each upgradable line, the money gained. recovery is the copper share for wire.
  function upgrades(rows, a, recovery) {
    const byId = Object.fromEntries(GRADES.map(g => [g.id, g]));
    return rows.filter(r => UPGRADES[r.id] && r.lb > 0).map(r => {
      const u = UPGRADES[r.id], from = price(byId[r.id], a), to = price(byId[u.to], a);
      const after = u.factor === 'recovery' ? r.lb * recovery * to : r.lb * (u.share || 1) * to + r.lb * (1 - (u.share || 1)) * from;
      return { id: r.id, to: u.to, how: u.how, lb: r.lb, gain: after - r.lb * from };
    }).filter(x => x.gain > 0).sort((x, y) => y.gain - x.gain);
  }

  // One-at-a-time sensitivity: move each input by +/-pct and record EBITDA. Sorted by swing.
  function sensitivity(p, keys, pct) {
    const base = yard(p).ebitda;
    return keys.map(k => {
      const lo = yard({ ...p, [k]: p[k] * (1 - pct) }).ebitda, hi = yard({ ...p, [k]: p[k] * (1 + pct) }).ebitda;
      return { k, lo: lo - base, hi: hi - base, swing: Math.abs(hi - lo) };
    }).sort((x, y) => y.swing - x.swing);
  }

  const api = { LB_PER_T, LB_PER_GT, LB_PER_NT, ANCHORS, GRADES, anchorPerLb, ratio, price, valueLoad, wire, rng, normal, realisedVol, yard, yardRisk, dataCentreCopper, trip, UPGRADES, upgrades, sensitivity };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Scrap = api;
})(typeof self !== 'undefined' ? self : this);
