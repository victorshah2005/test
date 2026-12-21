"""Metals price forecasting: rolling-origin backtest + live forecasts.

Data: World Bank Pink Sheet monthly nominal USD prices (metals_monthly.csv).
Models (all on log prices):
  rw      random walk (no change)
  drift   random walk + 10y mean drift
  ar      AR(p) on monthly log returns, p in 1..3 by AIC, 20y window
  ets     damped-trend Holt on log price (statsmodels), 15y window
  ridge   direct h-step ridge regression on momentum / mean-reversion /
          cross-metal features, expanding window from 1980
  ens     equal-weight average of ar, ets, ridge, rw
Intervals: empirical quantiles of each model's own past h-step log errors
(expanding, out-of-sample only), rescaled by current/avg EWMA volatility.
"""
import sys, json, warnings
import numpy as np, pandas as pd
from statsmodels.tsa.holtwinters import ExponentialSmoothing

warnings.filterwarnings("ignore")
SRC, OUT = sys.argv[1], sys.argv[2]
H = [1, 3, 6, 12]
START = "1980-01"
BT_START = pd.Period("2000-01", "M")
IRON_BT_START = pd.Period("2011-01", "M")  # pre-2010 iron ore was annual contract price

px = pd.read_csv(SRC, index_col=0)
px.index = pd.PeriodIndex(px.index, freq="M")
px = px.loc[START:]
px.columns = [c.split(",")[0] for c in px.columns]
lp = np.log(px)
ret = lp.diff()
METALS = list(px.columns)


def ar_forecast(r, hmax):
    r = r[-240:]
    best = None
    for p in (1, 2, 3):
        Y = r[p:]
        X = np.column_stack([np.ones(len(Y))] + [r[p - k - 1:len(r) - k - 1] for k in range(p)])
        b, *_ = np.linalg.lstsq(X, Y, rcond=None)
        res = Y - X @ b
        aic = len(Y) * np.log(res.var()) + 2 * (p + 1)
        if best is None or aic < best[0]:
            best = (aic, p, b)
    _, p, b = best
    hist = list(r[-p:])
    out = []
    for _ in range(hmax):
        nxt = b[0] + sum(b[k + 1] * hist[-k - 1] for k in range(p))
        hist.append(nxt)
        out.append(nxt)
    return np.cumsum(out)  # cumulative log change for h=1..hmax


def ets_forecast(y, hmax):
    y = y[-180:]
    try:
        f = ExponentialSmoothing(y, trend="add", damped_trend=True).fit(optimized=True)
        return np.asarray(f.forecast(hmax)) - y[-1]
    except Exception:
        return np.zeros(hmax)


def features(t_idx):
    """Feature frame for all metals at all dates (only uses data up to each row's date)."""
    rows = {}
    allr1 = ret.mean(axis=1)
    allr3 = lp.diff(3).mean(axis=1)
    for m in METALS:
        f = pd.DataFrame(index=lp.index)
        f["r1"] = ret[m]
        f["r3"] = lp[m].diff(3)
        f["r6"] = lp[m].diff(6)
        f["r12"] = lp[m].diff(12)
        f["dev60"] = lp[m] - lp[m].rolling(60).mean()
        f["vol12"] = ret[m].rolling(12).std()
        f["all1"] = allr1
        f["all3"] = allr3
        rows[m] = f
    return rows


FEAT = features(None)


def ridge_forecast(m, t, h, lam=5.0):
    f = FEAT[m]
    y = lp[m].shift(-h) - lp[m]
    D = pd.concat([f, y.rename("y")], axis=1).loc["1985-01":]
    train = D.loc[: t - h].dropna()  # target must be known at t
    if len(train) < 120:
        return 0.0
    X = train.drop(columns="y").values
    mu, sd = X.mean(0), X.std(0) + 1e-9
    Xs = (X - mu) / sd
    Y = train["y"].values
    ym = Y.mean()
    b = np.linalg.solve(Xs.T @ Xs + lam * len(Y) ** 0.5 * np.eye(Xs.shape[1]), Xs.T @ (Y - ym))
    x0 = (f.loc[t].values - mu) / sd
    if np.any(np.isnan(x0)):
        return 0.0
    return float(ym + x0 @ b)


