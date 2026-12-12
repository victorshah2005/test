# Learning guide: Scrap desk

This project was built with AI assistance (Claude). This guide is here so you can explain every part of it yourself, answer questions about it, and extend it by hand. Work through it once with the code open beside you.

## 1. What it does

Scrap desk is a single-page tool for someone entering the scrap metal business:

| Section | What it answers |
|---|---|
| Weigh ticket | What is this load worth at a typical yard today? |
| Money left on the table | Which bits of work (cutting, stripping, sorting) would raise the price? |
| Is the drive worth it? | What's left after fuel and your time? |
| Match my yard's prices | Reprice everything to one local yard from a few of its posted prices |
| Teardown | How much metal, by grade, is in a 2011-era car or a GPU server? |
| Identify a grade | What grade is this piece of metal, and what should I fix before selling? |
| Strip or sell | Is stripping insulated wire worth my time? |
| Sell or wait | What are the odds that holding copper for N days beats selling now? |
| Yard simulator | Would a small yard make money this month, and how risky is it? |
| Test yourself | A 16-question quiz on grades, units, codes, tariffs and rules |
| Market, future, trade talk, rules | Context: prices, tariffs, demand drivers, vocabulary, regulation |

## 2. How the code is organised

```
scrap-desk/
  index.html        built single file (what gets published) - don't edit by hand
  build.sh          inlines src/model.js into src/page.html -> index.html
  src/model.js      all the maths: pure functions, no DOM
  src/model.test.js unit tests (node:test, no dependencies)
  src/page.html     markup, CSS, and the UI script that calls the model
```

**Why split model from page?** The model has no idea a web page exists. That means it can be tested in Node, reasoned about on its own, and reused (for example in a command-line tool). The UI script only reads inputs, calls model functions, and writes results. This is the most important design idea in the project; expect to be asked about it.

Run it:

```sh
node --test src/model.test.js   # 24 tests
./build.sh --check              # fails if index.html is stale (CI runs both)
./build.sh                      # regenerate index.html
open index.html                 # or double-click it
```

## 3. The pricing model (src/model.js)

### Anchors and ratios

Yards don't invent prices; they price off a market. Copper scrap follows COMEX copper futures, aluminium follows the LME plus the US Midwest premium, and steel follows what mills pay each month.

So each grade stores:

- `base`: which anchor it follows (`comex`, `lmeAl`, `hms`, or `null` for fixed)
- `yard`: the national-average yard price on the calibration day (11 Dec 2026)

`ratio(g) = g.yard / anchorPerLb(g.base, ANCHORS)` is computed once. To price a grade under new market conditions: `price = ratio x newAnchor`.

**Units are the trap.** COMEX is $/lb, LME is $/metric tonne, mill steel is $/gross ton (2,240 lb), and yards quote steel per net ton (2,000 lb). `anchorPerLb` converts everything to $/lb first so every ratio is unitless. A bug here would be off by 10 to 12% and look plausible.

**Limitation to be honest about:** a fixed ratio assumes the yard's margin is a percentage of the price. In reality part of the margin is a fixed cost per pound (handling, freight), so when copper falls the ratio usually falls too. A better model is `price = a x anchor - b`. That's exercise 3.

### valueLoad

Loops over the rows, prices each, sums. `spread` produces a low/high range (stingy yard vs generous yard). Unknown grades and zero weights are filtered out, which the tests check.

### wire

