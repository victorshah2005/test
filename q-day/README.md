# Q-Day countdown

An interactive explainer on when quantum computers could break today's public-key encryption, built in December 2026 with that month's published figures.

- **The gap**: qubits needed to break RSA-2048 (1 billion in 2012 → 22,593 in 2026) against the largest gate-based processors, with a deliberately wide band of naive line crossings instead of a single date.
- **The quality gap**: physical qubits, logical qubits and logical error rate compared like with like, plus a surface-code sizing calculator.
- **Factor it yourself**: the exact outcome distribution of Shor's algorithm for N up to 943 (30 qubits), given the period, with measurement and continued-fraction post-processing.
- **Are you late?**: Mosca's inequality against the Global Risk Institute expert survey.
- What breaks and what bends, a learning-with-errors puzzle, exposed bitcoin, a to-do list, deadlines, and the maths (number field sieve vs Shor, Grover optimality).

## Layout

```
q-day/
  index.html          built single-file page (published; do not edit by hand)
  src/page.html       page markup, styles and UI script, with a /*QMATH*/ marker
  src/qmath.js        all the maths, pure functions, no DOM
  scripts/build.mjs   inlines src/qmath.js into src/page.html → index.html
  test/qmath.test.cjs unit tests (node:test, no dependencies)
  LEARNING.md         study guide to how it works
```

## Commands

Needs Node 20 or later and nothing else.

```sh
node scripts/build.mjs          # rebuild index.html after editing src/
node scripts/build.mjs --check  # fail if index.html is stale (CI runs this)
node --test test/*.test.cjs     # unit tests
```

Open `index.html` directly in a browser; it has no external dependencies apart from Google Fonts.

## Sources

Listed at the bottom of the page. Every quantum resource estimate is a design on paper; none has been run.
