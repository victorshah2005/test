"""Metals price forecasting v2: macro drivers, pooled gradient boosting, Bayesian VAR,
regime-switching volatility, performance-weighted stacking and conformal intervals.

usage: forecast2.py <work_dir with metals_monthly.csv, macro_monthly.csv> <out_dir>

Every forecast at origin t uses only information available at the end of month t:
monthly-published macro (US industrial production, BIS real dollar) enters with a
1-month lag; market series (yields, VIX, broad dollar, Brent) are monthly averages.

Base models (all forecast h-month log change, h in 1,3,6,12):
  rw     no change (benchmark)
  ar     AR(p) on own monthly returns, p<=3 by AIC, 20y window, iterated
  ets    damped-trend Holt on log price, 15y window
  ridge  direct ridge on own momentum / mean reversion / cross-metal features
  ridgeM ridge + macro drivers
  bvar   Bayesian VAR(2) (Minnesota-style shrinkage) on 10 metal returns + USD + Brent, iterated
  gbm    LightGBM pooled across metals (panel), own + macro features, direct per h, refit yearly
Combos:
  ens    equal weight of rw, ar, ets, ridgeM, bvar, gbm
  stack  pooled non-negative least-squares weights fitted on the last 120 months of realized
         outcomes across all metals (sum <= 1, remainder = no change): learns how much to
         trust each model and shrinks to no-change where nothing has worked
Intervals: split-conformal quantiles of the final model's own realized errors, rescaled by
current EWMA volatility vs. its 20y average; Markov-switching variance model reports
the current volatility regime for each metal.
"""
import sys, warnings
import numpy as np, pandas as pd
from statsmodels.tsa.holtwinters import ExponentialSmoothing
from statsmodels.tsa.regime_switching.markov_regression import MarkovRegression
import lightgbm as lgb

warnings.filterwarnings("ignore")
W, OUT = sys.argv[1], sys.argv[2]
H = [1, 3, 6, 12]
BT_START = pd.Period("2005-01", "M")
IRON_OK = pd.Period("2010-06", "M")  # iron ore was an annual contract price before mid-2010

px = pd.read_csv(f"{W}/metals_monthly.csv", index_col=0)
px.index = pd.PeriodIndex(px.index, freq="M")
px = px.loc["1980-01":]
last = px.index[-1]
mac = pd.read_csv(f"{W}/macro_monthly.csv", index_col=0)
mac.index = pd.PeriodIndex(mac.index, freq="M")
mac = mac.reindex(px.index)
METALS = list(px.columns)
lp = np.log(px)
ret = lp.diff()

# ---------- feature construction (row t = info known at end of month t) ----------
M = pd.DataFrame(index=px.index)
usd = mac["usd_real"].shift(1)                       # published with lag
M["usd_r3"] = np.log(usd).diff(3)
M["usd_dev"] = np.log(usd) - np.log(usd).rolling(36).mean()
M["ust10_d3"] = mac["ust10"].diff(3)
M["curve"] = mac["curve"]
M["vix"] = np.log(mac["vix"])
ip = mac["indpro"].shift(1)
M["ip_yoy"] = np.log(ip).diff(12)
M["ip_3m"] = np.log(ip).diff(3)
M["oil_r3"] = np.log(mac["brent"]).diff(3)
M["oil_r1"] = np.log(mac["brent"]).diff(1)
M["all_r1"] = ret.mean(axis=1)
M["all_r3"] = lp.diff(3).mean(axis=1)
M["all_dev"] = (lp - lp.rolling(60).mean()).mean(axis=1)
MACRO_COLS = [c for c in M.columns if not c.startswith("all_")]


def own_feats(m):
    f = pd.DataFrame(index=px.index)
    f["r1"] = ret[m]
    f["r2"] = ret[m].shift(1)
    f["r3"] = lp[m].diff(3)
    f["r6"] = lp[m].diff(6)
    f["r12"] = lp[m].diff(12)
    f["dev60"] = lp[m] - lp[m].rolling(60).mean()
    f["dev120"] = lp[m] - lp[m].rolling(120).mean()
    f["vol12"] = ret[m].rolling(12).std()
    f["rel_r3"] = lp[m].diff(3) - M["all_r3"]
    return f


