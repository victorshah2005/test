# Scrap desk

A toolkit for someone entering the scrap metal business: an estimated weigh ticket for a load, a grade identifier, a strip-or-sell wire calculator, a small-yard profit simulator with price risk, market notes, trade code names and the rules you meet on day one.

Built with AI assistance (Claude). See [LEARNING.md](LEARNING.md) for a walkthrough of how it works, likely interview questions and exercises.

- Open `index.html` in a browser; it's a single self-contained file.
- Edit `src/page.html` (UI) or `src/model.js` (maths), then run `./build.sh`.
- Tests: `node --test src/model.test.js` and `./build.sh --check` (both run in CI)

Prices are estimates calibrated to public data on 11 December 2026, not quotes. Sources are listed at the bottom of the page.
