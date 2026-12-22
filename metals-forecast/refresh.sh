#!/bin/bash
# Monthly/anytime refresh of the metals forecast (v4). ~5 min.
# Downloads: World Bank Pink Sheet, FRED macro + primary-metals manufacturing, Westmetall daily LME
# (current + previous year; older years cached in raw/), Yahoo futures/FX, GPR + global EPU.
set -e
D=/mnt/project-files/metals-forecast; R=$D/raw
pip install -q statsmodels lightgbm scikit-learn openpyxl xlrd scipy pandas 2>/dev/null
WK=$(mktemp -d); W4=$(mktemp -d); OUT=$(mktemp -d); CODE=$(mktemp -d)
cp $D/*.py $CODE/
curl -sfL -o $R/dl2/pink.xlsx "https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx"
for s in RBUSBIS DGS10 T10Y2Y VIXCLS INDPRO DTWEXBGS IPG331S CAPUTLG331S A31SNO; do
  curl -sfL -o $R/dl2/$s.csv.new "https://fred.stlouisfed.org/graph/fredgraph.csv?id=$s" && mv $R/dl2/$s.csv.new $R/dl2/$s.csv || { rm -f $R/dl2/$s.csv.new; echo "FRED $s unavailable, using cached copy"; }; done
Y=$(date -u +%Y); for f in Cu Al Ni Zn Pb Sn; do for y in $((Y-1)) $Y; do
  curl -sf -o $R/dl3/wm/${f}_$y.html "https://www.westmetall.com/en/markdaten.php?action=table&field=LME_${f}_cash&year=$y" || true; sleep 0.3; done; done
for s in HG=F GC=F SI=F PL=F HRC=F DX-Y.NYB BZ=F TIO=F ALI=F AUDUSD=X CLP=X ZAR=X PEN=X CAD=X NZDUSD=X; do
  curl -sf -A "Mozilla/5.0" -o "$R/dl3/yf/$s.json" "https://query1.finance.yahoo.com/v8/finance/chart/$s?period1=0&period2=1900000000&interval=1d" || true; sleep 0.5; done
curl -sfL -o $R/dl4/gpr.xls "https://www.matteoiacoviello.com/gpr_files/data_gpr_export.xls" || true
curl -sfL -o $R/dl4/gepu.xlsx "https://www.policyuncertainty.com/media/Global_Policy_Uncertainty_Data.xlsx" || true
cd $CODE
python3 -I prep.py $R/dl2 $WK
python3 -I forecast2.py $WK $OUT 2>/dev/null          # v2/v3 model suite (kept for comparison, scenarios)
python3 -I - "$OUT" <<'PY'
import sys,json,pandas as pd
O=sys.argv[1]; L=pd.read_csv(f"{O}/forecasts.csv"); E=L[L.model=="stack"]
d={"version":3,"forecasts":[{"metal":r.metal,"horizon_months":int(r.h),"high_vol_regime_prob":round(r.p_high_vol_regime,2),
   "last":r["last"],"point":r.point,"lo80":r.lo80,"hi80":r.hi80,"target_month":r.target} for _,r in E.iterrows()]}
json.dump(d,open(f"{O}/forecasts_ensemble.json","w"))
PY
python3 -I addons.py $WK $OUT >/dev/null
python3 -I prep_daily.py $R/dl3/wm $R/dl3/yf $W4 >/dev/null
python3 -I daily_eval.py $WK $W4 $OUT $OUT >/dev/null
python3 -I signals_eval.py $WK $W4 $R/dl4 $OUT >/dev/null
python3 -I forecast4.py $WK $W4 $R/dl2 $OUT $OUT/forecasts_ensemble.json $OUT/forecasts_v4.json >/dev/null
mkdir -p $D/v3 && cp $OUT/forecasts_ensemble.json $D/v3/forecasts_ensemble.json
cp $WK/*.csv $OUT/*.csv $D/
cp $OUT/forecasts_v4.json $D/forecasts_ensemble.json
echo "refreshed: $(python3 -c "import json;print(json.load(open('$D/forecasts_ensemble.json'))['as_of_data'])")"
python3 -I $D/horizons.py $D >/dev/null 2>&1 || echo "horizons step failed; keeping previous monthly forecasts"
python3 -I $D/chart_data.py $D >/dev/null