OWN = {m: own_feats(m) for m in METALS}
FULL = {m: pd.concat([OWN[m], M], axis=1) for m in METALS}
TARGET = {(m, h): lp[m].shift(-h) - lp[m] for m in METALS for h in H}
BASIC_COLS = list(OWN[METALS[0]].columns) + ["all_r1", "all_r3"]
MACRO_FULL = BASIC_COLS + MACRO_COLS + ["all_dev"]


def train_mask(m, t, h, start):
    idx = px.index
    ok = (idx >= start) & (idx <= t - h)
    if m == "Iron ore":
        ok &= idx >= IRON_OK
    return ok


# ---------- base models ----------
def ar_fc(r):
    r = r[-240:]
    best = None
    for p in (1, 2, 3):
        Y = r[p:]
        X = np.column_stack([np.ones(len(Y))] + [r[p - k - 1:len(r) - k - 1] for k in range(p)])
        b, *_ = np.linalg.lstsq(X, Y, rcond=None)
        aic = len(Y) * np.log((Y - X @ b).var()) + 2 * (p + 1)
        if best is None or aic < best[0]:
            best = (aic, p, b)
    _, p, b = best
    hist, out = list(r[-p:]), []
    for _ in range(max(H)):
        nxt = b[0] + sum(b[k + 1] * hist[-k - 1] for k in range(p))
        hist.append(nxt); out.append(nxt)
    c = np.cumsum(out)
    return np.array([c[h - 1] for h in H])


def ets_fc(y):
    y = y[-180:]
    try:
        f = ExponentialSmoothing(y, trend="add", damped_trend=True).fit(optimized=True)
        c = np.asarray(f.forecast(max(H))) - y[-1]
        return np.array([c[h - 1] for h in H])
    except Exception:
        return np.zeros(len(H))


def ridge_fit_predict(X, y, x0, lam):
    mu, sd = X.mean(0), X.std(0) + 1e-9
    Xs = (X - mu) / sd
    ym = y.mean()
    b = np.linalg.solve(Xs.T @ Xs + lam * np.sqrt(len(y)) * np.eye(Xs.shape[1]), Xs.T @ (y - ym))
    return float(ym + ((x0 - mu) / sd) @ b)


def ridge_fc(m, t, cols, start, lam=5.0):
    F = FULL[m][cols]
    x0 = F.loc[t].values
    out = []
    for h in H:
        msk = train_mask(m, t, h, start)
        D = pd.concat([F[msk], TARGET[(m, h)][msk].rename("y")], axis=1).dropna()
        if len(D) < 96 or np.isnan(x0).any():
            out.append(0.0); continue
        out.append(ridge_fit_predict(D[cols].values, D["y"].values, x0, lam))
    return np.array(out)


# Bayesian VAR(2), Minnesota-style prior: N(0, lam^2 * s_i^2/s_j^2 / l^2) on coefficients,
# tighter (theta) on other variables' lags; posterior mean per equation.
VAR_DATA = pd.concat([ret, np.log(mac["usd_broad"].fillna(mac["usd_real"])).diff().rename("usd"),
                      np.log(mac["brent"]).diff().rename("oil")], axis=1)


