"""Test extra signals on top of the daily-anchored no-change forecast.
usage: signals_eval.py <work2> <work4> <dl4 (gpr.xls, gepu.xlsx, gdelt_*.csv)> <out4 (daily_anchor_backtest.csv)>
Target: h-month log change of the monthly average minus the daily-anchor forecast (residual).
Each signal family is added to a pooled ridge regression, refit every month on an expanding
window (no look-ahead), and scored 2013-2026 (2019-2026 for GDELT news tone).
"""
import sys, glob, os, numpy as np, pandas as pd
from scipy import stats

W2, W4, DL, O4 = sys.argv[1:5]
H = [1, 3, 6, 12]
D = pd.read_csv(f"{O4}/daily_anchor_backtest.csv")
D["resid"] = D.actual - D.rw_spot
lme = pd.read_csv(f"{W4}/lme_daily.csv", parse_dates=["date"])
lme["per"] = lme.date.dt.to_period("M")
e = lme.sort_values("date").groupby(["metal", "per"]).last()
F = pd.DataFrame(index=e.index)
ls = np.log(e.stock.clip(lower=1))
F["stk_chg1"] = ls.groupby(level=0).diff(1)
F["stk_chg3"] = ls.groupby(level=0).diff(3)
F["stk_dev12"] = ls - ls.groupby(level=0).transform(lambda s: s.rolling(12).mean())
F["spread"] = (e.cash - e.m3) / e.cash
F["spread_chg3"] = F.spread.groupby(level=0).diff(3)
F = F.reset_index().rename(columns={"per": "origin"})
F["origin"] = F.origin.astype(str)

gpr = pd.read_excel(f"{DL}/gpr.xls")[["month", "GPR"]].dropna()
gpr["origin"] = pd.to_datetime(gpr.month).dt.to_period("M").astype(str)
gpr["gpr"] = np.log(gpr.GPR); gpr["gpr_chg3"] = gpr.gpr.diff(3)
ge = pd.read_excel(f"{DL}/gepu.xlsx").iloc[:, :3]; ge.columns = ["y", "m", "gepu"]
ge = ge[pd.to_numeric(ge.y, errors="coerce").notna()]
ge["origin"] = pd.PeriodIndex.from_fields(year=ge.y.astype(int), month=ge.m.astype(int), freq="M").astype(str)
ge["gepu"] = np.log(ge.gepu.astype(float)); ge["gepu_chg3"] = ge.gepu.diff(3)
NEWS = gpr[["origin", "gpr", "gpr_chg3"]].merge(ge[["origin", "gepu", "gepu_chg3"]], on="origin", how="outer")
NEWS["gepu"] = NEWS.gepu.shift(1); NEWS["gepu_chg3"] = NEWS.gepu_chg3.shift(1)  # published with a lag

tone = []
MAP = {"copper": ["Copper"], "aluminum": ["Aluminum"], "nickel": ["Nickel"], "zinc": ["Zinc"], "gold": ["Gold"],
       "ironore": ["Iron ore"], "steel": ["Iron ore"]}
for f in glob.glob(f"{DL}/gdelt_*.csv"):
    k = os.path.basename(f)[6:-4]
    if os.path.getsize(f) < 1000 or k not in MAP:
        continue
    g = pd.read_csv(f, encoding="utf-8-sig"); g["Date"] = pd.to_datetime(g.Date)
    mt = g.set_index("Date").Value.resample("MS").mean(); mt.index = mt.index.to_period("M").astype(str)
    for m in MAP[k]:
        tone.append(pd.DataFrame({"metal": m, "origin": mt.index, f"tone": mt.values,
                                  "tone_chg3": (mt - mt.shift(3)).values, "src": k}))
TONE = pd.concat(tone).groupby(["metal", "origin"])[["tone", "tone_chg3"]].mean().reset_index() if tone else None

X = D.merge(F, on=["metal", "origin"], how="left").merge(NEWS, on="origin", how="left")
if TONE is not None:
    X = X.merge(TONE, on=["metal", "origin"], how="left")
# --- research-based families ---
import json as _json
fx = {}
for sym in ["AUDUSD=X", "CLP=X", "ZAR=X", "PEN=X", "CAD=X", "NZDUSD=X"]:
    j = _json.load(open(f"{DL}/../dl3/yf/{sym}.json"))["chart"]["result"][0]
    sr = pd.Series(j["indicators"]["quote"][0]["close"], index=pd.to_datetime(j["timestamp"], unit="s"), dtype=float).dropna()
    sr = sr.groupby(sr.index.to_period("M")).last()
    if not sym.startswith(("AUD", "NZD")):
        sr = 1 / sr                                   # all as USD per unit of commodity currency
    fx[sym[:3]] = np.log(sr)