`asIs = lb x recovery x price(#1) x (1 - haircut)` is what a yard pays for insulated wire; `stripped = lb x recovery x price(bare bright)`. Divide the difference by hours to get your effective hourly wage. The haircut was calibrated so 80% recovery wire matches the market average insulated price, which is a good example of fitting one free parameter to one data point (and why that isn't proof the model is right).

### yard and yardRisk

`yard(p)` is a monthly P&L:

```
gross margin = steel tons x mill price x spread% + non-ferrous lb x sale price x spread%
costs        = staff x wage + rent + equipment + overheads + freight
EBITDA       = gross margin - costs
```

Break-even scale `k` solves `k x (margins - freight) = fixed costs`. A test checks that scaling volume by `k` gives EBITDA of exactly zero.

`yardRisk` adds price risk. Material you bought sits in the yard for `holdDays` before you sell it, and its value moves with the market. Each simulated month:

1. Draw two correlated standard normals: `z2 = rho x z1 + sqrt(1 - rho^2) x e`.
2. Turn each into a price move with geometric Brownian motion: `exp(sigma x sqrt(t) x z - sigma^2 t / 2) - 1`. The `- sigma^2 t / 2` term makes the expected move zero.
3. Add `inventory value x move` to the base EBITDA.

1,000 runs give a distribution; the page shows the 10th and 90th percentiles and the share of losing months.

The random generator is **seeded** (`mulberry32`), so the same inputs always give the same chart, which is what makes the simulation testable. `Math.random()` couldn't be tested this way.

### realisedVol

Copper volatility comes from the last 30 COMEX closes (2 Nov to 11 Dec 2026): log returns, sample standard deviation, times sqrt(252) trading days. 29 returns is still a small sample, and that window includes a sharp sell-off, so treat the number as rough.

### hold (sell now or wait)

Under geometric Brownian motion the log of the price after `t` years is normal with mean `(mu - sigma^2/2) t` and standard deviation `sigma sqrt(t)`. Holding wins when `value x e^X - cost > value`, i.e. `X > ln(1 + cost/value)`, so

```
P(win) = 1 - Phi((ln(1 + cost/value) - (mu - sigma^2/2) t) / (sigma sqrt(t)))
```

`Phi` is the normal CDF, computed with the Abramowitz-Stegun erf approximation (`ncdf`). Two things worth explaining in an interview:

- With no drift and no cost, P(win) is slightly **under** 50%: the median of a log-normal is below its mean, because of the `- sigma^2/2` term.
- A test checks the closed form against a 200,000-path seeded Monte Carlo. Checking an analytic answer against a simulation (and vice versa) is a good habit.

The model's honest weakness is fat tails: real copper had a -5.2% day on 18 Nov 2026, which GBM at this volatility treats as rare.

### sensitivity

Moves each input 10% each way, one at a time, and sorts by swing. This is a "tornado chart". It shows that steel spread and volume dominate a small yard's result, which is a real business insight: a yard lives or dies on ferrous volume and buying discipline.

### localFactors (match my yard)

The user types a few prices their own yard posts. For each, `quote / modelPrice` says how far that yard is from the national average. The factor for a group (Copper, Brass, Aluminium, Steel) is the **median** of those ratios; groups with no quote use the median of all of them. `price(g, a, f)` multiplies by the factor.

Why the median? One typo (4.9 instead of 0.49) would wreck a mean, but barely moves a median. This is a standard robust-statistics choice and a good interview talking point. Steel quotes are typed per net ton and converted to $/lb before calibrating, the same unit trap as before.

Factors are recomputed only when quotes change, not when anchors change. Otherwise moving COMEX would recompute the factor against the new price and snap every grade straight back to the typed quotes, cancelling the repricing.

### teardown

`TEARDOWNS` holds the material breakdown of a 2011 average US car (Oak Ridge / Wards) and a Lenovo SR670 GPU server, each part mapped to the nearest grade or `null` when it has no metal price here (circuit boards, plastics). A test checks the parts sum exactly to the stated total weight, which catches data-entry slips.

### quiz (QUIZ, score, shuffle)

The questions are data: question, four options, index of the right one, and an explanation. A test checks every question has four distinct options and a valid answer, so a typo in the bank fails CI instead of confusing a reader.

`shuffle(n, seed)` is a Fisher-Yates shuffle driven by the seeded generator, so "Start again" gives a new but repeatable order. The options are shuffled too (seeded per question), because in the bank the right answer is often option 2 and a pattern like that is easy to game. Answers are stored as the option's original index, so shuffling the display never changes the scoring.

### upgrades and trip

`upgrades` maps lower grades to the grade you could reach with work (cut #2 copper to #1, strip wire, cut steel to size) and returns the gain. `trip` subtracts round-trip fuel and your time from the load value.

## 4. The UI (src/page.html)

- **State** lives in a few plain objects (`rows`, `A` for anchors, `W` wire, `Y` yard, `T` trip, `F` future) and is saved to `localStorage` inside try/catch, because the page may run where storage is blocked.
- **Rendering** is "redraw from state": each `drawX()` function rebuilds its section's HTML from state with `map(...).join('')`. No framework. It's simple and fast enough because the DOM is small.
- **Events** use delegation: one listener on `#rows` handles every row's inputs by reading the element id (`g3` = grade select on row 3, `w3` = weight).
- **Undo** pushes a JSON snapshot of `rows` before each change.
- **Charts** are hand-written SVG (line chart, histogram) and HTML bars with `%` widths. A `ResizeObserver` redraws the SVG when its width changes.
- **Grade identifier** is a decision tree stored as data (`TREE` for questions, `LEAF` for answers). The UI just walks it with a `path` stack, so Back is `path.pop()`.
- **Theme**: CSS `light-dark()` variables give light and dark themes from one stylesheet.

## 5. Where the numbers come from

Every market number on the page has a source listed at the bottom, with a date. Estimates (recovery rates, stripping speeds, yard cost assumptions) are labelled as estimates on the page. If you present this, say clearly: the prices are calibrated estimates from public data on one day, not quotes.

## 6. Questions you might be asked

**About the code**

1. Why keep the model free of DOM code? (Testability, reuse, separation of concerns.)
2. How would you add live prices? (A small server or scheduled job fetches anchors from a licensed data feed and writes JSON; the page reads it. Browser-side fetches to third-party sites are blocked by CORS and usually by licence terms.)
3. Why a seeded random generator? (Repeatable results; tests can assert on outputs.)
4. What does `- sigma^2 t / 2` do in the price simulation? (Makes the expected price move zero under log-normal returns.)
5. What's the weakness of a 9-return volatility estimate, and how would you improve it? (High sampling error; use a longer window, EWMA, or implied volatility from options.)
6. How would you scale this to many yards and users? (Backend for prices and accounts, per-yard price sheets, history in a database.)
7. Why does the tornado chart show steel spread and steel price with identical bars? (Both enter the margin as a product, so a 10% change in either has the same effect.)
8. Walk through how a change in the COMEX box reaches the ticket. (Input event -> `onAnchor` -> new `A` -> each draw function calls `S.price` with `A`.)
9. Why is the chance that waiting wins below 50% even with no costs? (Log-normal median < mean.)

**About the business**

1. What's the difference between a gross ton and a net ton, and who uses which?
2. Why is bare bright worth more than #2 copper? (Purity and no processing; it can go almost straight into a furnace.)
3. What does "COMEX minus 20" mean?
4. Why does holding inventory create risk for a yard, and how could it be hedged? (Prices move while you hold; non-ferrous can be hedged with COMEX/LME futures, ferrous much less easily.)
5. What do Section 232 tariffs do to US scrap prices? (Raise domestic metal prices, and so scrap; copper scrap itself was excluded from the copper tariff.)
6. What are the legal duties when buying from the public? (ID, records, hold periods, restricted items; varies by state.)
7. Where will future scrap volumes come from? (Data centres, EVs, grid equipment, e-waste.)

## 7. Exercises to do yourself

Do these without AI help first; they are sized from 30 minutes to a weekend.

1. **Add a grade.** Add "Lead-acid batteries" with a fixed price. Add it to the identifier tree. Write a test that it reprices correctly (it shouldn't move with COMEX).
2. **Show a payout for each yard.** Let the user enter two yards' price sheets and show which one pays more for this load, after the drive.
3. **Better pricing model.** Change `price` to `a x anchor - b` (a percentage plus a fixed cost per pound). Calibrate `a` and `b` from two days of prices. Write tests. Explain when it matters.
4. **Longer volatility.** Paste 120 days of COMEX closes and compare the volatility estimate with the 10-day one. Plot a rolling 20-day volatility.
5. **Hedge the yard.** Add a "hedged %" input to the yard simulator: that share of non-ferrous inventory is sold forward, so price moves on it are cancelled. Show how the loss probability changes.
6. **CSV export.** Add a button that builds the ticket as CSV and shows it in a text box to copy.
7. **Command-line version.** Write `cli.js` that reads a load from a JSON file and prints the ticket using `model.js` unchanged. This proves the separation works.
8. **Add a teardown.** Find a published material breakdown for another item (a window air conditioner, a washing machine) and add it to `TEARDOWNS` with a source. The existing test will tell you if the parts don't add up.
9. **Write five quiz questions** about something you learned at a real yard, with sources. The bank test will check their shape.
10. **Accessibility pass.** Navigate the whole page with only the keyboard and a screen reader; fix anything you can't reach or that isn't announced.

## 8. How to talk about this project

Be straightforward: "I built this with an AI coding assistant. I can walk you through the pricing model, the simulation, and the tests, and here's what I changed or added myself." Then show an exercise you completed. Being able to explain and extend AI-assisted work is a real skill, and being honest about it builds trust.
