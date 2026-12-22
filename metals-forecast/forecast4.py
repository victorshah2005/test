"""Version 4 forecast: daily-price anchor + month-to-date nowcast + primary-metals
manufacturing signal (for industrial metals), with conformal ranges. Adds steel (US HRC futures).

usage: forecast4.py <work2> <work4> <fred_dir> <out4 with daily_anchor_backtest.csv,
                    signals_backtest.csv, nowcast_backtest.csv> <v3 json> <out json>

Research basis
- Temporal aggregation: monthly averages lag the latest price; the latest daily price is the
  better no-change anchor (Working 1960; confirmed here: -17% RMSE at 1 month, 2012-2026).
- Primary-metals manufacturing indicators improve aluminum and copper forecasts
  (Bastianin, Rossini & Tonni 2025, arXiv 2512.16521) - confirmed here, significant at all horizons.
"""
import sys, json, numpy as np, pandas as pd

W2, W4, FR, O4, V3, OUTJ = sys.argv[1:7]
H = [1, 3, 6, 12]
INDUSTRIAL = ["Aluminum", "Copper", "Lead", "Nickel", "Tin", "Zinc", "Iron ore"]
px = pd.read_csv(f"{W2}/metals_monthly.csv", index_col=0); px.index = pd.PeriodIndex(px.index, freq="M")
daily = pd.read_csv(f"{O4}/daily_prices.csv", index_col=0, parse_dates=True)
fut = pd.read_csv(f"{W4}/futures_daily.csv", index_col=0, parse_dates=True)
daily["Steel (US HRC)"] = fut["HRC=F"]
D = pd.read_csv(f"{O4}/daily_anchor_backtest.csv")
S = pd.read_csv(f"{O4}/signals_backtest.csv"); S = S[S.family == "primary_metals_manufacturing"]
NC = pd.read_csv(f"{O4}/nowcast_backtest.csv")


# ---- manufacturing features (as in signals_eval) ----
def fred(s):
    f = pd.read_csv(f"{FR}/{s}.csv"); f.columns = ["d", s]
    f["origin"] = (pd.to_datetime(f.d).dt.to_period("M") + 1).astype(str); return f[["origin", s]]
M = fred("IPG331S").merge(fred("CAPUTLG331S"), on="origin").merge(fred("A31SNO"), on="origin", how="left")
M["ip331_yoy"] = np.log(M.IPG331S).diff(12); M["ip331_r3"] = np.log(M.IPG331S).diff(3)
M["cu331"] = M.CAPUTLG331S; M["cu331_chg3"] = M.CAPUTLG331S.diff(3)
M["no331_yoy"] = np.log(M.A31SNO).diff(12)
M["no331_yoy"] = M.no331_yoy.ffill()          # new orders are released a few weeks later than IP
COLS = ["ip331_yoy", "ip331_r3", "cu331", "cu331_chg3", "no331_yoy"]
X = D.merge(M[["origin"] + COLS], on="origin", how="left")
X["resid"] = X.actual - X.rw_spot
now_origin = str(pd.Timestamp(daily.index.max()).to_period("M"))   # e.g. 2026-12: Nov data known
x_now = M.set_index("origin").loc[now_origin, COLS].values.astype(float)
adj = {}
for h in H:
    tr = X[(X.h == h)].dropna(subset=COLS + ["resid"])
    A = tr[COLS].values; mu, sd = A.mean(0), A.std(0) + 1e-9
    Z = (A - mu) / sd; y = tr.resid.values
    b = np.linalg.solve(Z.T @ Z + 10 * np.sqrt(len(y)) * np.eye(len(COLS)), Z.T @ (y - y.mean()))
    adj[h] = float(((x_now - mu) / sd) @ b)
print("manufacturing adjustment (log) by h:", {h: round(v, 4) for h, v in adj.items()})

# ---- error distributions for ranges ----
def ewma_scale(r):
    r = r[-240:]; v = r[:24].var()
    for x in r[24:]:
        v = 0.94 * v + 0.06 * x * x
    return float(np.clip(np.sqrt(v) / r.std(), 0.6, 2.0))


def errors(m, h):
    if m in INDUSTRIAL:
        g = S[(S.metal == m) & (S.h == h)]; return (g.resid - g.pred).values
    g = D[(D.metal == m) & (D.h == h)]; return (g.actual - g.rw_spot).values


# steel: build its own monthly average + daily-anchor backtest
st = daily["Steel (US HRC)"].dropna()
st_m = st.groupby(st.index.to_period("M")).mean(); st_e = st.groupby(st.index.to_period("M")).last()
steel_err = {h: np.array([np.log(st_m[t + h]) - np.log(st_e[t]) for t in st_m.index[12:] if t + h in st_m.index and t + h < st_m.index[-1]]) for h in H}
st_nc = []
for per, g in st.groupby(st.index.to_period("M")):
    if per == st_m.index[-1]: continue
    n = len(g); k = max(1, int(round(n * 0.6)))
    st_nc.append(np.log((g.iloc[:k].sum() + (n - k) * g.iloc[k - 1]) / n) - np.log(g.mean()))
st_nc = np.array(st_nc)