def bvar_fc(t, p=2, lam=0.1, theta=0.3):
    D = VAR_DATA.loc["1995-01":t].dropna()
    Y = D.values
    n, k = Y.shape
    s = Y.std(0)
    X = np.column_stack([np.ones(n - p)] + [Y[p - l - 1:n - l - 1] for l in range(p)])
    Yt = Y[p:]
    fc_coefs = []
    for i in range(k):
        prior_var = [1e4]
        for l in range(1, p + 1):
            for j in range(k):
                pv = (lam / l) ** 2 * (s[i] / s[j]) ** 2 * (1 if i == j else theta ** 2)
                prior_var.append(pv)
        P = np.diag(1.0 / (np.array(prior_var) / s[i] ** 2))
        b = np.linalg.solve(X.T @ X + P, X.T @ Yt[:, i])
        fc_coefs.append(b)
    B = np.array(fc_coefs)  # k x (1+k*p)
    hist = [Y[-l - 1] for l in range(p)]  # most recent first
    path = []
    for _ in range(max(H)):
        x = np.concatenate([[1.0]] + hist[:p])
        y1 = B @ x
        path.append(y1)
        hist = [y1] + hist[:-1]
    c = np.cumsum(np.array(path), axis=0)[:, :len(METALS)]
    return {m: np.array([c[h - 1, j] for h in H]) for j, m in enumerate(METALS)}


# Pooled LightGBM, refit every January (and at the live origin)
GBM_PARAMS = dict(objective="huber", alpha=0.9, learning_rate=0.03, n_estimators=300, num_leaves=8,
                  max_depth=3, min_child_samples=60, subsample=0.8, subsample_freq=1,
                  colsample_bytree=0.7, reg_lambda=5.0, verbose=-1, n_jobs=4)
PANEL = []
for j, m in enumerate(METALS):
    f = FULL[m][MACRO_FULL].copy()
    f["metal_id"] = j
    for h in H:
        f[f"y{h}"] = TARGET[(m, h)]
    f["metal"] = m
    f["t"] = px.index
    PANEL.append(f)
PANEL = pd.concat(PANEL)
PANEL = PANEL[~((PANEL.metal == "Iron ore") & (PANEL.t < IRON_OK))]
GBM_COLS = MACRO_FULL + ["metal_id"]
_gbm_cache = {}


def gbm_models(fit_t):
    if fit_t in _gbm_cache:
        return _gbm_cache[fit_t]
    ms = {}
    for h in H:
        D = PANEL[(PANEL.t >= pd.Period("1995-01", "M")) & (PANEL.t <= fit_t - h)].dropna(subset=GBM_COLS + [f"y{h}"])
        mdl = lgb.LGBMRegressor(**GBM_PARAMS)
        mdl.fit(D[GBM_COLS], D[f"y{h}"], categorical_feature=["metal_id"])
        ms[h] = mdl
    _gbm_cache[fit_t] = ms
    return ms


def gbm_fc(t, live=False):
    fit_t = t if live else pd.Period(f"{t.year}-01", "M")
    ms = gbm_models(fit_t)
    rows = PANEL[PANEL.t == t].set_index("metal")
    out = {}
    for m in METALS:
        if m not in rows.index:
            out[m] = np.zeros(len(H)); continue
        x = rows.loc[[m], GBM_COLS]
        out[m] = np.array([float(ms[h].predict(x)[0]) for h in H])
    return out


BASE = ["rw", "ar", "ets", "ridge", "ridgeM", "bvar", "gbm"]
ENS_SET = ["rw", "ar", "ets", "ridgeM", "bvar", "gbm"]


def all_base(t, live=False):
    bv = bvar_fc(t)
    gb = gbm_fc(t, live)
    res = {}
    for m in METALS:
        y = lp[m].loc[:t].values
        r = ret[m].loc[:t].dropna().values
        res[m] = {
            "rw": np.zeros(len(H)), "ar": ar_fc(r), "ets": ets_fc(y),
            "ridge": ridge_fc(m, t, BASIC_COLS, pd.Period("1985-01", "M")),
            "ridgeM": ridge_fc(m, t, MACRO_FULL, pd.Period("1995-06", "M")),
            "bvar": bv[m], "gbm": gb[m],
        }
    return res


# ---------- rolling-origin backtest ----------
recs = []
for t in pd.period_range(BT_START, last - 1, freq="M"):
    fc = all_base(t)
    for m in METALS:
        if m == "Iron ore" and t < pd.Period("2011-01", "M"):
            continue
        for i, h in enumerate(H):
            if t + h > last:
                continue
            a = lp[m].loc[t + h] - lp[m].loc[t]
            for mod in BASE:
                recs.append((m, t, h, mod, fc[m][mod][i], a))
    if t.month == 12:
        print("bt", t, file=sys.stderr, flush=True)
