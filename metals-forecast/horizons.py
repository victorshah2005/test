"""v5: every monthly horizon 1-24, with a calibration audit and fixes.
usage: horizons.py <metals-forecast dir>

Method (same as v4, generalised to any h):
  forecast(h) = latest daily price (anchor)  [+ ridge adjustment from US primary-metals
                manufacturing for industrial metals, only where it beats the anchor in backtest]
Backtest: origins 2010-2026, each month-end, only data available then.
Ranges: split-conformal on past errors, scaled by current vs typical volatility.
Calibration audit: rolling out-of-sample coverage of the 80%/95% ranges per metal and h;
if a metal's coverage is off, a per-metal, per-h width multiplier is learned from its own past
(out-of-sample, expanding) and applied.
Outputs: horizons_backtest.csv, horizons_skill.csv, calibration.csv, forecasts_monthly.json
"""
import sys, json, numpy as np, pandas as pd

D = sys.argv[1]
HS = list(range(1, 25))
IND = ["Aluminum", "Copper", "Lead", "Nickel", "Tin", "Zinc", "Iron ore"]
px = pd.read_csv(f"{D}/metals_monthly.csv", index_col=0); px.index = pd.PeriodIndex(px.index, freq="M")
dp = pd.read_csv(f"{D}/daily_prices.csv", index_col=0, parse_dates=True)
j = json.load(open(f"{D}/raw/dl3/yf/HRC=F.json"))["chart"]["result"][0]
hrc = pd.Series(j["indicators"]["quote"][0]["close"], index=pd.to_datetime(j["timestamp"], unit="s").normalize(), dtype=float).dropna()
hrc = hrc.groupby(level=0).last()
dp["Steel (US HRC)"] = hrc
mon = dp.ffill().groupby(dp.index.to_period("M"))
eom = mon.last()
mavg = dp.groupby(dp.index.to_period("M")).mean()
target = px.copy()
target["Steel (US HRC)"] = mavg["Steel (US HRC)"]
target = target.loc[:px.index[-1]]
METALS = list(target.columns)


def fred(s, lag=1):
    # lag = months after the reference month by whose end the figure is published:
    # industrial production / capacity use ~mid next month (1); full M3 new orders ~5 weeks later (2)
    f = pd.read_csv(f"{D}/raw/dl2/{s}.csv"); f.columns = ["d", s]
    f["origin"] = pd.to_datetime(f.d).dt.to_period("M") + lag; return f.set_index("origin")[s]
M = pd.concat([fred("IPG331S"), fred("CAPUTLG331S"), fred("A31SNO", 2)], axis=1)
F = pd.DataFrame(index=M.index)
F["ip331_yoy"] = np.log(M.IPG331S).diff(12); F["ip331_r3"] = np.log(M.IPG331S).diff(3)
F["cu331"] = M.CAPUTLG331S; F["cu331_chg3"] = M.CAPUTLG331S.diff(3)
F["no331_yoy"] = np.log(M.A31SNO).diff(12).ffill()
COLS = list(F.columns)

# ---------- base backtest table: anchor error for every metal/origin/h ----------
rec = []
for m in METALS:
    lt = np.log(target[m]); le = np.log(eom[m])
    for t in pd.period_range("2009-01", target.index[-1] - 1, freq="M"):
        if t not in le.index or np.isnan(le.get(t, np.nan)) or np.isnan(lt.get(t, np.nan)):
            continue
        gap = le[t] - lt[t]
        for h in HS:
            if t + h > target.index[-1] or np.isnan(lt.get(t + h, np.nan)):
                continue
            rec.append((m, t, h, gap, lt[t + h] - lt[t]))
B = pd.DataFrame(rec, columns=["metal", "origin", "h", "anchor", "actual"])
B["resid"] = B.actual - B.anchor
B = B.join(F, on="origin")

# ---------- manufacturing ridge adjustment, expanding window, pooled over industrial metals ----------
def ridge(tr, x, lam=10.0):
    A = tr[COLS].values; mu, sd = A.mean(0), A.std(0) + 1e-9
    Z = (A - mu) / sd; y = tr.resid.values
    b = np.linalg.solve(Z.T @ Z + lam * np.sqrt(len(y)) * np.eye(len(COLS)), Z.T @ (y - y.mean()))
    return ((x - mu) / sd) @ b
