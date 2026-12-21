# Metals price forecasts

Statistical forecasts of monthly average prices for aluminium, copper, lead, tin, nickel, zinc, iron ore, gold, silver, platinum and US hot-rolled steel, 1 to 12 months ahead, with 80% and 95% ranges, probabilities of rises and falls, and a dollar/Brent what-if table. It feeds the Forecast tab of the [shipping tracker](../shipping-tracker/). Built with AI assistance (Claude); not investment advice.

**Method (v4).** No-change from the latest daily price (which corrects the lag in monthly averages), plus a pooled ridge adjustment from US primary-metals manufacturing for industrial metals. The month in progress is the month-to-date average plus the latest price for the remaining days. Ranges are conformal errors from a 2012-2026 rolling backtest, scaled to current volatility. Against a no-change forecast from the monthly average, error was about 17-20% lower at 1 month, 4-6% at 3, 3-5% at 6 and 7-9% at 12 months. Ideas that did not help (GPR, LME stocks and spreads, commodity currencies, miners' equities and others) were dropped.

## Files

- `forecasts_ensemble.json`: the current forecasts and scenarios (data to 18 Dec 2026).
- `forecasts.csv`, `scenarios.csv`, `probabilities.csv`, `stack_weights.csv`, `gbm_importance.csv`: supporting tables from the v2/v3 model suite.
- `interval_coverage.csv`, `dm_tests.csv`, `daily_anchor_summary.csv`, `signals_summary.csv`: backtest results.
- `prep.py`, `forecast2.py`, `addons.py`, `prep_daily.py`, `daily_eval.py`, `signals_eval.py`, `forecast4.py`: the pipeline. `refresh.sh` runs it all.

`raw/` holds the downloaded inputs (Westmetall pages, Yahoo JSON, FRED CSVs, Pink Sheet) so older history is cached; `v1/` and `v3/` are earlier model versions. The large `*_backtest*.csv` files are backtest outputs.

## Refresh

```sh
bash metals-forecast/refresh.sh                      # about 5 minutes; needs Python with pandas, statsmodels, lightgbm, scikit-learn, scipy, openpyxl, xlrd
python3 -I shipping-tracker/scripts/forecast_to_tracker.py && sh shipping-tracker/build.sh
```

It downloads from the World Bank (Pink Sheet), FRED, Westmetall (LME daily), Yahoo Finance (futures and FX), Matteo Iacoviello (GPR) and policyuncertainty.com. Only the current and previous year of Westmetall are re-downloaded; older years come from `raw/`. The Pink Sheet URL contains a yearly id; update it in `refresh.sh` if the download fails. If FRED refuses a request, the cached copy is kept.
