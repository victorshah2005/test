/**
 * A 200-year "shell model" of low Earth orbit, in the spirit of NASA's and ESA's
 * source-sink models used to study the Kessler syndrome.
 *
 * Space between 250 and 2,000 km is cut into 35 shells, 50 km thick. Each shell holds
 * three populations (objects larger than 10 cm):
 *   S  working satellites (they can dodge)
 *   D  derelicts: dead satellites and rocket bodies (large, can't dodge)
 *   N  fragments (debris)
 *
 * Each time step:
 *   1. Collisions. Expected collisions between populations X and Y in a shell follow
 *      kinetic gas theory: rate = σ·v·Nₓ·N_y / V (½ for a population with itself).
 *      Dodging scales any pair involving a working satellite by (1 − avoid).
 *      In the stochastic mode the count is drawn from a Poisson distribution.
 *   2. Fragments from those collisions are spread into the shell and its neighbours.
 *   3. Launches add satellites; satellites retire after ~5 years and a fraction
 *      (1 − pmd) of them are left behind as derelicts; old derelicts sometimes explode.
 *   4. Active debris removal tows derelicts out of the most crowded shells.
 *   5. Atmospheric drag moves objects down one shell; residence time grows
 *      exponentially with altitude and shrinks when the Sun is active.
 *
 * Numbers are calibrated so today's sky gives roughly one catastrophic collision every
 * ~15 years. This is a teaching model, not a forecast.
 */

/** Shell grid: first shell starts at 250 km, each 50 km thick, 35 shells (to 2,000 km). */
export const SHELLS = { h0: 250, dh: 50, n: 35 };

const RE = 6371;
const YEAR = 3.156e7;
const REL_SPEED_KMS = 10; // typical collision closing speed in LEO

export const shellCentre = (k) => SHELLS.h0 + SHELLS.dh * (k + 0.5);

/**
 * Rough orbital lifetime (years) of a 10 cm-class object at altitude h (km).
 * Exponential atmosphere with 62 km scale height: ~0.1 yr at 300 km.
 * @param {number} solar activity multiplier (1 average, >1 busy Sun = denser air)
 */
export function lifetimeYears(h, solar = 1) {
  return (0.1 * Math.exp((h - 300) / 62)) / solar;
}

/**
 * Distribute `count` objects across shells around altitude h. With sd = 0 they go into
 * the shell(s) within 25 km of h (split evenly when h sits exactly on a boundary);
 * otherwise a Gaussian of width sd km.
 *
 * Bug fixed while writing tests: this used `< 25`, so constellations at exactly 550,
 * 800, 1,100 and 1,200 km (on a shell boundary) got zero weight and silently vanished,
 * about 3,900 satellites. See test/kessler.test.js "initialPopulation".
 */
function addAround(arr, h, count, sd) {
  const w = [];
  let total = 0;
  for (let k = 0; k < SHELLS.n; k++) {
    const c = shellCentre(k);
    const v = sd ? Math.exp(-((c - h) ** 2) / (2 * sd * sd)) : Math.abs(c - h) <= 25 ? 1 : 0;
    w.push(v);
    total += v;
  }
  if (!total) return;
  for (let k = 0; k < SHELLS.n; k++) arr[k] += (count * w[k]) / total;
}

/** Initial populations per shell, matching the December 2026 catalogue. */
export function initialPopulation() {
  const S = new Float64Array(SHELLS.n),
    D = new Float64Array(SHELLS.n),
    N = new Float64Array(SHELLS.n);
  const shells = [
    [480, 3000],
    [550, 2700],
    [540, 1500],
    [530, 2600],
    [570, 700],
    [560, 658],
    [1200, 651],
    [630, 427],
    [800, 275],
    [1100, 249],
    [780, 80],
    [1414, 48],
  ];
  for (const [h, c] of shells) addAround(S, h, c, 0);
  addAround(S, 600, 2000, 90);
  addAround(S, 700, 1200, 200);
  addAround(D, 800, 2200, 120);
  addAround(D, 1000, 900, 150);
  addAround(D, 1450, 300, 60);
  addAround(D, 600, 600, 100);
  addAround(N, 800, 12500, 110);
  addAround(N, 550, 4000, 80);
  addAround(N, 1000, 4500, 120);
  addAround(N, 1450, 1600, 60);
  addAround(N, 420, 2000, 60);
  return { S, D, N };
}

