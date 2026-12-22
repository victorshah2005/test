#!/bin/bash
# Fast forecast update (~1 min) for the tracker's 6-hourly run: re-downloads only daily prices
# (Westmetall LME current year, Yahoo futures) and re-applies the v4 model fitted by refresh.sh.
# Writes forecasts_ensemble.json and appends one row per metal/horizon to forecast_history.csv.
set -e
D=/mnt/project-files/metals-forecast; R=$D/raw
python3 -c "import pandas, scipy, openpyxl" 2>/dev/null || pip install -q pandas scipy openpyxl 2>/dev/null
W4=$(mktemp -d); O4=$(mktemp -d); CODE=$(mktemp -d)
cp $D/prep_daily.py $D/forecast4.py $CODE/
Y=$(date -u +%Y)
for f in Cu Al Ni Zn Pb Sn; do
  curl -sf -o $R/dl3/wm/${f}_$Y.html.new "https://www.westmetall.com/en/markdaten.php?action=table&field=LME_${f}_cash&year=$Y" \
    && mv $R/dl3/wm/${f}_$Y.html.new $R/dl3/wm/${f}_$Y.html || rm -f $R/dl3/wm/${f}_$Y.html.new; sleep 0.3; done
for s in GC=F SI=F PL=F TIO=F HRC=F; do
  curl -sf -A "Mozilla/5.0" -o "$R/dl3/yf/$s.json.new" "https://query1.finance.yahoo.com/v8/finance/chart/$s?period1=0&period2=1900000000&interval=1d" \
    && mv "$R/dl3/yf/$s.json.new" "$R/dl3/yf/$s.json" || rm -f "$R/dl3/yf/$s.json.new"; sleep 0.5; done
cd $CODE
python3 -I prep_daily.py $R/dl3/wm $R/dl3/yf $W4 >/dev/null
cp $D/daily_anchor_backtest.csv $D/signals_backtest.csv $D/nowcast_backtest.csv $O4/
python3 -I - "$W4" "$O4" <<'PY'
import sys, pandas as pd
W4, O4 = sys.argv[1:3]
lme = pd.read_csv(f"{W4}/lme_daily.csv", parse_dates=["date"]); fut = pd.read_csv(f"{W4}/futures_daily.csv", parse_dates=["date"], index_col="date")
d = lme.pivot(index="date", columns="metal", values="cash")
for m, s in [("Gold", "GC=F"), ("Silver", "SI=F"), ("Platinum", "PL=F"), ("Iron ore", "TIO=F")]:
    d[m] = fut[s]
d.sort_index().to_csv(f"{O4}/daily_prices.csv")
PY
python3 -I forecast4.py $D $W4 $R/dl2 $O4 $D/v3/forecasts_ensemble.json $O4/forecasts_v4.json >/dev/null 2>&1
cp $O4/forecasts_v4.json $D/forecasts_ensemble.json; cp $O4/daily_prices.csv $D/daily_prices.csv
python3 -I - "$D" <<'PY'
import sys, json, os, pandas as pd
D = sys.argv[1]; j = json.load(open(f"{D}/forecasts_ensemble.json"))
run = pd.Timestamp.now("UTC").strftime("%Y-%m-%dT%H:%MZ")
rows = [{"run_utc": run, "metal": f["metal"], "horizon_months": f["horizon_months"], "kind": f["kind"],
         "target_month": f["target_month"], "spot": f["spot"], "spot_date": f["spot_date"], "point": f["point"],
         "lo80": f["lo80"], "hi80": f["hi80"], "lo95": f["lo95"], "hi95": f["hi95"]} for f in j["forecasts"]]
p = f"{D}/forecast_history.csv"
pd.DataFrame(rows).to_csv(p, mode="a", header=not os.path.exists(p), index=False)
print("updated", j["as_of_data"], "| history rows:", sum(1 for _ in open(p)) - 1)
PY
python3 -I $D/horizons.py $D >/dev/null 2>&1 || echo "horizons step failed; keeping previous monthly forecasts"
python3 -I $D/chart_data.py $D >/dev/null