fx = pd.DataFrame(fx)
FX = pd.DataFrame({f"fx_{c}_r1": fx[c].diff() for c in fx} | {f"fx_{c}_r3": fx[c].diff(3) for c in fx})
FX["fx_avg_r1"] = fx.diff().mean(axis=1); FX["fx_avg_r3"] = fx.diff(3).mean(axis=1)
FX.index = FX.index.astype(str); FX = FX.reset_index().rename(columns={"index": "origin", FX.index.name or "index": "origin"})
def _fred(s):
    f = pd.read_csv(f"{DL}/../dl2/{s}.csv"); f.columns = ["d", s]; f["origin"] = (pd.to_datetime(f.d).dt.to_period("M") + 1).astype(str)
    return f[["origin", s]]  # +1: published with ~1 month lag
MFG = _fred("IPG331S").merge(_fred("CAPUTLG331S"), on="origin").merge(_fred("A31SNO"), on="origin", how="left")
MFG["ip331_yoy"] = np.log(MFG.IPG331S).diff(12); MFG["ip331_r3"] = np.log(MFG.IPG331S).diff(3)
MFG["cu331"] = MFG.CAPUTLG331S; MFG["cu331_chg3"] = MFG.CAPUTLG331S.diff(3)
MFG["no331_yoy"] = np.log(MFG.A31SNO).diff(12)
px = pd.read_csv(f"{W2}/metals_monthly.csv", index_col=0); px.index = pd.PeriodIndex(px.index, freq="M")
lpx = np.log(px)
VAL = (lpx - lpx.shift(54).rolling(12).mean()).stack().rename("value5y").reset_index()
VAL.columns = ["origin", "metal", "value5y"]; VAL["origin"] = VAL.origin.astype(str)
X = X.merge(FX, on="origin", how="left").merge(MFG[["origin", "ip331_yoy", "ip331_r3", "cu331", "cu331_chg3", "no331_yoy"]], on="origin", how="left").merge(VAL, on=["metal", "origin"], how="left")

# --- producer equities (miners' share prices as forward-looking expectations) & TS momentum ---
def _yf(sym):
    j = _json.load(open(f"{DL}/../dl3/yf/{sym}.json"))["chart"]["result"][0]
    sr = pd.Series(j["indicators"]["quote"][0]["close"], index=pd.to_datetime(j["timestamp"], unit="s"), dtype=float).dropna()
    return np.log(sr.groupby(sr.index.to_period("M")).last())
PROD = {"Copper": ["FCX", "SCCO", "ANTO.L", "TECK"], "Aluminum": ["AA", "CENX"], "Nickel": ["VALE", "GLEN.L"],
        "Zinc": ["TECK", "GLEN.L"], "Lead": ["TECK", "GLEN.L"], "Tin": ["GLEN.L"], "Iron ore": ["RIO", "BHP", "VALE", "CLF"],
        "Gold": ["NEM", "GOLD"], "Silver": ["PAAS"], "Platinum": ["SBSW"]}
spy = _yf("SPY"); eq = {}
for m, syms in PROD.items():
    b = pd.concat([_yf(x) for x in syms], axis=1)
    r1 = b.diff().mean(axis=1); r3 = b.diff(3).mean(axis=1)
    eq[m] = pd.DataFrame({"eq_x1": r1 - spy.diff(), "eq_x3": r3 - spy.diff(3), "eq_r3": r3, "spy_r3": spy.diff(3)})
EQ = pd.concat(eq, names=["metal", "origin"]).reset_index(); EQ["origin"] = EQ.origin.astype(str)
dp = pd.read_csv(f"{O4}/daily_prices.csv", index_col=0, parse_dates=True)
eomp = np.log(dp.ffill().groupby(dp.index.to_period("M")).last())
TS = pd.concat({k: eomp.diff(k) for k in (1, 3, 6, 12)}, axis=1)
TS = TS.stack(level=1, future_stack=True).reset_index(); TS.columns = ["origin", "metal", "ts1", "ts3", "ts6", "ts12"]
TS["origin"] = TS.origin.astype(str)
for k in (1, 3, 6, 12):
    TS[f"tsign{k}"] = np.sign(TS[f"ts{k}"])
X = X.merge(EQ, on=["metal", "origin"], how="left").merge(TS, on=["metal", "origin"], how="left")

K = pd.read_csv(f"{DL}/../dl2/IGREA.csv"); K.columns = ["d", "igrea"]
K["origin"] = (pd.to_datetime(K.d).dt.to_period("M") + 2).astype(str)   # ~2-month publication lag
K["igrea_chg3"] = K.igrea.diff(3); K["igrea_chg12"] = K.igrea.diff(12)
X = X.merge(K[["origin", "igrea", "igrea_chg3", "igrea_chg12"]], on="origin", how="left")
MFGC = ["ip331_yoy", "ip331_r3", "cu331", "cu331_chg3", "no331_yoy"]
def _fr(s, lag):
    f = pd.read_csv(f"{DL}/../dl2/{s}.csv"); f.columns = ["d", s]
    f["origin"] = (pd.to_datetime(f.d).dt.to_period("M") + lag).astype(str); return f[["origin", s]]
