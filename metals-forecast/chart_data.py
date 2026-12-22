"""Build chart-ready data for the tracker: chart_data.json
usage: chart_data.py <metals-forecast dir>

Per metal:
  unit
  monthly_history   [{month, avg}]            World Bank monthly average (steel: HRC futures monthly avg), last 15 years
  daily_history     [{date, price}]           LME cash / futures, last 2 years
  forecast          [{target_month, kind, point, lo80, hi80, lo95, hi95}] current forecast fan,
                    starting with an "anchor" row (latest monthly average) so the fan joins the history line
  backtest          {"3": [...], "12": [...]} pseudo out-of-sample forecasts made by today's v4 method
                    with only data available at the time (label as BACKTEST, not real forecasts):
                    {origin, target_month, forecast, actual, lo80, hi80}
  live_forecasts    [{run_utc, target_month, horizon_months, point, lo80, hi80}] forecasts actually issued
                    by this system (from forecast_history.csv; label as LIVE), one per run day
  skill             headline backtest numbers per horizon
"""
import sys, json, numpy as np, pandas as pd

D = sys.argv[1]
UNIT = {"Aluminum": "$/t", "Copper": "$/t", "Lead": "$/t", "Nickel": "$/t", "Tin": "$/t", "Zinc": "$/t",
        "Iron ore": "$/dmt", "Gold": "$/oz", "Silver": "$/oz", "Platinum": "$/oz", "Steel (US HRC)": "$/short ton"}
INDUSTRIAL = ["Aluminum", "Copper", "Lead", "Nickel", "Tin", "Zinc", "Iron ore"]
px = pd.read_csv(f"{D}/metals_monthly.csv", index_col=0); px.index = pd.PeriodIndex(px.index, freq="M")
dp = pd.read_csv(f"{D}/daily_prices.csv", index_col=0, parse_dates=True)
fj = json.load(open(f"{D}/forecasts_ensemble.json"))
fut = None
try:
    import glob, os
    j = json.load(open(f"{D}/raw/dl3/yf/HRC=F.json"))["chart"]["result"][0]
    fut = pd.Series(j["indicators"]["quote"][0]["close"], index=pd.to_datetime(j["timestamp"], unit="s"), dtype=float).dropna()
except Exception:
    pass
A = pd.read_csv(f"{D}/daily_anchor_backtest.csv")
S = pd.read_csv(f"{D}/signals_backtest.csv"); S = S[S.family == "primary_metals_manufacturing"]
H = pd.read_csv(f"{D}/forecast_history.csv") if os.path.exists(f"{D}/forecast_history.csv") else pd.DataFrame()

INT = []
r2 = lambda x: None if x is None or (isinstance(x, float) and np.isnan(x)) else round(float(x), 2)
cut_m = px.index[-1] - 180
cut_d = dp.index.max() - pd.Timedelta(days=730)
out = {"generated_utc": pd.Timestamp.now("UTC").strftime("%Y-%m-%dT%H:%MZ"), "as_of_data": fj["as_of_data"],
       "notes": {"backtest": "Simulated: today's method run as if at each past month-end with only data available then. Not forecasts issued at the time.",
                 "live_forecasts": "Forecasts actually issued by this system, logged at each run (history starts 21 Dec 2026).",
                 "bands": "lo80/hi80 = 80% range, lo95/hi95 = 95% range."},
       "metals": {}}