B["adj"] = 0.0
for h in HS:
    g = B[(B.h == h) & B.metal.isin(IND)].dropna(subset=COLS)
    for t in sorted(g.origin.unique()):
        if t < pd.Period("2013-01", "M"):
            continue
        tr = g[g.origin <= t - h]
        if len(tr) < 60:
            continue
        idx = g.index[g.origin == t]
        B.loc[idx, "adj"] = ridge(tr, g.loc[idx, COLS].values)
# Lead mean-reverts relative to its latest price: use a partial anchor weight w (0..1.5) fitted by
# least squares on outcomes already known at each origin (expanding window). Tested 2022-26: 5-10% lower error.
PARTIAL = ["Lead"]
B["w"] = 1.0
WNOW = {}
for m in PARTIAL:
    for h in HS:
        g = B[(B.metal == m) & (B.h == h)]
        for t in g.origin.unique():
            tr = g[g.origin <= t - h]
            if len(tr) < 36:
                continue
            y = tr.actual - tr.adj; x = tr.anchor
            B.loc[g.index[g.origin == t], "w"] = float(np.clip((x * y).sum() / (x * x).sum(), 0, 1.5))
        y = g.actual - g.adj; x = g.anchor
        WNOW[(m, h)] = float(np.clip((x * y).sum() / (x * x).sum(), 0, 1.5))
B["anchor"] = B.anchor * B.w
B["fc_anchor"] = B.anchor; B["fc_mfg"] = B.anchor + B.adj
B = B[B.origin >= pd.Period("2013-01", "M")].copy()

# per-h decision: use mfg adjustment only where it beat the anchor on data before the last 3 years
# (honest selection: decided on 2013-2023, then the 2024-2026 results are reported as a check)
sk = []
for h in HS:
    g = B[(B.h == h) & B.metal.isin(IND)]
    early = g[g.origin < pd.Period("2024-01", "M")]; late = g[g.origin >= pd.Period("2024-01", "M")]
    rel = lambda d, c: np.sqrt(((d.actual - d[c]) ** 2).mean() / ((d.actual - d.fc_anchor) ** 2).mean())
    sk.append({"h": h, "mfg_rel_2013_23": rel(early, "fc_mfg"), "mfg_rel_2024_26": rel(late, "fc_mfg") if len(late) > 20 else np.nan})
SK = pd.DataFrame(sk); SK["use_mfg"] = SK.mfg_rel_2013_23 < 0.995
USE = dict(zip(SK.h, SK.use_mfg))
B["fc"] = np.where(B.metal.isin(IND) & B.h.map(USE), B.fc_mfg, B.fc_anchor)
B["err"] = B.actual - B.fc


# skill vs. naive monthly-average no-change, by h
def rmse(x): return np.sqrt((x ** 2).mean())
S = B.groupby(["h"]).apply(lambda g: pd.Series({"rel_rmse_vs_monthly_nochange": rmse(g.err) / rmse(g.actual),
                                                "anchor_only": rmse(g.actual - g.fc_anchor) / rmse(g.actual),
                                                "mae_pct": (np.abs(np.exp(g.err) - 1)).mean() * 100,
                                                "dir_hit": (np.sign(g.fc) == np.sign(g.actual))[g.fc != 0].mean()})).reset_index()
S = S.merge(SK, on="h")
S.to_csv(f"{D}/horizons_skill.csv", index=False)
PM = B.groupby(["metal", "h"]).apply(lambda g: rmse(g.err) / rmse(g.actual)).unstack()
PM.to_csv(f"{D}/horizons_skill_by_metal.csv")


# ---------- volatility scale & conformal ranges with calibration audit ----------
def ewma_scale(r):
    r = r[-240:]
    if len(r) < 48:
        return 1.0
    v = r[:24].var()
    for x in r[24:]:
        v = 0.94 * v + 0.06 * x * x
    return float(np.clip(np.sqrt(v) / r.std(), 0.6, 2.0))
