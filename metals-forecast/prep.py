"""Build monthly metals prices + macro driver panel from World Bank Pink Sheet and FRED downloads.
usage: prep.py <dl_dir> <out_dir>
"""
import sys, numpy as np, pandas as pd

DL, OUT = sys.argv[1], sys.argv[2]
d = pd.read_excel(f"{DL}/pink.xlsx", "Monthly Prices", header=None)
names = d.iloc[4].tolist()
body = d.iloc[6:].copy()
body.index = pd.PeriodIndex([str(s).replace("M", "-") for s in body[0]], freq="M")
keys = ["Aluminum", "Iron ore", "Copper", "Lead", "Tin", "Nickel", "Zinc", "Gold", "Platinum", "Silver"]
px = {}
for i, n in enumerate(names):
    if isinstance(n, str):
        for k in keys:
            if n.strip().startswith(k):
                px[k] = pd.to_numeric(body[i], errors="coerce")
        if n.strip() == "Crude oil, Brent":
            brent = pd.to_numeric(body[i], errors="coerce")
px = pd.DataFrame(px)[keys]
px.to_csv(f"{OUT}/metals_monthly.csv")


def fred(s, how="mean"):
    f = pd.read_csv(f"{DL}/{s}.csv", na_values=".")
    f.columns = ["date", s]
    f["date"] = pd.to_datetime(f["date"])
    f = f.dropna()
    m = f.set_index("date")[s].resample("MS").agg(how)
    m.index = m.index.to_period("M")
    return m


macro = pd.DataFrame({
    "usd_real": fred("RBUSBIS"),        # BIS real broad USD, published ~mid next month
    "ust10": fred("DGS10"),
    "curve": fred("T10Y2Y"),
    "vix": fred("VIXCLS"),
    "indpro": fred("INDPRO"),           # published ~mid next month
    "usd_broad": fred("DTWEXBGS"),
})
macro["brent"] = brent
macro.to_csv(f"{OUT}/macro_monthly.csv")
print(px.tail(3).round(0).to_string())
print(macro.tail(4).round(2).to_string())
