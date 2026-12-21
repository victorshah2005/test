"""Iteration 3 add-ons on top of forecast2.py outputs.
usage: addons.py <work_dir> <out_dir>

1. Probability forecasts: P(up), P(> +10%), P(< -10%) per metal/horizon from the stack's
   vol-scaled conformal error distribution. Scored out-of-sample (2010+) with the Brier score
   against a climatology baseline (historical base rate of such moves), plus a pinball/CRPS
   check of the full predictive distribution vs. a no-change model with the same method.
2. Scenarios: Bayesian VAR (same prior as forecast2) conditional responses of each metal
   over 12 months to a one-off shock of +5% in the broad dollar or -20% in Brent,
   via generalized impulse responses (Pesaran-Shin) scaled to the shock size.
"""
import sys, json, numpy as np, pandas as pd

W, O = sys.argv[1], sys.argv[2]
px = pd.read_csv(f"{W}/metals_monthly.csv", index_col=0); px.index = pd.PeriodIndex(px.index, freq="M")
px = px.loc["1980-01":]
mac = pd.read_csv(f"{W}/macro_monthly.csv", index_col=0); mac.index = pd.PeriodIndex(mac.index, freq="M")
mac = mac.reindex(px.index)
ret = np.log(px).diff()
bt = pd.read_csv(f"{O}/backtest_raw.csv")
fc = pd.read_csv(f"{O}/forecasts.csv")
METALS = list(px.columns); H = [1, 3, 6, 12]


def ewma_scale(r):
    r = r[-240:]; v = r[:24].var()
    for x in r[24:]:
        v = 0.94 * v + 0.06 * x * x
    return float(np.clip(np.sqrt(v) / r.std(), 0.6, 2.0))


SC = {m: {} for m in METALS}
def scale_at(m, o):
    if o not in SC[m]:
        SC[m][o] = ewma_scale(ret[m].loc[:pd.Period(o, "M")].dropna().values)
    return SC[m][o]


QS = np.linspace(0.05, 0.95, 19)
TH = np.log(1.10)
rows, scores = [], []
for m in METALS:
    for h in H:
        res = {}
        for mod in ["stack", "rw"]:
            g = bt[(bt.metal == m) & (bt.h == h) & (bt.model == mod)].sort_values("origin").reset_index(drop=True)
            sc = np.array([scale_at(m, o) for o in g.origin])
            z = g.err.values / sc
            pb, pb_clim, pin = [], [], []
            for k in range(60, len(g)):
                past = z[: k - h + 1]; past = past - np.median(past)
                sim = g.pred[k] + past * sc[k]               # predictive draws of the h-month log change
                a = g.actual[k]
                past_act = g.actual.values[: k - h + 1]
                for name, cond in [("up", lambda x: x > 0), ("up10", lambda x: x > TH), ("down10", lambda x: x < -TH)]:
                    p = cond(sim).mean(); y = float(cond(np.array([a]))[0]); pc = cond(past_act).mean()
                    pb.append((name, (p - y) ** 2)); pb_clim.append((name, (pc - y) ** 2))
                qv = np.quantile(sim, QS)
                pin.append(np.mean([max(q * (a - v), (q - 1) * (a - v)) for q, v in zip(QS, qv)]))
            res[mod] = (pd.DataFrame(pb, columns=["ev", "b"]).groupby("ev").b.mean(),
                        pd.DataFrame(pb_clim, columns=["ev", "b"]).groupby("ev").b.mean(), np.mean(pin))
        for ev in ["up", "up10", "down10"]:
            scores.append({"metal": m, "h": h, "event": ev, "brier_stack": res["stack"][0][ev],
                           "brier_rw": res["rw"][0][ev], "brier_climatology": res["stack"][1][ev]})
        scores.append({"metal": m, "h": h, "event": "pinball_all_quantiles",
                       "brier_stack": res["stack"][2], "brier_rw": res["rw"][2], "brier_climatology": np.nan})
        # live probabilities
        g = bt[(bt.metal == m) & (bt.h == h) & (bt.model == "stack")].sort_values("origin")
        z = g.err.values / np.array([scale_at(m, o) for o in g.origin]); z = z - np.median(z)
        r = fc[(fc.metal == m) & (fc.h == h) & (fc.model == "stack")].iloc[0]
        p = np.log(r.point / r["last"])
        sim = p + z * r.vol_scale
        rows.append({"metal": m, "h": h, "p_up": (sim > 0).mean(), "p_up10": (sim > TH).mean(),
                     "p_down10": (sim < -TH).mean()})