lr = np.log(target).diff()
from scipy import stats as _st
T5 = lambda p: _st.t.ppf(p, 5) / np.sqrt(5 / 3)          # unit-variance Student-t(5)
def ewvol(r):
    r = r[-240:]
    if len(r) < 24: return np.nan
    v = r[:24].var()
    for x in r[24:]:
        v = 0.94 * v + 0.06 * x * x
    return float(np.sqrt(v))
VOLD = {(m, t): ewvol(lr[m].loc[:t].dropna().values) for m in METALS for t in B.origin.unique()}
B["vol"] = [VOLD[(m, t)] for m, t in zip(B.metal, B.origin)]
SC = {(m, t): ewma_scale(lr[m].loc[:t].dropna().values) for m in METALS for t in B.origin.unique()}
B["sc"] = [SC[(m, t)] for m, t in zip(B.metal, B.origin)]
B["z"] = B.err / B.sc
cal = []
B["lo80"] = B["hi80"] = B["lo95"] = B["hi95"] = np.nan
B["lo80_raw"] = B["hi80_raw"] = B["lo95_raw"] = B["hi95_raw"] = np.nan
for (m, h), g in B.groupby(["metal", "h"]):
    g = g.sort_values("origin"); z = g.z.values; o = g.origin.values
    hit80r, hit95r, hit80, hit95 = [], [], [], []
    hitk = []          # origin index of each recorded hit (for realised-only feedback)
    mult80, mult95 = 1.0, 1.0
    for k in range(len(g)):
        past_mask = o <= o[k] - h
        past = z[past_mask]
        if len(past) < 36:
            continue
        c = np.median(past); p = past - c
        q = np.quantile(p, [0.025, 0.1, 0.9, 0.975])
        # learned width multiplier from this metal/h's own realised coverage so far (out-of-sample)
        known = [i for i, kk in enumerate(hitk) if o[kk] <= o[k] - h]      # outcomes already observed at origin k
        if len(known) >= 24:
            kn = known[-120:]
            cov80 = np.mean([hit80r[i] for i in kn]); cov95 = np.mean([hit95r[i] for i in kn])
            mult80 = float(np.clip(1 + 1.5 * (0.80 - cov80), 0.8, 1.6))
            mult95 = float(np.clip(1 + 3.0 * (0.95 - cov95), 0.8, 1.8))
        e = g.err.values[k]; s = g.sc.values[k]; f = g.fc.values[k]; vk = g.vol.values[k]
        rw80 = T5(0.9) * vk * np.sqrt(h); rw95 = T5(0.975) * vk * np.sqrt(h)
        q = np.array([min(q[0] * s, -rw95), min(q[1] * s, -rw80), max(q[2] * s, rw80), max(q[3] * s, rw95)]) / s
        raw80 = (q[1] * s <= e <= q[2] * s); raw95 = (q[0] * s <= e <= q[3] * s)
        adj80 = (q[1] * s * mult80 <= e <= q[2] * s * mult80); adj95 = (q[0] * s * mult95 <= e <= q[3] * s * mult95)
        # realised raw coverage is only known h months later: append with delay emulated by order
        hit80r.append(raw80); hit95r.append(raw95); hit80.append(adj80); hit95.append(adj95); hitk.append(k)
        ix = g.index[k]
        B.loc[ix, ["lo80", "hi80", "lo95", "hi95"]] = [f + q[1] * s * mult80, f + q[2] * s * mult80, f + q[0] * s * mult95, f + q[3] * s * mult95]
    if hit80:
        cal.append({"metal": m, "h": h, "n": len(hit80), "cov80_raw": np.mean(hit80r), "cov95_raw": np.mean(hit95r),
                    "cov80_adj": np.mean(hit80), "cov95_adj": np.mean(hit95), "mult80_now": mult80, "mult95_now": mult95})
CAL = pd.DataFrame(cal); CAL.to_csv(f"{D}/calibration.csv", index=False)
out = B[["metal", "origin", "h", "fc", "actual", "lo80", "hi80", "lo95", "hi95", "anchor", "adj", "sc", "vol"]].copy()
out["origin"] = out.origin.astype(str); out.round(5).to_csv(f"{D}/horizons_backtest.csv", index=False)