bt = pd.DataFrame(recs, columns=["metal", "origin", "h", "model", "pred", "actual"])

# combos
wide = bt.pivot_table(index=["metal", "h", "origin"], columns="model", values="pred")
act = bt.groupby(["metal", "h", "origin"]).actual.first()
wide["ens"] = wide[ENS_SET].mean(axis=1)
from scipy.optimize import nnls
CAND = ["ar", "bvar", "ridge", "ridgeM", "gbm", "ets"]
STACK_WIN = 120


def nnls_weights(h, t):
    """Pooled (all metals) non-negative least-squares weights on the last STACK_WIN months of
    realized h-step outcomes; weights sum <= 1, the remainder goes to no-change."""
    o = wide.index.get_level_values(2)
    sel = (wide.index.get_level_values(1) == h) & (o <= t - h) & (o > t - h - STACK_WIN)
    g = wide[sel]
    if len(g) < 36:
        return np.zeros(len(CAND))
    w, _ = nnls(g[CAND].values, act[g.index].values)
    return w / w.sum() if w.sum() > 1 else w


stack = pd.Series(index=wide.index, dtype=float)
for h in H:
    for t in sorted(set(wide.index.get_level_values(2))):
        w = nnls_weights(h, t)
        idx = (wide.index.get_level_values(1) == h) & (wide.index.get_level_values(2) == t)
        stack[idx] = wide.loc[idx, CAND].values @ w
wide["stack"] = stack
long = wide.stack().rename("pred").reset_index()
long = long.merge(act.rename("actual").reset_index(), on=["metal", "h", "origin"])
long["err"] = long.actual - long.pred
long["origin"] = long.origin.astype(str)
long.to_csv(f"{OUT}/backtest_raw.csv", index=False)
MODELS = BASE + ["ens", "stack"]


def summ(g):
    return pd.Series({"n": len(g), "rmse_log": np.sqrt((g.err ** 2).mean()),
                      "mae_pct": (np.abs(np.exp(g.actual - g.pred) - 1)).mean() * 100,
                      "dir_hit": (np.sign(g.pred) == np.sign(g.actual)).mean()})


def table(df):
    S = df.groupby(["metal", "h", "model"]).apply(summ).reset_index()
    rw = S[S.model == "rw"].set_index(["metal", "h"]).rmse_log
    S["rel_rmse"] = [r.rmse_log / rw.loc[(r.metal, r.h)] for r in S.itertuples()]
    return S


S = table(long); S.to_csv(f"{OUT}/backtest_summary.csv", index=False)
S5 = table(long[long.origin >= "2021-11"]); S5.to_csv(f"{OUT}/backtest_summary_last5y.csv", index=False)

# Diebold-Mariano test (squared loss, HAC h-1 lags) of stack vs rw, per metal/h
from scipy import stats
dm = []
for (m, h), g in long.groupby(["metal", "h"]):
    a = g[g.model == "stack"].set_index("origin").err ** 2
    b = g[g.model == "rw"].set_index("origin").err ** 2
    d = (b - a).dropna().values  # >0 means stack better
    T = len(d); dbar = d.mean(); dc = d - dbar
    v = dc @ dc / T + 2 * sum((1 - k / h) * (dc[k:] @ dc[:-k]) / T for k in range(1, h))
    stat = dbar / np.sqrt(max(v, 1e-12) / T)
    dm.append((m, h, stat, 1 - stats.norm.cdf(stat)))
pd.DataFrame(dm, columns=["metal", "h", "dm_stat", "p_value_stack_better"]).to_csv(f"{OUT}/dm_tests.csv", index=False)


# ---------- volatility scaling, regime model, intervals ----------
def ewma_scale(r):
    r = r[-240:]
    v = r[:24].var()
    for x in r[24:]:
        v = 0.94 * v + 0.06 * x * x
    return float(np.clip(np.sqrt(v) / r.std(), 0.6, 2.0))