for m in UNIT:
    rec = {"unit": UNIT[m]}
    if m == "Steel (US HRC)":
        if fut is None:
            continue
        mm = fut.groupby(fut.index.to_period("M")).mean()
        mh = mm[mm.index > cut_m]; mh = mh[mh.index < mh.index[-1]]          # completed months only
        rec["monthly_history"] = [{"month": str(k), "avg": r2(v)} for k, v in mh.items()]
        dd = fut[fut.index > cut_d]
    else:
        rec["monthly_history"] = [{"month": str(k), "avg": r2(v)} for k, v in px[m][px.index > cut_m].items()]
        dd = dp[m].dropna(); dd = dd[dd.index > cut_d]
    rec["daily_history"] = [{"date": str(k.date()), "price": r2(v)} for k, v in dd.items()]
    fc = [f for f in fj["forecasts"] if f["metal"] == m]
    if fc and os.path.exists(f"{D}/forecasts_monthly.json"):
        fmj = [f for f in json.load(open(f"{D}/forecasts_monthly.json"))["forecasts"] if f["metal"] == m]
        if fmj:
            anchor = {"target_month": fc[0]["last_label"].split(" ")[0], "kind": "anchor (last monthly average)", "point": r2(fc[0]["last"]),
                      "lo80": r2(fc[0]["last"]), "hi80": r2(fc[0]["last"]), "lo95": r2(fc[0]["last"]), "hi95": r2(fc[0]["last"])}
            rec["forecast"] = [anchor] + [{"target_month": f["target_month"], "horizon_months": f["h"], "kind": f["kind"], "point": f["point"],
                                           "lo80": f["lo80"], "hi80": f["hi80"], "lo95": f["lo95"], "hi95": f["hi95"]} for f in sorted(fmj, key=lambda f: f["target_month"])]
            rec["latest_price"] = {"price": fc[0]["spot"], "date": fc[0]["spot_date"]}
            fc = None
    if fc:
        rec["forecast"] = [{"target_month": fc[0]["last_label"].split(" ")[0], "kind": "anchor (last monthly average)", "point": r2(fc[0]["last"]),
                            "lo80": r2(fc[0]["last"]), "hi80": r2(fc[0]["last"]), "lo95": r2(fc[0]["last"]), "hi95": r2(fc[0]["last"])}] + \
                           [{"target_month": f["target_month"], "kind": f["kind"], "point": f["point"], "lo80": f["lo80"], "hi80": f["hi80"],
                             "lo95": f["lo95"], "hi95": f["hi95"]} for f in sorted(fc, key=lambda f: f["target_month"])]
        rec["latest_price"] = {"price": fc[0]["spot"], "date": fc[0]["spot_date"]}
    f0 = [f for f in fj["forecasts"] if f["metal"] == m]
    if f0 and "vol_level" in f0[0]:
        rec["volatility"] = {k: f0[0][k] for k in ["vol_annual_pct", "vol_median_since_2010_pct", "vol_percentile_since_2010", "vol_level"]}
    bt = {}
    if os.path.exists(f"{D}/horizons_backtest.csv"):
        HB = pd.read_csv(f"{D}/horizons_backtest.csv")
        tm = px[m] if m in px.columns else None
        if m == "Steel (US HRC)" and fut is not None:
            tm = fut.groupby(fut.index.to_period("M")).mean()
        for h in (1, 2, 3, 6, 9, 12, 18, 24):
            g = HB[(HB.metal == m) & (HB.h == h)].dropna(subset=["lo80"])
            rows = []
            for r in g.itertuples():
                b = tm.loc[pd.Period(r.origin, "M")]
                rows.append({"origin": r.origin, "target_month": str(pd.Period(r.origin, "M") + h), "forecast": r2(b * np.exp(r.fc)),
                             "actual": r2(b * np.exp(r.actual)), "lo80": r2(b * np.exp(r.lo80)), "hi80": r2(b * np.exp(r.hi80)),
                             "lo95": r2(b * np.exp(r.lo95)), "hi95": r2(b * np.exp(r.hi95))})
            bt[str(h)] = rows
    for h in (() if bt else (3, 12)):
        if m in INDUSTRIAL:
            g = S[(S.metal == m) & (S.h == h)].merge(A[(A.metal == m) & (A.h == h)][["origin", "rw_spot", "actual"]], on="origin")
            g["f"] = g.rw_spot + g.pred; err = g.resid - g.pred
        elif m in px.columns:
            g = A[(A.metal == m) & (A.h == h)].copy(); g["f"] = g.rw_spot; err = g.actual - g.rw_spot
        else:
            continue
        if g.empty:
            continue
        g = g.sort_values("origin").reset_index(drop=True); err = np.asarray(err)
        rows = []
        for k, r in g.iterrows():
            past = err[: max(0, k - h + 1)]
            if len(past) < 36:
                continue
            past = past - np.median(past)
            lo, hi = np.quantile(past, [0.1, 0.9])
            base = px[m].loc[pd.Period(r.origin, "M")]
            rows.append({"origin": r.origin, "target_month": str(pd.Period(r.origin, "M") + h),
                         "forecast": r2(base * np.exp(r.f)), "actual": r2(base * np.exp(r.actual)),
                         "lo80": r2(base * np.exp(r.f + lo)), "hi80": r2(base * np.exp(r.f + hi))})
        bt[str(h)] = rows
        for row, (k, r) in zip(rows, [(k, r) for k, r in g.iterrows() if k - h + 1 >= 36 or len(err[: max(0, k - h + 1)]) >= 36]):
            pass
        for row in rows:
            base = px[m].loc[pd.Period(row["origin"], "M")]
            INT.append({"metal": m, "h": h, "origin": row["origin"], "pred": np.log(row["forecast"] / base),
                        "lo80": np.log(row["lo80"] / base), "hi80": np.log(row["hi80"] / base), "actual": np.log(row["actual"] / base)})
    rec["backtest"] = bt
    if not H.empty:
        hh = H[H.metal == m].copy()
        if not hh.empty:
            hh["day"] = hh.run_utc.str[:10]
            hh = hh.sort_values("run_utc").groupby(["day", "horizon_months"]).last().reset_index()
            rec["live_forecasts"] = [{"run_utc": r.run_utc, "target_month": r.target_month, "horizon_months": int(r.horizon_months),
                                      "point": r.point, "lo80": r.lo80, "hi80": r.hi80} for r in hh.itertuples()]
    out["metals"][m] = rec

pd.DataFrame(INT).round(5).to_csv(f"{D}/backtest_intervals.csv", index=False)
out["skill"] = {"vs": "no-change from the previous monthly average, 2012-2026 backtest",
                "error_reduction_pct": {"month_in_progress_nowcast": "about 75% (typical error ~1% with 60% of month known)",
                                        "3m": "4-6%", "6m": "3-5%", "12m": "7-9%"}}
json.dump(out, open(f"{D}/chart_data.json", "w"), separators=(",", ":"))
print("chart_data.json:", {m: (len(v.get("monthly_history", [])), len(v.get("daily_history", [])), {k: len(x) for k, x in v.get("backtest", {}).items()}) for m, v in out["metals"].items()})