# ---------- live forecasts for every month ahead ----------
last_m = target.index[-1]; now = dp.index.max(); cur = now.to_period("M")
xnow = F.loc[cur, COLS].values.astype(float) if cur in F.index else F[COLS].dropna().iloc[-1].values
prev = json.load(open(f"{D}/forecasts_ensemble.json"))
nowcast = {f["metal"]: f for f in prev["forecasts"] if f.get("kind", "").startswith("nowcast")}
rows = []
for m in METALS:
    s = dp[m].dropna(); spot = float(s.iloc[-1]); base = float(target[m].iloc[-1])
    sc = ewma_scale(lr[m].dropna().values)
    for h in HS:
        tgt = last_m + h
        if tgt == cur and m in nowcast:                        # month in progress: keep the nowcast
            n = nowcast[m]; rows.append({**{k: n[k] for k in ["point", "lo80", "hi80", "lo95", "hi95"]}, "metal": m, "h": h,
                                         "target_month": str(tgt), "kind": "nowcast (month in progress)", "spot": spot, "last": base}); continue
        if tgt <= cur:
            continue
        g = B[(B.metal == m) & (B.h == h)].sort_values("origin")
        if len(g) < 36:
            continue
        adj = 0.0
        if m in IND and USE[h]:
            tr = B[(B.h == h) & B.metal.isin(IND)].dropna(subset=COLS)
            adj = float(ridge(tr, xnow[None, :])[0])
        p = np.log(base) + WNOW.get((m, h), 1.0) * (np.log(spot) - np.log(base)) + adj
        z = g.z.values - np.median(g.z.values)
        q = np.quantile(z, [0.025, 0.1, 0.9, 0.975]) * sc
        vk = ewvol(lr[m].dropna().values); rw80 = T5(0.9) * vk * np.sqrt(h); rw95 = T5(0.975) * vk * np.sqrt(h)
        q = np.array([min(q[0], -rw95), min(q[1], -rw80), max(q[2], rw80), max(q[3], rw95)]) / sc
        c = CAL[(CAL.metal == m) & (CAL.h == h)]
        m80 = float(c.mult80_now.iloc[0]) if len(c) else 1.0; m95 = float(c.mult95_now.iloc[0]) if len(c) else 1.0
        E = lambda v: round(float(np.exp(v)), 2)
        rows.append({"metal": m, "h": h, "target_month": str(tgt), "kind": "forecast", "spot": round(spot, 2), "last": round(base, 2),
                     "point": E(p), "lo80": E(p + q[1] * sc * m80), "hi80": E(p + q[2] * sc * m80),
                     "lo95": E(p + q[0] * sc * m95), "hi95": E(p + q[3] * sc * m95)})
json.dump({"generated_utc": pd.Timestamp.now("UTC").strftime("%Y-%m-%dT%H:%MZ"), "as_of_data": f"daily prices to {now.date()}, monthly averages to {last_m}",
           "horizons": "every month from the month in progress to 24 months after the last monthly average", "forecasts": rows},
          open(f"{D}/forecasts_monthly.json", "w"), indent=0)
ens = json.load(open(f"{D}/forecasts_ensemble.json")); byk = {(r["metal"], r["target_month"]): r for r in rows}
for f in ens["forecasts"]:
    r = byk.get((f["metal"], f["target_month"]))
    if r and f.get("kind") == "forecast":
        b = f["last"]
        for k in ["point", "lo80", "hi80", "lo95", "hi95"]:
            f[k] = r[k]; f[k + "_pct"] = round((r[k] / b - 1) * 100, 2)
ens["ranges_note"] = "3/6/12-month ranges come from horizons.py (calibrated; same numbers as forecasts_monthly.json)."
json.dump(ens, open(f"{D}/forecasts_ensemble.json", "w"), indent=1)
pd.set_option("display.width", 200)
print(S.round(3).to_string(index=False))
print(CAL.groupby("h")[["cov80_raw", "cov80_adj", "cov95_raw", "cov95_adj"]].mean().round(3).to_string())
print(CAL.groupby("metal")[["cov80_raw", "cov80_adj", "cov95_raw", "cov95_adj"]].mean().round(3).to_string())
print(PM[[1, 3, 6, 12, 24]].round(3).to_string())