S = pd.DataFrame(scores); S.to_csv(f"{O}/probability_scores.csv", index=False)
P = pd.DataFrame(rows); P.to_csv(f"{O}/probabilities.csv", index=False)

# ---------------- scenarios via BVAR generalized impulse responses ----------------
VAR = pd.concat([ret, np.log(mac["usd_broad"].fillna(mac["usd_real"])).diff().rename("usd"),
                 np.log(mac["brent"]).diff().rename("oil")], axis=1).loc["1995-01":].dropna()
Y = VAR.values; n, k = Y.shape; p = 2; lam, theta = 0.1, 0.3
s = Y.std(0)
X = np.column_stack([np.ones(n - p)] + [Y[p - l - 1:n - l - 1] for l in range(p)]); Yt = Y[p:]
B = []
for i in range(k):
    pv = [1e4] + [(lam / l) ** 2 * (s[i] / s[j]) ** 2 * (1 if i == j else theta ** 2) for l in range(1, p + 1) for j in range(k)]
    B.append(np.linalg.solve(X.T @ X + np.diag(s[i] ** 2 / np.array(pv)), X.T @ Yt[:, i]))
B = np.array(B); U = Yt - X @ B.T; Sig = np.cov(U.T)
A = [B[:, 1 + l * k: 1 + (l + 1) * k] for l in range(p)]
Phi = [np.eye(k)]
for hh in range(1, 12):
    Phi.append(sum(A[l] @ Phi[hh - l - 1] for l in range(p) if hh - l - 1 >= 0))
cols = list(VAR.columns)
scen = []
for name, var, size in [("Dollar +5%", "usd", np.log(1.05)), ("Brent -20%", "oil", np.log(0.80))]:
    j = cols.index(var)
    g0 = Sig[:, j] / Sig[j, j] * size           # generalized impulse: same-month co-movement
    cum = np.cumsum([Ph @ g0 for Ph in Phi], axis=0)
    for i, m in enumerate(METALS):
        for h in H:
            scen.append({"scenario": name, "metal": m, "h": h, "impact_pct": round((np.exp(cum[h - 1, i]) - 1) * 100, 2)})
SC_ = pd.DataFrame(scen); SC_.to_csv(f"{O}/scenarios.csv", index=False)

# merge into tracker JSON
jp = f"{O}/forecasts_ensemble.json"
d = json.load(open(jp))
d["version"] = 3
Pi = P.set_index(["metal", "h"])
for f in d["forecasts"]:
    r = Pi.loc[(f["metal"], f["horizon_months"])]
    f["p_up"] = round(float(r.p_up), 3); f["p_up10"] = round(float(r.p_up10), 3); f["p_down10"] = round(float(r.p_down10), 3)
d["scenarios"] = {"method": "Bayesian VAR generalized impulse response; % impact on price vs. baseline after h months",
                  "rows": SC_.to_dict(orient="records")}
json.dump(d, open(jp, "w"), indent=1)
print(S.groupby(["h", "event"])[["brier_stack", "brier_rw", "brier_climatology"]].mean().round(4).to_string())
print(P.pivot_table(index="metal", columns="h", values=["p_up10", "p_down10"]).round(2).to_string())
print(SC_.pivot_table(index="metal", columns=["scenario", "h"], values="impact_pct").to_string())
