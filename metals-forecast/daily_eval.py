"""Does anchoring on the latest daily price beat the monthly average? And how good is a
mid-month nowcast of the current month's average?
usage: daily_eval.py <work2 (monthly)> <work4 (daily)> <out_v2 (backtest_raw.csv)> <out>
Truth = World Bank monthly average (target the tracker shows).
Daily anchor = last LME cash settlement (base metals), front-month futures (gold, silver,
platinum = Yahoo GC/SI/PL; iron ore = SGX TIO via Yahoo) on the last trading day of month t.
"""
import sys, numpy as np, pandas as pd
from scipy.optimize import nnls

W2, W4, O2, OUT = sys.argv[1:5]
H = [1, 3, 6, 12]
px = pd.read_csv(f"{W2}/metals_monthly.csv", index_col=0); px.index = pd.PeriodIndex(px.index, freq="M")
lme = pd.read_csv(f"{W4}/lme_daily.csv", parse_dates=["date"])
fut = pd.read_csv(f"{W4}/futures_daily.csv", parse_dates=["date"], index_col="date")
daily = lme.pivot(index="date", columns="metal", values="cash")
for m, s in [("Gold", "GC=F"), ("Silver", "SI=F"), ("Platinum", "PL=F"), ("Iron ore", "TIO=F")]:
    daily[m] = fut[s]
daily = daily.sort_index()
daily.to_csv(f"{OUT}/daily_prices.csv")
mon = daily.index.to_period("M")
eom = daily.groupby(mon).last()          # last daily price of each month (ffill within month)
eom = daily.ffill().groupby(mon).last()
bt = pd.read_csv(f"{O2}/backtest_raw.csv")
bt = bt[bt.model.isin(["stack", "rw", "ar", "bvar"])]

rec = []
for m in px.columns:
    if m not in daily.columns:
        continue
    lp = np.log(px[m])
    start = daily[m].first_valid_index().to_period("M") + 1
    for t in pd.period_range(max(start, pd.Period("2009-01", "M")), px.index[-1] - 1, freq="M"):
        if t not in eom.index or np.isnan(eom.loc[t, m]):
            continue
        spot_gap = np.log(eom.loc[t, m]) - lp.loc[t]   # how far the latest price sits from the month avg
        for h in H:
            if t + h > px.index[-1]:
                continue
            rec.append((m, str(t), h, spot_gap, lp.loc[t + h] - lp.loc[t]))
D = pd.DataFrame(rec, columns=["metal", "origin", "h", "spot_gap", "actual"])
D = D.merge(bt.pivot_table(index=["metal", "origin", "h"], columns="model", values="pred").reset_index(), on=["metal", "origin", "h"], how="inner")
D["rw_spot"] = D.spot_gap
# pooled NNLS blend of stack and spot anchor, rolling 120m, by horizon (no look-ahead)
D["blend"] = np.nan
for h in H:
    g = D[D.h == h]
    for t in sorted(g.origin.unique()):
        tp = pd.Period(t, "M")
        tr = g[(g.origin <= str(tp - h)) & (g.origin > str(tp - h - 120))]
        if len(tr) < 120:
            w = np.array([0.0, 1.0])
        else:
            w, _ = nnls(tr[["stack", "rw_spot"]].values, tr.actual.values)
        idx = (D.h == h) & (D.origin == t)
        D.loc[idx, "blend"] = D.loc[idx, ["stack", "rw_spot"]].values @ w
D.to_csv(f"{OUT}/daily_anchor_backtest.csv", index=False)
res = []
for (m, h), g in D[D.origin >= "2012-01"].groupby(["metal", "h"]):
    r = {k: np.sqrt(((g.actual - g[k]) ** 2).mean()) for k in ["rw", "stack", "rw_spot", "blend"]}
    res.append({"metal": m, "h": h, **{k: r[k] / r["rw"] for k in r}})
R = pd.DataFrame(res)
print("RMSE relative to monthly-average no-change, origins 2012-2026")
print(R.groupby("h")[["stack", "rw_spot", "blend"]].mean().round(3))
print(R.pivot_table(index="metal", columns="h", values="blend").round(3))
R.to_csv(f"{OUT}/daily_anchor_summary.csv", index=False)

# ---- mid-month nowcast: k trading days into month t+1, predict its average ----
nc = []
for m in px.columns:
    if m not in daily.columns:
        continue
    s = daily[m].dropna()
    for per, g in s.groupby(s.index.to_period("M")):
        if per not in px.index or per - 1 not in px.index or per < pd.Period("2009-01", "M"):
            continue
        n = len(g)
        for frac in [0.25, 0.5, 0.6, 0.75]:
            k = max(1, int(round(n * frac)))
            known = g.iloc[:k]
            now = (known.sum() + (n - k) * known.iloc[-1]) / n
            nc.append((m, str(per), frac, np.log(now) - np.log(px.loc[per, m]), np.log(px.loc[per - 1, m]) - np.log(px.loc[per, m])))
N = pd.DataFrame(nc, columns=["metal", "month", "frac", "err_nowcast", "err_prev_avg"])
N.to_csv(f"{OUT}/nowcast_backtest.csv", index=False)
print("Nowcast of current-month average: mean abs % error by share of month elapsed")
print((N.groupby("frac")[["err_nowcast", "err_prev_avg"]].apply(lambda x: x.abs().mean()) * 100).round(2))
print((N[N.frac == 0.6].groupby("metal").err_nowcast.apply(lambda x: x.abs().mean()) * 100).round(2))