# volatility now vs its own history: daily returns, EWMA (~1 month), annualised.
# LME metals use the 3-month price (the liquid benchmark; cash can spike in nearby squeezes).
lme3 = pd.read_csv(f"{W4}/lme_daily.csv", parse_dates=["date"]).pivot(index="date", columns="metal", values="m3")
VOLINFO = {}
for m in list(px.columns) + ["Steel (US HRC)"]:
    s_ = (lme3[m] if m in lme3.columns else daily[m]).dropna()
    r_ = np.log(s_).diff().dropna()
    v_ = np.sqrt((r_ ** 2).ewm(alpha=0.06).mean()) * np.sqrt(252) * 100
    v_ = v_.loc["2010":]
    pct = float((v_ < v_.iloc[-1]).mean() * 100)
    VOLINFO[m] = {"vol_annual_pct": round(float(v_.iloc[-1]), 1), "vol_median_since_2010_pct": round(float(v_.median()), 1),
                  "vol_percentile_since_2010": round(pct), "vol_level": "high" if pct >= 80 else ("low" if pct <= 20 else "normal")}
v3 = json.load(open(V3))
regime = {f["metal"]: f.get("high_vol_regime_prob") for f in v3["forecasts"]}
last_day = daily.index.max()
cur = last_day.to_period("M")
bdays = pd.bdate_range(cur.start_time, cur.end_time)
holiday_guess = 1 if cur.month == 12 else 0                   # Christmas/Boxing Day closures
n_total = max(len(bdays) - holiday_guess, 1)
TH = np.log(1.10)
out = []
metals = list(px.columns) + ["Steel (US HRC)"]
for m in metals:
    s = daily[m].dropna()
    mtd = s[s.index.to_period("M") == cur]
    spot = float(s.iloc[-1])
    k = len(mtd); now_avg = (mtd.sum() + max(n_total - k, 0) * spot) / n_total
    if m == "Steel (US HRC)":
        base = float(st_m[cur - 1]); r = np.log(st_m).diff().dropna().values; sc = ewma_scale(r) if len(r) > 60 else 1.0
    else:
        base = float(px[m].iloc[-1]); sc = ewma_scale(np.log(px[m]).diff().dropna().values)
    # current month nowcast
    e_nc = st_nc if m.startswith("Steel") else NC[(NC.metal == m) & (NC.frac == 0.6)].err_nowcast.values
    rows = [(0, str(cur), np.log(now_avg), e_nc)]
    for h in H:
        if h == 1:
            continue   # the next month is now the current month: covered by the nowcast
        tgt = px.index[-1] + h
        p = np.log(spot) + (adj[h] if m in INDUSTRIAL else 0.0)
        e = steel_err[h] if m.startswith("Steel") else errors(m, h)
        rows.append((h, str(tgt), p, e))
    for h, tgt, p, e in rows:
        z = e / 1.0
        z = z - np.median(z)
        z = z * (1.0 if h == 0 else sc)
        sim = p + z
        q = np.quantile(sim, [0.025, 0.1, 0.9, 0.975])
        P = np.exp(p); pc = lambda x: round((x / base - 1) * 100, 2)
        out.append({"metal": m, "horizon_months": h if h else 1, "target_month": tgt,
                    "kind": "nowcast (month in progress)" if h == 0 else "forecast",
                    "last": round(base, 2), "last_label": f"{px.index[-1] if not m.startswith('Steel') else cur - 1} monthly average",
                    "spot": round(spot, 2), "spot_date": str(s.index[-1].date()),
                    "month_to_date_days": int(k) if h == 0 else None,
                    "point": round(P, 2), "lo80": round(np.exp(q[1]), 2), "hi80": round(np.exp(q[2]), 2),
                    "lo95": round(np.exp(q[0]), 2), "hi95": round(np.exp(q[3]), 2),
                    "point_pct": pc(P), "lo80_pct": pc(np.exp(q[1])), "hi80_pct": pc(np.exp(q[2])),
                    "lo95_pct": pc(np.exp(q[0])), "hi95_pct": pc(np.exp(q[3])),
                    "p_up": round(float((sim > np.log(base)).mean()), 3),
                    "p_up10": round(float((sim > np.log(base) + TH).mean()), 3),
                    "p_down10": round(float((sim < np.log(base) - TH).mean()), 3),
                    "high_vol_regime_prob": regime.get(m), **VOLINFO[m]})
res = {"version": 4, "generated": str(pd.Timestamp.utcnow().date()), "as_of_data": f"daily prices to {last_day.date()}, monthly averages to {px.index[-1]}",
       "source": "World Bank Pink Sheet monthly averages (target); daily LME cash settlement via Westmetall; COMEX/NYMEX/SGX futures via Yahoo (gold, silver, platinum, iron ore, US HRC steel); FRED primary-metals manufacturing (IPG331S, CAPUTLG331S, A31SNO)",
       "model": "No-change from the latest daily price (corrects the monthly-average lag) + pooled ridge adjustment from US primary-metals manufacturing for industrial metals; month in progress = month-to-date average plus latest price for remaining days. Ranges: conformal errors from 2012-2026 rolling backtest, scaled to current volatility.",
       "skill_note": "Backtest 2012-2026 vs. no-change from the monthly average: about 17-20% lower error at 1 month, 4-6% at 3 months, 3-5% at 6 months, 7-9% at 12 months (manufacturing signal strongest for aluminum and copper). Month-in-progress nowcast error about 1% with 60% of the month known.",
       "field_notes": {"vol_level": "Current daily volatility (annualised, ~1-month EWMA; LME 3-month price for base metals) vs its own 2010+ history: high = top 20%, low = bottom 20%. Prefer this for display.",
                       "high_vol_regime_prob": "Probability from a 2-state Markov model on monthly averages; saturates near 0 or 1, so do not show it as a percentage chance."},
       "forecasts": out, "scenarios": v3.get("scenarios")}
json.dump(res, open(OUTJ, "w"), indent=1)
df = pd.DataFrame(out)
print(df[["metal", "horizon_months", "target_month", "last", "spot", "point", "lo80", "hi80", "point_pct", "p_down10", "p_up10"]].to_string(index=False))
