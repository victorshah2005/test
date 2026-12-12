# Learning guide: how the AI energy receipt works

A study guide to the page. Read it with `index.html` open beside it; everything lives in that one file, with the CSS at the top, the markup in the middle and one `<script>` at the bottom.

**Contents**

1. [The big picture](#1-the-big-picture)
2. [The data tables](#2-the-data-tables)
3. [State, rendering and undo](#3-state-rendering-and-undo)
4. [The receipt arithmetic](#4-the-receipt-arithmetic)
5. [Uncertainty: bounds, proof and Monte Carlo](#5-uncertainty-bounds-proof-and-monte-carlo)
6. [The 2030 scenario chart](#6-the-2030-scenario-chart)
7. [Share image, story mode, live ticker](#7-share-image-story-mode-live-ticker)
8. [Tests and CI](#8-tests-and-ci)
9. [Interview questions and answers](#9-interview-questions-and-answers)
10. [Starter exercises](#10-starter-exercises)

---

## 1. The big picture

```
index.html
  ├─ <style>        one palette (high-voltage yellow, black, paper), light and dark via light-dark()
  ├─ markup         hero (controls + receipt) → agents chart → 2030 explorer → everyday terms + grids
  │                 → shrink tips → scale → disclosures → precision proof → method and sources
  └─ <script>       data tables → state S → render() rebuilds every live section from S
```

Design rules that shape the code:

- **One state object, one render.** Every control writes into `S`, then `render()` recomputes and redraws everything. No section keeps its own copy of the numbers, so they can never disagree.
- **Data in arrays, markup from `map().join('')`.** Tasks, presets, grids, comparisons and countries are plain arrays; adding a row is a one-line change.
- **Self-contained.** No libraries and no network calls besides Google Fonts, so the page works as an artifact, on GitHub Pages, or opened from disk.

## 2. The data tables

| Table | Shape | Source |
| --- | --- | --- |
| `T` tasks | `{k, n, d, lo, ref, hi, max}` in Wh per use | TokWatt (arXiv 2610.39846), harmonised to servers + facility overhead |
| `P` presets | daily counts and days per week | made up to be typical; marked as profiles, not data |
| `G` grids | `[id, name, kg CO₂ per kWh]` | Ember Global Electricity Review 2026 (2025 values), some national approximations |
| `C` comparisons | `[kWh per unit, label]` | rounded public averages |
| `W` scale rows | `[name, TWh per year]` | IEA (data centres), approximate national consumption |

Water uses 1.1 L/kWh on site (Google: 0.26 mL per 0.24 Wh prompt) plus 3.8 L/kWh at power plants when chosen (OpenAI, Dec 2026: 11 mL per 2.9 Wh average query, US sites).

## 3. State, rendering and undo

`S` holds counts `v`, days per week `d`, estimate `est` (`lo`/`ref`/`hi`/`my`), grid, water scope `w`, price `pr`, distance unit `u` (miles for en-US and en-GB browsers, kilometres elsewhere), scenario rates `e` and `g`, and custom values `my`. It is saved to `localStorage` under `aimeter1` after each render; old saves are upgraded in place by filling missing keys, so the key never changes.

- **Input coalescing.** A single delegated `input` listener updates `S`, calls `sync()` to mirror `S` back into every control, then `req()` schedules one `render()` 16 ms later. Dragging a slider fires dozens of events; only one render runs per frame.
- **Undo.** `save()` remembers the last rendered state as a JSON string in `prev`. Before a change, `snap()` pushes `prev` onto the history `H`, but only if 800 ms have passed since the last push, so one slider drag is one undo step. Presets, grid rows, scenarios and Reset force a snapshot.
- **Hash presets.** `#casual`, `#office`, `#creator`, `#developer` select a preset on load and on `hashchange`.

## 4. The receipt arithmetic

For each task with a count: `kWh/year = count × Wh per use × days per week × 52 / 1000`. CO₂ multiplies the total by the grid intensity; water and cost multiply by fixed rates. Shrink tips are recomputed from your own counts, e.g. moving half your reasoning answers to quick chats saves `n/2 × (reasoning − chat) × days`.

A useful unit trick drives the "billion people" section: kWh per person per year × 10⁹ people = the same number in TWh.

## 5. Uncertainty: bounds, proof and Monte Carlo

The total is `T = D · Σ nᵢ eᵢ` with each `eᵢ ∈ [loᵢ, hiᵢ]`.

1. **Tight bounds.** `T` is increasing in every `eᵢ`, so its extremes are `D Σ nᵢ loᵢ` and `D Σ nᵢ hiᵢ`, and both are attained by admissible values.
2. **Mediant inequality.** `R = Σ nᵢ hiᵢ / Σ nᵢ loᵢ` lies between `min(hiᵢ/loᵢ)` and `max(hiᵢ/loᵢ)`. Proof: if every ratio is ≥ m then `Σ nᵢ hiᵢ ≥ m Σ nᵢ loᵢ`; same for the maximum.
3. **Correlation.** `Var(Σ Xᵢ) = Σ σᵢ² + 2 Σ ρᵢⱼ σᵢ σⱼ` rises with ρ, so independent errors give the narrowest band and fully correlated errors the widest.
4. **Significant figures.** From the geometric centre the bounds are a factor `√R` away; once `√R > 1.1` only the first digit is solid.

`sim()` draws 5,000 samples. Each task's energy is drawn from a triangular distribution in log space with mode at `ref` (`ltri()`, inverse-CDF sampling). The independent case draws a fresh `u` per task; the correlated case reuses one `u` for all tasks. A seeded PRNG (`rng`, mulberry32) keeps the numbers stable between renders. Percentile noise shrinks as `1/√N`; at 5,000 it is under 1%, far below a factor-of-two spread, which is why more draws would not help.

## 6. The 2030 scenario chart

Three curves over 2026–2030: use alone `T·gᵗ`, efficiency alone `T/eᵗ`, net `T·(g/e)ᵗ`. The SVG is drawn at its real width inside a `ResizeObserver`, on a log axis so exponential curves become straight lines. End labels are nudged apart so they never overlap. A visually hidden `#ftab` table repeats the plotted values, so screen readers get the numbers rather than just the chart's label.

## 7. Share image, story mode, live ticker

- **Share image** draws a 1080×1350 card on a `<canvas>` after `document.fonts.ready`, then shows it as an `<img>` in a dialog, because artifact frames block downloads (long-press or right-click saves it).
- **Story mode** steps through the four presets with captions on a timer, slower under `prefers-reduced-motion`.
- **Ticker** multiplies seconds since load by the IEA 2025 rate (485 TWh/year ≈ 55 GW).

## 8. Tests and CI

`tests/receipt.test.mjs` has no dependencies. It pulls `T`, `P`, `G`, `rng`, `ltri` and `sim` out of the page's script by bracket matching and checks:

- task ranges are ordered; preset totals match the numbers quoted in the copy;
- proof steps 1 and 2 hold on thousands of random mixes;
- the sampler stays in range and is monotone; Monte Carlo is deterministic and inside the bounds, with the correlated band at least as wide;
- simulation noise is under 2% at N=5,000;
- static ids are unique (a duplicate once broke the scale chart), metadata is present, and the page loads no external scripts.

Run `node --test 'ai-energy-receipt/tests/*.test.mjs'`. CI runs the same command on every PR that touches the folder.

## 9. Interview questions and answers

**Why one big render instead of updating only what changed?** The page draws a few hundred elements; a full render takes milliseconds, and it rules out sections disagreeing. Coalescing input events keeps it smooth.

**Why log-triangular rather than normal errors?** Energy estimates span orders of magnitude and cannot go negative. A log-space distribution respects both, and the triangle's mode puts the most weight on the reference value.

**Why show the independent and correlated cases instead of one answer?** The correlation between task estimates is not published. Any single choice would hide an assumption; the two extremes bracket the truth.

**How would you add a new task type?** Add one object to `T` with a source; the sliders, receipt, chart, tests and simulation all pick it up. Then add a tip if there is an honest way to reduce it.

## 10. Starter exercises

1. Add a "voice conversation" task with a sourced Wh range and a matching tip.
2. Let the user set a correlation ρ between 0 and 1 and blend the two Monte Carlo cases with a Gaussian copula.
3. Add a data-centre location option that swaps the grid for a provider's reported regional mix.
4. Write a test that the shrink tips never claim to save more than the total.
5. Add per-hour carbon intensity so evening and midday use differ.