/**
 * Draw from a Poisson distribution with mean m.
 *  - tiny m: Bernoulli (P(≥2) is negligible)
 *  - m < 30: Knuth's multiplication method
 *  - large m: normal approximation N(m, √m), via Box-Muller
 */
export function samplePoisson(m, rng) {
  if (m <= 0) return 0;
  if (m < 0.3) return rng() < m ? 1 : 0;
  if (m < 30) {
    const L = Math.exp(-m);
    let k = 0,
      p = 1;
    do {
      k++;
      p *= rng();
    } while (p > L);
    return k - 1;
  }
  let u = 0;
  while (!u) u = rng();
  return Math.max(0, Math.round(m + Math.sqrt(m) * Math.sqrt(-2 * Math.log(u)) * Math.cos(6.2832 * rng())));
}

/** Where new satellites are launched (altitude km, share of launches). */
export const LAUNCH_PROFILE = [
  [480, 0.25],
  [530, 0.2],
  [560, 0.15],
  [630, 0.1],
  [1100, 0.12],
  [800, 0.08],
  [600, 0.1],
];

/** How fragments from a collision in shell k spread: [shell offset, share]. */
const FRAGMENT_SPREAD = [
  [0, 0.5],
  [-1, 0.18],
  [1, 0.18],
  [-2, 0.07],
  [2, 0.07],
];

/**
 * Run the model.
 * @param {object} p
 * @param {number} p.launches satellites launched per year
 * @param {number} p.pmd post-mission disposal success, 0..1
 * @param {number} p.avoid fraction of collisions involving a working satellite that are dodged, 0..1
 * @param {number} p.adr derelicts removed per year (active debris removal)
 * @param {number} p.years horizon
 * @param {number} p.solar solar activity multiplier
 * @param {number} p.explode explosions per year per 8,000 derelicts (×200 fragments)
 * @param {number} p.kf collision-rate calibration factor
 * @param {() => number} [p.rng] if given, collisions are sampled (Monte Carlo); otherwise expected values
 * @param {number} [p.dt] time step in years (default 0.05, or 0.1 when sampling)
 * @param {boolean} [p.lite] skip the per-shell heat map output
 * @returns {{years:number[], tot:{S:number,D:number,N:number}[], col:number[], heat:number[][], cum:number}}
 */
