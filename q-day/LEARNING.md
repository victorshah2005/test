# Learning guide: how Q-Day countdown works

Read this with `src/qmath.js` open beside it. Every number the page shows comes from a pure function in that file, and every function has a test in `test/qmath.test.cjs`. The page script in `src/page.html` only draws.

**Contents**

1. [The big picture](#1-the-big-picture)
2. [Trend lines and why there is no date](#2-trend-lines-and-why-there-is-no-date)
3. [The quality gap and surface-code sizing](#3-the-quality-gap-and-surface-code-sizing)
4. [Shor's algorithm without a state vector](#4-shors-algorithm-without-a-state-vector)
5. [Post-processing: continued fractions and gcd](#5-post-processing-continued-fractions-and-gcd)
6. [Mosca's inequality and the expert curve](#6-moscas-inequality-and-the-expert-curve)
7. [Classical versus quantum cost](#7-classical-versus-quantum-cost)
8. [Learning with errors](#8-learning-with-errors)
9. [Build, tests, CI](#9-build-tests-ci)
10. [Interview questions and answers](#10-interview-questions-and-answers)
11. [Exercises](#11-exercises)

---

## 1. The big picture

```
src/qmath.js   pure maths (QM object)            ──┐
src/page.html  markup + CSS + UI script, /*QMATH*/ ──┴─ scripts/build.mjs ─→ index.html (one file)
```

The artifact host serves a single HTML document, so the build simply pastes the maths into the page. Keeping the maths separate buys two things: it runs under Node for tests, and the page script reads as drawing code only. Colours for canvas come from a hidden probe element (`css()` in the page) because canvas cannot read `light-dark()` custom properties directly.

## 2. Trend lines and why there is no date

`fit(pts)` is ordinary least squares on log10(qubits) against year, written in centred form `y = my + b(x − mx)` so the intercept and slope errors are uncorrelated (`sa = s/√n`, `sb = s/√Sxx`).

Two lines `a₁ + b₁t` (falling estimates) and `a₂ + b₂t` (rising hardware) meet at `t* = (a₁ − a₂)/(b₂ − b₁)` (`crossOf`). The denominator is the closing speed. A first-order error estimate is

```
δt* ≈ (δa₁ − δa₂ + t*·(δb₁ − δb₂)) / (b₂ − b₁)
```

so slope errors are multiplied by how far ahead you extrapolate. That is why `crossRange` doesn't report one number: it refits with every estimate subset, drops each point in turn, restarts the hardware line from today's real record (`anchor`, because IBM Condor's 1,121 has stood since 2023, below the old trend), and adds a "record stays stuck" case. The band on the chart is the min to max of all of those.

Hardware points: only record gate-based processors are fitted. Neutral-atom arrays are drawn hollow because not all their atoms have been used in a computation.

## 3. The quality gap and surface-code sizing

A run of Gidney's 2025 construction: 1,399 logical qubits for about 5 days at a 1 µs cycle, so 1,399 × 4.32×10¹¹ ≈ 6×10¹⁴ qubit-cycles. For a 90% chance of no logical fault the per-qubit-cycle failure must be at most 0.1 / 6×10¹⁴ ≈ 1.7×10⁻¹⁶.

Surface codes suppress errors exponentially in the distance d: `ε(d) = ε₇ · Λ^(−(d−7)/2)`, anchored to Google Willow's measured ε₇ = 1.43×10⁻³ and Λ = 2.14. `surfaceCode(Λ)` finds the smallest odd d that meets the target and multiplies by 2d² − 1 physical qubits per rotated patch. At Λ = 2.14 that is d = 87 and about 21 million qubits; at Λ = 10 (0.1% physical error) d = 33 and about 3 million. The model leaves out magic-state factories (more qubits) and Gidney's yoked codes and cultivation (fewer), which is why it lands within a factor of three of his "under a million".

## 4. Shor's algorithm without a state vector

Prepare `Σₓ |x⟩|aˣ mod N⟩` with t = 2⌈log₂N⌉ counting qubits, Q = 2ᵗ. Reading the work register leaves `|x₀⟩ + |x₀+r⟩ + … ` (m terms). The QFT sends that comb to amplitudes

```
(1/Q) Σₖ e^{2πi c (x₀ + k r)/Q}  ⇒  |·|² = sin²(mθ/2) / (Q² sin²(θ/2)),  θ = 2π c r / Q
```

The phase from x₀ drops out of the modulus. Combs come in only two lengths, ⌈Q/r⌉ and ⌈Q/r⌉ − 1, with known counts, so `shorDist` computes every P(c) in O(Q) time with no 2^(t+n)-entry vector. `shorDistBrute` builds the amplitudes the long way; the test asserts they agree to 10⁻¹².

Honesty note: `shorDist` needs r, which it gets from `order()`, the slow classical loop. So the panel shows exactly what an ideal quantum computer would measure; it is not a way to factor faster.

## 5. Post-processing: continued fractions and gcd

A measured c is close to j·Q/r. The convergents of c/Q (`cf`) with denominators ≤ N include r/gcd(j,r). `postprocess` tests each denominator k for aᵏ ≡ 1 (mod N). If r is even and a^(r/2) ≢ −1, then gcd(a^(r/2) − 1, N) is a non-trivial factor.

The tests caught a real bug here: a convergent can be a *multiple* of an odd period (e.g. 6 for a = 4, N = 21, r = 3), and then a^(k/2) = 1 so the gcd is N. That case now returns `'trivial'`. `successProb` sums P(c) over every c that ends in `'ok'`, giving the exact per-shot success chance (exactly 1/2 for N = 15, a = 7).

## 6. Mosca's inequality and the expert curve

If x (years data must stay secret) + y (years to migrate) > z (years until a code-breaking machine), you are exposed. z is uncertain, so the page reports P(z < x + y). The Global Risk Institute's 2025 report gives "quite possible (28–49%)" within 10 years and "likely (51–70%)" within 15. `lognormalThrough` fits a log-normal CDF through the low ends (calm curve) and the high ends (alarmed curve): with z₁ = Φ⁻¹(p₁), z₂ = Φ⁻¹(p₂), σ = ln(t₂/t₁)/(z₂ − z₁), μ = ln t₁ − σz₁. Φ uses the Abramowitz–Stegun erf approximation (error < 1.5×10⁻⁷) and Φ⁻¹ uses bisection.

## 7. Classical versus quantum cost

The number field sieve costs `exp((64/9)^(1/3) (ln N)^(1/3) (ln ln N)^(2/3))`. `classicalYears` calibrates that to RSA-250 (829 bits, about 2,700 core-years in 2020) and divides by a million cores. `quantumYears` scales Gidney's 5 days for 2048 bits as bits³. Doubling the key multiplies quantum time by 8 and classical time by about 10¹¹, which is why bigger RSA keys are not a defence.

Grover's lower bound (Bennett, Bernstein, Brassard, Vazirani 1997) is the reason AES-256 survives: any quantum search over 2ᵏ keys needs Ω(2^(k/2)) queries.

The Grover panel is exact too. With one marked item among N and sin θ = 1/√N, each step (flip the marked sign, reflect about the mean) is a rotation by 2θ in the plane spanned by the marked state and the uniform mix of the rest. After t steps the marked amplitude is sin((2t+1)θ) and every other is cos((2t+1)θ)/√(N−1) (`grover`). The best stop is ⌊π/(4θ)⌋ ≈ (π/4)√N (`groverBest`); going further rotates past the target and the odds fall again. `groverBrute` applies the two reflections to an explicit vector, and the test checks they agree.

## 8. Learning with errors

`solveMod` is Gauss–Jordan elimination mod a prime (inverses by Fermat: a^(q−2)). With exact equations it recovers the secret. Add an error of ±1 or ±2 to each equation and elimination multiplies and mixes those errors through every row, so the answer fails the check equations. Real ML-KEM-768 uses 768 small secret coefficients mod 3,329; the best known attacks are lattice reduction, still around 2¹⁶⁰ or more operations, with no Shor-like quantum shortcut known.

## 9. Build, tests, CI

- `node scripts/build.mjs` writes `index.html`; `--check` fails when it is stale.
- `node --test test/*.test.cjs` runs the tests in about a second, most of it the brute-force Shor check.
- `.github/workflows/q-day-ci.yml` runs both on any change under `q-day/`.
- Publishing: the artifact is the built `index.html`.

## 10. Interview questions and answers

**Why can the page say "exact" about Shor's distribution?** Because after the work register is read the counting register is an arithmetic comb, and the QFT of a comb is a closed-form geometric series. Summing the two comb lengths gives every probability, checked against brute force.

**Why is the period shown classically a cheat, and why is that fine?** Computing r is the hard part; the panel uses it to compute what the hardware would produce. It teaches the interference pattern and post-processing, not a speed-up.

**Why not report the year the lines cross?** The crossing depends on slopes divided by their difference. Dropping one 2026 point or noticing the hardware record has stalled moves it by years, so the honest output is a range.

**Why does qubit quality matter more than count?** Required code distance grows like log(1/target)/log Λ, and qubits per logical grow like d². Raising Λ from 2 to 10 cuts the machine from about 21 million to 3 million qubits without adding any.

**Why does AES-256 survive?** Grover's quadratic speed-up is provably optimal, so a 256-bit key still needs about 2¹²⁸ quantum steps, and Grover parallelises poorly.

**What is Mosca's inequality?** x + y > z means data you send today will still matter when it can be decrypted.

## 11. Exercises

1. Add a new resource estimate to `EST` in `src/page.html` and the test copy; watch the crossing band move.
2. Add a "factory overhead" multiplier to `surfaceCode` and a slider for it.
3. Let users type any odd composite N up to 1,023 and reject prime powers.
4. Replace the log-normal expert curve with a Weibull and compare the Mosca numbers.
5. Extend the LWE toy to show the error vector growing during elimination, row by row.