# conformal coverage check including vol scaling, final model = stack
FINAL = "stack"
cov = []
for (m, h), g in long[long.model == FINAL].groupby(["metal", "h"]):
    g = g.sort_values("origin").reset_index(drop=True)
    sc = np.array([ewma_scale(ret[m].loc[:pd.Period(o, "M")].dropna().values) for o in g.origin])
    z = g.err.values / sc
    hits80, hits95 = [], []
    for k in range(60, len(z)):
        past = z[: k - h + 1]
        past = past - np.median(past)  # centre bands on the point forecast
        lo, hi = np.quantile(past, [0.1, 0.9]); lo2, hi2 = np.quantile(past, [0.025, 0.975])
        hits80.append(lo * sc[k] <= g.err[k] <= hi * sc[k]); hits95.append(lo2 * sc[k] <= g.err[k] <= hi2 * sc[k])
    cov.append((m, h, np.mean(hits80), np.mean(hits95)))
pd.DataFrame(cov, columns=["metal", "h", "cov80", "cov95"]).to_csv(f"{OUT}/interval_coverage.csv", index=False)

regime = {}
for m in METALS:
    r = ret[m].loc["1995-01":].dropna() * 100
    if m == "Iron ore":
        r = r.loc[str(IRON_OK):]
    try:
        res = MarkovRegression(r.values, k_regimes=2, switching_variance=True).fit(disp=False)
        pn = list(res.model.param_names)
        sig = np.sqrt([res.params[pn.index(f"sigma2[{i}]")] for i in range(2)])
        hi = int(np.argmax(sig))
        regime[m] = float(res.smoothed_marginal_probabilities[-1, hi])
    except Exception as e:
        print("regime fail", m, e, file=sys.stderr)
        regime[m] = float("nan")

# ---------- live forecast from the last month ----------
fc = all_base(last, live=True)
weights = {}
rows = []
for m in METALS:
    for i, h in enumerate(H):
        w = nnls_weights(h, last)
        weights[h] = dict(zip(CAND, w.round(3)), rw=round(1 - w.sum(), 3))
        preds = {k: fc[m][k][i] for k in BASE}
        preds["ens"] = np.mean([preds[k] for k in ENS_SET])
        preds["stack"] = float(np.array([preds[k] for k in CAND]) @ w)
        sc = ewma_scale(ret[m].dropna().values)
        e = long[(long.metal == m) & (long.h == h) & (long.model == FINAL)].sort_values("origin")
        esc = np.array([ewma_scale(ret[m].loc[:pd.Period(o, "M")].dropna().values) for o in e.origin])
        z = e.err.values / esc
        z = z - np.median(z)  # bands keep the error shape (skew) but are centred on the point
        q = np.quantile(z, [0.025, 0.1, 0.5, 0.9, 0.975]) * sc
        base = px[m].iloc[-1]
        for mod, p in preds.items():
            row = {"metal": m, "h": h, "target": str(last + h), "model": mod, "last": base,
                   "point": base * np.exp(p)}
            if mod == FINAL:
                row.update({"lo95": base * np.exp(p + q[0]), "lo80": base * np.exp(p + q[1]),
                            "hi80": base * np.exp(p + q[3]), "hi95": base * np.exp(p + q[4]),
                            "vol_scale": sc, "p_high_vol_regime": regime[m]})
            rows.append(row)
L = pd.DataFrame(rows)
L.to_csv(f"{OUT}/forecasts.csv", index=False)
pd.DataFrame([{"h": h, **w} for h, w in weights.items()]).to_csv(f"{OUT}/stack_weights.csv", index=False)

# feature importance of live GBM (gain)
imp = pd.DataFrame({f"h{h}": pd.Series(mdl.booster_.feature_importance("gain"), index=GBM_COLS)
                    for h, mdl in gbm_models(last).items()})
(imp / imp.sum()).round(3).sort_values("h3", ascending=False).to_csv(f"{OUT}/gbm_importance.csv")
print("done", last, file=sys.stderr)