export function runModel(p) {
  const { S, D, N } = initialPopulation();
  const dt = p.dt ?? (p.rng ? 0.1 : 0.05);
  const steps = Math.round(p.years / dt);
  const n = SHELLS.n;

  const volume = [], // shell volume, km³
    residence = [], // years a derelict spends in the shell before drag pulls it down
    residenceN = [], // fragments have higher area-to-mass, so fall twice as fast
    launchShare = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    const h = shellCentre(k);
    volume[k] = 4 * Math.PI * (RE + h) ** 2 * SHELLS.dh;
    residence[k] = lifetimeYears(h + 25, p.solar) - lifetimeYears(h - 25, p.solar);
    residenceN[k] = residence[k] * 0.5;
  }
  for (const [h, w] of LAUNCH_PROFILE) launchShare[Math.floor((h - SHELLS.h0) / SHELLS.dh)] += w;

  const years = [],
    tot = [],
    col = [],
    heat = [];
  let cum = 0,
    colYear = 0;

  for (let s = 0; s <= steps; s++) {
    const newFrags = new Float64Array(n);

    // 1-2. collisions and their fragments
    for (let k = 0; k < n; k++) {
      // K = σ·v·(seconds per year)/V, in "collisions per object pair per year";
      // fragments are smaller, so they get a reduced cross-section.
      const K = (p.kf * 1e-5 * REL_SPEED_KMS * YEAR) / volume[k],
        Ks = K * 0.3,
        Kn = K * 0.1;
      const a = 1 - p.avoid;
      // satellite–satellite: both operators coordinate, so only 5% are real risks
      const rSS = 0.5 * K * S[k] * S[k] * a * 0.05,
        rSD = K * S[k] * D[k] * a,
        rDD = 0.5 * K * D[k] * D[k],
        rNS = Ks * N[k] * S[k] * a,
        rND = Ks * N[k] * D[k],
        rNN = 0.5 * Kn * N[k] * N[k]; // tiny fragment–fragment hits: grind, don't count
      let nSS = rSS * dt,
        nSD = rSD * dt,
        nDD = rDD * dt,
        nNS = rNS * dt,
        nND = rND * dt;
      if (p.rng) {
        // Monte Carlo: draw how many collisions happen, then which kind each one is
        const m = nSS + nSD + nDD + nNS + nND;
        let c = samplePoisson(m, p.rng);
        nSS = nSD = nDD = nNS = nND = 0;
        while (c-- > 0) {
          // pick the collision type with probability proportional to its rate
          const x = p.rng() * m;
          if (x < rSS * dt) nSS++;
          else if (x < (rSS + rSD) * dt) nSD++;
          else if (x < (rSS + rSD + rDD) * dt) nDD++;
          else if (x < (rSS + rSD + rDD + rNS) * dt) nNS++;
          else nND++;
        }
      }
      const c = nSS + nSD + nDD + nNS + nND;
      cum += c;
      colYear += c;
      // big-on-big collisions are catastrophic (~1,000+ pieces > 10 cm)
      const frags = nSS * 1000 + nSD * 1200 + nDD * 1500 + nNS * 150 + nND * 150 + rNN * 5 * dt;
      S[k] = Math.max(0, S[k] - (2 * nSS + nSD + nNS));
      D[k] = Math.max(0, D[k] - (nSD + 2 * nDD + nND));
      N[k] = Math.max(0, N[k] - rNN * dt);
      for (const [o, w] of FRAGMENT_SPREAD) {
        const j = k + o;
        if (j >= 0 && j < n) newFrags[j] += frags * w;
      }
    }

    // 3. launches, retirement, explosions
    for (let k = 0; k < n; k++) {
      S[k] += p.launches * launchShare[k] * dt;
      const retired = (S[k] / 5) * dt; // ~5-year design life
      S[k] -= retired;
      D[k] += retired * (1 - p.pmd);
      newFrags[k] += ((p.explode * dt * D[k]) / 8000) * 200;
    }

    // 4. active debris removal: greedily take from the fullest shell
    let toRemove = p.adr * dt;
    while (toRemove > 1e-9) {
      let best = 0;
      for (let k = 1; k < n; k++) if (D[k] > D[best]) best = k;
      if (D[best] < 1) break;
      const x = Math.min(toRemove, D[best] - 0.5);
      D[best] -= x;
      toRemove -= x;
      if (x <= 0) break;
    }

    // 5. drag: a fraction dt/residence of each shell sinks one shell lower
    for (let k = 0; k < n; k++) {
      const fd = Math.min(1, dt / residence[k]),
        fn = Math.min(1, dt / residenceN[k]);
      const outD = D[k] * fd,
        outN = N[k] * fn;
      D[k] -= outD;
      N[k] -= outN;
      if (k > 0) {
        D[k - 1] += outD;
        N[k - 1] += outN;
      }
    }
    for (let k = 0; k < n; k++) N[k] += newFrags[k];

    // record once per simulated year
    if (s % Math.round(1 / dt) === 0) {
      let tS = 0,
        tD = 0,
        tN = 0;
      for (let k = 0; k < n; k++) {
        tS += S[k];
        tD += D[k];
        tN += N[k];
      }
      years.push(s * dt);
      tot.push({ S: tS, D: tD, N: tN });
      col.push(s ? colYear : 0);
      colYear = 0;
      if (!p.rng && !p.lite) heat.push(Array.from(S, (x, k) => x + D[k] + N[k]));
    }
  }
  return { years, tot, col, heat, cum };
}

/** Total objects for a population snapshot. */
export const totalOf = (t) => t.S + t.D + t.N;
