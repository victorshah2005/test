# AI energy receipt

A calculator that turns a day of AI use (chat, image generation, coding agents) into a receipt of electricity, CO2 and water, with tips to shrink it, grid comparisons, provider disclosures, a 2030 scenario explorer and a guided "Play the story" mode.

Open `index.html` in any browser. It is one self-contained file; the only external request is Google Fonts.

Preset links: append `#casual`, `#office`, `#creator` or `#developer` to the URL.

Main data sources: TokWatt per-task ranges (arXiv 2610.39846), Google's 0.24 Wh / 0.26 mL per prompt, OpenAI's 9 Dec 2026 study (median 0.33 Wh), Ember 2025 grid intensities, IEA data-centre outlook (485 TWh in 2025, ~950 TWh in 2030).

## Tests

```sh
node --test 'ai-energy-receipt/tests/*.test.mjs'
```

No dependencies. The tests read the data tables and maths functions straight out of `index.html` and check the preset totals, the precision proof (tight bounds and the mediant inequality), the Monte Carlo ranges and noise, and the page's ids and metadata. CI runs them on every pull request that touches this folder.

## Learning guide

[LEARNING.md](LEARNING.md) walks through the whole page: data tables, state and undo, the receipt arithmetic, the uncertainty proof and simulation, the 2030 chart, and the tests, with interview questions and exercises.
