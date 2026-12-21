# Metals shipping tracker

A terminal-style page on where metals move by sea: chokepoint risk (Hormuz, Red Sea, Black Sea, Panama, Malacca, the Cape), key ports for copper, aluminium, nickel, zinc, cobalt, iron ore and steel (including Texas), a snapshot of AIS ship positions, LME and COMEX stocks, freight and price indices, headlines, and a simple disruption score. Five tabs: Overview, Map and ships, Markets, Forecast, Watch and sources.

Built with AI assistance (Claude) in the "Shipping Tracker" Claude project. It is a **snapshot of public reports** from 18 to 21 December 2026, not a live feed. Ship positions come from the Open Waters AIS network (credit shown on the page) and are a supplement to onboard AIS, not for navigation. Not investment advice.

## Layout

```
shipping-tracker/
  index.html       built single-file page (published; do not edit by hand)
  src/page.html    page markup, styles and UI script
  src/shim.js      small stand-in for the Claude dashboard runtime (dash.data, dash.draw, watchlist in localStorage)
  src/data/*.json  the datasets: chokepoints, areas, ports, vessels, markets, stocks, flows, news (edited by hand), fcst, scen, lme (generated)
  scripts/forecast_to_tracker.py  builds fcst, scen and lme from ../metals-forecast/
  src/d3.min.js    d3 v7, inlined so the page works offline
  build.sh         inlines everything into index.html
```

## Commands

```sh
./build.sh          # rebuild index.html after editing src/
./build.sh --check  # fail if index.html is stale (CI runs this)
```

To refresh the numbers, edit the JSON files in `src/data/` and rebuild. The watchlist is saved in your own browser only.

## Forecast and LME data

`src/data/fcst.json`, `scen.json` and `lme.json` are generated from `../metals-forecast/` by `scripts/forecast_to_tracker.py` (forecast ranges, the dollar and Brent what-if table, and the last 130 trading days of LME cash, 3-month and stock). After a forecast refresh run `python3 -I scripts/forecast_to_tracker.py && ./build.sh`. See [metals-forecast](../metals-forecast/).
