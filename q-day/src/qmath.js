/* Q-Day countdown: pure maths, no DOM. Inlined into index.html by scripts/build.mjs and unit-tested with node --test. */
const QM = (() => {
  /* ---------- trend lines on a log scale ---------- */
  // Least-squares fit of log10(q) against year. Returns centred form y = my + b (x - mx) and standard errors.
  function fit(pts) {
    const n = pts.length, xs = pts.map(p => p.y), ys = pts.map(p => Math.log10(p.q));
    const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
    let sxx = 0, sxy = 0;
    xs.forEach((x, i) => { sxx += (x - mx) ** 2; sxy += (x - mx) * (ys[i] - my); });
    const b = sxy / sxx;
    let rss = 0;
    xs.forEach((x, i) => { rss += (ys[i] - my - b * (x - mx)) ** 2; });
    const s2 = n > 2 ? rss / (n - 2) : 0.25;
    return { mx, my, b, sa: Math.sqrt(s2 / n), sb: Math.sqrt(s2 / sxx), f: x => my + b * (x - mx) };
  }
  // Same slope, restarted from a real value today (the hardware record has not followed its old trend).
  const anchor = (F, q0, t0) => ({ my: Math.log10(q0), mx: t0, b: F.b, f: x => Math.log10(q0) + F.b * (x - t0) });
  // Year where a falling line A meets a rising line B; Infinity if they never meet.
  function crossOf(A, B) {
    const d = B.b - A.b;
    return d <= 0 ? Infinity : (A.my - B.my - A.b * A.mx + B.b * B.mx) / d;
  }
  // Spread of naive crossings: every estimate subset, each with one point dropped, against
  // the hardware fit with one point dropped (restarted from the record), plus a stalled record.
  function crossRange(est, hw, record, today, sets) {
    const out = [];
    for (const pick of sets) {
      const pts = est.filter(pick);
      for (let i = -1; i < pts.length; i++) {
        if (i >= 0 && pts.length <= 3) continue;
        const A = fit(pts.filter((_, k) => k !== i));
        for (let j = -1; j < hw.length; j++) out.push(crossOf(A, anchor(fit(hw.filter((_, k) => k !== j)), record, today)));
        out.push(A.b < 0 ? A.mx + (Math.log10(record) - A.my) / A.b : Infinity);
      }
    }
    const f = out.filter(Number.isFinite);
    return { lo: Math.min(...f), hi: Math.max(...out), n: out.length };
  }

  /* ---------- number theory ---------- */
  const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
  const modpow = (b, e, m) => { let r = 1; b %= m; while (e > 0) { if (e & 1) r = r * b % m; b = b * b % m; e >>= 1; } return r; };
  // Multiplicative order of a mod N. Throws instead of looping forever when it doesn't exist.
  function order(a, N) {
    if (!(N > 1) || gcd(a, N) !== 1) throw new RangeError(`order(${a}, ${N}) is undefined`);
    let x = a % N, r = 1;
    while (x !== 1) { x = x * a % N; r++; }
    return r;
  }
  // Convergents h/k of num/den with k <= maxD.
  function cf(num, den, maxD) {
    const out = [];
    let a = num, b = den, h0 = 0, h1 = 1, k0 = 1, k1 = 0;
    while (b) {
      const q = Math.floor(a / b), h2 = q * h1 + h0, k2 = q * k1 + k0;
      if (k2 > maxD) break;
      out.push([h2, k2]);
      [a, b] = [b, a - q * b]; h0 = h1; h1 = h2; k0 = k1; k1 = k2;
    }
    return out;
  }

  // Shor's reduction needs an odd N with at least two distinct prime factors; the page also caps N for speed.
  function checkN(N, max = 1023) {
    if (!Number.isInteger(N) || N < 15 || N > max) return { ok: false, reason: `Pick a whole number from 15 to ${max}.` };
    if (N % 2 === 0) return { ok: false, reason: 'Even numbers have the factor 2 already: pick an odd one.' };
    let p = 0;
    for (let d = 3; d * d <= N; d += 2) if (N % d === 0) { p = d; break; }
    if (!p) return { ok: false, reason: `${N} is prime: there is nothing to factor.` };
    let m = N; while (m % p === 0) m /= p;
    if (m === 1) return { ok: false, reason: `${N} is a power of ${p}: Shor's trick needs two different prime factors.` };
    return { ok: true };
  }
  // Distance between two residues on the circle mod q.
  const modDist = (x, y, q) => { const d = (((x - y) % q) + q) % q; return Math.min(d, q - d); };

  /* ---------- Shor: exact outcome distribution ---------- */
  // After the work register is read, the counting register holds x0, x0+r, ...; the QFT turns each comb
  // into a geometric series: |sum_{k<m} e^{i k th}|^2 = sin^2(m th/2)/sin^2(th/2), th = 2 pi c r / Q.
  // Combs have length mHi or mHi-1, so P(c) is a two-term closed form. O(Q) time, no state vector.
  function shorDist(N, a) {
    const n = Math.ceil(Math.log2(N)), t = 2 * n, Q = 2 ** t, r = order(a, N);
    const mHi = Math.ceil(Q / r), cntHi = Q - (mHi - 1) * r, cntLo = r - cntHi, mLo = mHi - 1;
    const g = (m, th) => { const s = Math.sin(th / 2); if (Math.abs(s) < 1e-12) return m * m; const v = Math.sin(m * th / 2) / s; return v * v; };
    const P = new Float64Array(Q);
    let tot = 0;
    for (let c = 0; c < Q; c++) {
      const th = 2 * Math.PI * ((c * r) % Q) / Q;
      P[c] = (cntHi * g(mHi, th) + (cntLo > 0 ? cntLo * g(mLo, th) : 0)) / (Q * Q);
      tot += P[c];
    }
    for (let c = 0; c < Q; c++) P[c] /= tot;
    return { n, t, Q, r, P };
  }
  // Brute force reference: build every amplitude and Fourier-transform it. Only for tiny N (tests).
  function shorDistBrute(N, a) {
    const n = Math.ceil(Math.log2(N)), Q = 2 ** (2 * n), groups = new Map();
    for (let x = 0; x < Q; x++) { const f = modpow(a, x, N); if (!groups.has(f)) groups.set(f, []); groups.get(f).push(x); }
    const P = new Float64Array(Q);
    for (const xs of groups.values()) for (let c = 0; c < Q; c++) {
      let re = 0, im = 0;
      for (const x of xs) { const th = 2 * Math.PI * c * x / Q; re += Math.cos(th); im += Math.sin(th); }
      P[c] += (re * re + im * im) / (Q * Q);
    }
    return P;
  }
  // Classical post-processing of one measured c.
  function postprocess(c, Q, N, a) {
    const conv = cf(c, Q, N);
    let r = null;
    for (const [, k] of conv) if (k > 0 && modpow(a, k, N) === 1) { r = k; break; }
    if (c === 0) return { conv, r, status: 'zero' };
    if (!r) return { conv, r, status: 'miss' };
    if (r % 2) return { conv, r, status: 'odd' };
    const y = modpow(a, r / 2, N);
    if (y === N - 1) return { conv, r, status: 'minus1' };
    const f1 = gcd(y - 1, N);
    // A convergent can land on a multiple of the true period; then y can be 1 and the gcd is trivial.
    if (f1 === 1 || f1 === N) return { conv, r, y, status: 'trivial' };
    return { conv, r, y, status: 'ok', factors: [Math.min(f1, N / f1), Math.max(f1, N / f1)] };
  }
  // Exact probability that one shot ends with the factors.
  function successProb(N, a, D) {
    let ps = 0;
    for (let c = 1; c < D.Q; c++) if (D.P[c] > 1e-12 && postprocess(c, D.Q, N, a).status === 'ok') ps += D.P[c];
    return ps;
  }
  // Inverse-CDF sampling with a uniform u in [0,1).
  function sample(cdf, u) { let lo = 0, hi = cdf.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (cdf[m] < u) lo = m + 1; else hi = m; } return lo; }
  function cumulative(P) { const c = new Float64Array(P.length); let s = 0; for (let i = 0; i < P.length; i++) { s += P[i]; c[i] = s; } return c; }

  /* ---------- expert curve (Mosca) ---------- */
  const erf = x => { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + .3275911 * x); return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-x * x)); };
  const Phi = z => .5 * (1 + erf(z / Math.SQRT2));
  const invPhi = p => { let lo = -8, hi = 8; for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (Phi(m) < p) lo = m; else hi = m; } return (lo + hi) / 2; };
  // Log-normal CDF through (t1,p1) and (t2,p2).
  function lognormalThrough(t1, p1, t2, p2) {
    const z1 = invPhi(p1), z2 = invPhi(p2), s = (Math.log(t2) - Math.log(t1)) / (z2 - z1), m = Math.log(t1) - s * z1;
    return t => t <= 0 ? 0 : Phi((Math.log(t) - m) / s);
  }

  /* ---------- surface-code sizing ---------- */
  // eps(d) = eps7 * Lambda^{-(d-7)/2}; smallest odd d with eps(d) <= target; rotated patch 2d^2 - 1 qubits.
  function surfaceCode(lambda, { eps7 = 1.43e-3, logical = 1399, days = 5, cycleUs = 1, failBudget = 0.1 } = {}) {
    const target = failBudget / (logical * days * 86400e6 / cycleUs);
    const steps = Math.max(0, Math.ceil(Math.log(eps7 / target) / Math.log(lambda)));
    const d = 7 + 2 * steps, per = 2 * d * d - 1;
    return { target, d, per, total: logical * per };
  }

  /* ---------- classical vs quantum cost ---------- */
  // Number field sieve exponent: (64/9)^(1/3) (ln N)^(1/3) (ln ln N)^(2/3).
  const nfsExp = bits => { const l = bits * Math.LN2; return 1.923 * Math.cbrt(l) * Math.pow(Math.log(l), 2 / 3); };
  const classicalYears = (bits, cores = 1e6) => 2700 * Math.exp(nfsExp(bits) - nfsExp(829)) / cores; // RSA-250: 2,700 core-years
  const quantumYears = bits => (5 / 365) * (bits / 2048) ** 3; // Gidney 2025: under a week for 2048 bits

  /* ---------- Grover search ---------- */
  // One marked item among N. With sin(th) = 1/sqrt(N), after t iterations (oracle + inversion about the mean)
  // the marked amplitude is sin((2t+1) th) and each other amplitude is cos((2t+1) th)/sqrt(N-1).
  function grover(N, t) {
    const th = Math.asin(1 / Math.sqrt(N)), ang = (2 * t + 1) * th;
    return { marked: Math.sin(ang), other: Math.cos(ang) / Math.sqrt(N - 1), p: Math.sin(ang) ** 2 };
  }
  const groverBest = N => Math.floor(Math.PI / (4 * Math.asin(1 / Math.sqrt(N))));
  // Explicit state-vector reference for tests: returns all N amplitudes after t steps.
  function groverBrute(N, t, target = 0) {
    let v = new Float64Array(N).fill(1 / Math.sqrt(N));
    for (let s = 0; s < t; s++) {
      v[target] = -v[target];
      const mean = v.reduce((a, b) => a + b) / N;
      v = v.map(x => 2 * mean - x);
    }
    return v;
  }

  /* ---------- learning with errors toy ---------- */
  // Gauss-Jordan elimination mod prime q on the first n equations of A s = b.
  function solveMod(A, b, q) {
    const n = A[0].length, M = A.slice(0, n).map((r, i) => [...r, b[i]]);
    const inv = x => modpow(((x % q) + q) % q, q - 2, q);
    for (let c = 0; c < n; c++) {
      let p = c; while (p < n && M[p][c] % q === 0) p++;
      if (p === n) return null;
      [M[c], M[p]] = [M[p], M[c]];
      const iv = inv(M[c][c]); M[c] = M[c].map(v => v * iv % q);
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; M[r] = M[r].map((v, k) => ((v - f * M[c][k]) % q + q) % q); }
    }
    return M.map(r => r[n]);
  }

  return { grover, groverBest, groverBrute, checkN, modDist, fit, anchor, crossOf, crossRange, gcd, modpow, order, cf, shorDist, shorDistBrute, postprocess, successProb, sample, cumulative, Phi, invPhi, lognormalThrough, surfaceCode, nfsExp, classicalYears, quantumYears, solveMod };
})();
if (typeof module !== 'undefined') module.exports = QM;