def all_forecasts(m, t):
    """dict model -> array of log-change forecasts for each h in H."""
    y = lp[m].loc[:t].values
    r = ret[m].loc[:t].dropna().values
    hm = max(H)
    ar = ar_forecast(r, hm)
    et = ets_forecast(y, hm)
    drift = r[-120:].mean()
    out = {
        "rw": np.zeros(len(H)),
        "drift": np.array([drift * h for h in H]),
        "ar": np.array([ar[h - 1] for h in H]),
        "ets": np.array([et[h - 1] for h in H]),
        "ridge": np.array([ridge_forecast(m, t, h) for h in H]),
    }
    out["ens"] = (out["ar"] + out["ets"] + out["ridge"] + out["rw"]) / 4
    return out


MODELS = ["rw", "drift", "ar", "ets", "ridge", "ens"]

# ---------------- backtest ----------------
last = lp.index[-1]
recs = []
for m in METALS:
    s0 = IRON_BT_START if m == "Iron ore" else BT_START
    for t in pd.period_range(s0, last - 1, freq="M"):
        fc = all_forecasts(m, t)
        for i, h in enumerate(H):
            if t + h > last:
                continue
            actual = lp[m].loc[t + h] - lp[m].loc[t]
            for mod in MODELS:
                recs.append((m, str(t), h, mod, fc[mod][i], actual))
    print("backtested", m, file=sys.stderr)
bt = pd.DataFrame(recs, columns=["metal", "origin", "h", "model", "pred", "actual"])
bt["err"] = bt["actual"] - bt["pred"]
bt.to_csv(f"{OUT}/backtest_raw.csv", index=False)


def summarize(g):
    rw = g  # placeholder
    return pd.Series({
        "n": len(g),
        "rmse_log": np.sqrt((g.err ** 2).mean()),
        "mape_pct": (np.abs(np.exp(g.actual - g.pred) - 1)).mean() * 100,
        "dir_hit": (np.sign(g.pred) == np.sign(g.actual)).mean() if (g.pred != 0).any() else np.nan,
    })


S = bt.groupby(["metal", "h", "model"]).apply(summarize).reset_index()
rwr = S[S.model == "rw"].set_index(["metal", "h"]).rmse_log
S["theil_u"] = S.apply(lambda r: r.rmse_log / rwr.loc[(r.metal, r.h)], axis=1)
S.to_csv(f"{OUT}/backtest_summary.csv", index=False)

# recent-regime check: last 5 years
R = bt[bt.origin >= "2021-11"].groupby(["metal", "h", "model"]).apply(summarize).reset_index()
rwr2 = R[R.model == "rw"].set_index(["metal", "h"]).rmse_log
R["theil_u"] = R.apply(lambda r: r.rmse_log / rwr2.loc[(r.metal, r.h)], axis=1)
R.to_csv(f"{OUT}/backtest_summary_last5y.csv", index=False)

# ---------------- live forecasts ----------------
def ewma_vol(r, lam=0.94):
    v = r[:24].var()
    for x in r[24:]:
        v = lam * v + (1 - lam) * x * x
    return np.sqrt(v)


live = []
for m in METALS:
    fc = all_forecasts(m, last)
    r = ret[m].dropna().values
    scale = ewma_vol(r[-240:]) / r[-240:].std()
    scale = float(np.clip(scale, 0.6, 2.0))
    for i, h in enumerate(H):
        for mod in MODELS:
            e = bt[(bt.metal == m) & (bt.h == h) & (bt.model == mod)].err.values
            q = np.quantile(e, [0.1, 0.9]) * scale
            base = px[m].iloc[-1]
            live.append({
                "metal": m, "h": h, "target": str(last + h), "model": mod,
                "last": base, "point": base * np.exp(fc[mod][i]),
                "lo80": base * np.exp(fc[mod][i] + q[0]),
                "hi80": base * np.exp(fc[mod][i] + q[1]),
                "vol_scale": scale,
            })
L = pd.DataFrame(live)
L.to_csv(f"{OUT}/forecasts.csv", index=False)

# coverage check of the interval method on the backtest (expanding, no look-ahead)
cov = []
for (m, h, mod), g in bt.groupby(["metal", "h", "model"]):
    g = g.sort_values("origin")
    e = g.err.values
    hits = []
    for k in range(60, len(e)):
        past = e[: max(0, k - h + 1)]
        lo, hi = np.quantile(past, [0.1, 0.9])
        hits.append(lo <= e[k] <= hi)
    cov.append((m, h, mod, np.mean(hits) if hits else np.nan))
pd.DataFrame(cov, columns=["metal", "h", "model", "cov80"]).to_csv(f"{OUT}/interval_coverage.csv", index=False)
print("done", last, file=sys.stderr)
