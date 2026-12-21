# Metals shipping tracker

A terminal-style page on where metals move by sea: chokepoint risk (Hormuz, Red Sea, Black Sea, Panama, Malacca, the Cape), key ports for copper, aluminium, nickel, zinc, cobalt, iron ore and steel (including Texas), a snapshot of AIS ship positions, LME and COMEX stocks, freight and price indices, headlines, and a simple disruption score. Five tabs: Overview, Map and ships, Markets, Forecast, Watch and sources.

Built with AI assistance (Claude) in the "Shipping Tracker" Claude project. It is a **snapshot of public reports** from 18 to 21 December 2026, not a live feed. Ship positions come from the Open Waters AIS network (credit shown on the page) and are a supplement to onboard AIS, not for navigation. Not investment advice.

## Layout

```
shipping-tracker/
  index.html       built single-file page (published; do not edit by hand)
  src/page.html    page markup, styles and UI script
  src/shim.js      small stand-in for the Claude dashboard runtime (dash.data, dash.draw, watchlist in localStorage)
  src/data/*.json  the datasets: chokepoints, areas, ports, vessels, markets, stocks, flows, news
  src/d3.min.js    d3 v7, inlined so the page works offline
  build.sh         inlines everything into index.html
```

## Commands

```sh
./build.sh          # rebuild index.html after editing src/
./build.sh --check  # fail if index.html is stale (CI runs this)
```

To refresh the numbers, edit the JSON files in `src/data/` and rebuild. The watchlist is saved in your own browser only.

## Not included yet

The LME daily price cards and the Forecast tab's price ranges and what-if table (datasets `lme`, `fcst`, `scen`) show a dash here, because their data files are large and are produced by a separate forecasting job (the `metals-forecast` code in the Claude project). Drop `lme.json`, `fcst.json` and `scen.json` into `src/data/` and rebuild to switch them on.