TR = _fr("XTIMVA01CNM667S", 1).merge(_fr("XTEXVA01CNM667S", 1), on="origin", how="outer").merge(_fr("XTEXVA01KRM667S", 2), on="origin", how="outer").sort_values("origin")
for c, n in [("XTIMVA01CNM667S", "cn_imp"), ("XTEXVA01CNM667S", "cn_exp"), ("XTEXVA01KRM667S", "kr_exp")]:
    v = np.log(TR[c].astype(float)); TR[f"{n}_yoy"] = v.diff(12); TR[f"{n}_r3"] = v.rolling(3).mean().diff(3)
X = X.merge(TR[["origin"] + [f"{n}_{k}" for n in ("cn_imp", "cn_exp", "kr_exp") for k in ("yoy", "r3")]], on="origin", how="left")
FAM = {"china_trade": ["cn_imp_yoy", "cn_imp_r3", "cn_exp_yoy", "cn_exp_r3"],
       "korea_exports": ["kr_exp_yoy", "kr_exp_r3"],
       "mfg_plus_china_korea": MFGC + ["cn_imp_yoy", "cn_imp_r3", "kr_exp_yoy", "kr_exp_r3"],
       "kilian_global_activity": ["igrea", "igrea_chg3", "igrea_chg12"],
       "mfg_plus_kilian": MFGC + ["igrea", "igrea_chg3", "igrea_chg12"],
       "producer_equities": ["eq_x1", "eq_x3", "eq_r3", "spy_r3"],
       "ts_momentum": ["ts1", "ts3", "ts6", "ts12"],
       "ts_momentum_sign": ["tsign1", "tsign3", "tsign6", "tsign12"],
       "commodity_currencies_avg": ["fx_avg_r1", "fx_avg_r3"],
       "commodity_currencies_each": [f"fx_{c}_r{k}" for c in ["AUD", "CLP", "ZAR", "PEN", "CAD", "NZD"] for k in (1, 3)],
       "primary_metals_manufacturing": ["ip331_yoy", "ip331_r3", "cu331", "cu331_chg3", "no331_yoy"],
       "value_factor_5y": ["value5y"],"lme_stocks_spread": ["stk_chg1", "stk_chg3", "stk_dev12", "spread", "spread_chg3"],
       "geopolitical_policy_news": ["gpr", "gpr_chg3", "gepu", "gepu_chg3"],
       "gdelt_news_tone": ["tone", "tone_chg3"]}


def ridge_pred(tr, te, cols, lam=10.0):
    A = tr[cols].values; mu, sd = A.mean(0), A.std(0) + 1e-9
    Z = (A - mu) / sd; y = tr.resid.values
    b = np.linalg.solve(Z.T @ Z + lam * np.sqrt(len(y)) * np.eye(len(cols)), Z.T @ (y - y.mean()))
    return y.mean() * 0 + ((te[cols].values - mu) / sd) @ b   # no intercept: don't learn a drift


out = []
for fam, cols in FAM.items():
    if not set(cols) <= set(X.columns):
        continue
    for h in H:
        g = X[(X.h == h)].dropna(subset=cols + ["resid"]).sort_values("origin")
        origins = sorted(g.origin.unique())
        start = "2019-01" if fam == "gdelt_news_tone" else "2013-01"
        for t in origins:
            if t < start:
                continue
            tp = pd.Period(t, "M")
            tr = g[g.origin <= str(tp - h)]
            if len(tr) < 60:
                continue
            te = g[g.origin == t]
            p = ridge_pred(tr, te, cols)
            for (_, r), pi in zip(te.iterrows(), p):
                out.append((fam, h, r.metal, t, r.resid, pi))
R = pd.DataFrame(out, columns=["family", "h", "metal", "origin", "resid", "pred"])
R.to_csv(f"{O4}/signals_backtest.csv", index=False)
rows = []
for (fam, h), g in R.groupby(["family", "h"]):
    base = (g.resid ** 2); new = (g.resid - g.pred) ** 2
    d = (base - new).values; T = len(d)
    stat = d.mean() / (d.std(ddof=1) / np.sqrt(T) * np.sqrt(max(1, h)))  # crude HAC inflation
    rows.append({"family": fam, "h": h, "n": T, "rel_rmse_vs_daily_anchor": np.sqrt(new.mean() / base.mean()),
                 "p_value": 1 - stats.norm.cdf(stat), "dir_hit": (np.sign(g.pred) == np.sign(g.resid)).mean()})
S = pd.DataFrame(rows); S.to_csv(f"{O4}/signals_summary.csv", index=False)
print(S.round(3).to_string(index=False))
