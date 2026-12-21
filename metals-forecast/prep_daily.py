"""Parse daily LME (Westmetall) and futures (Yahoo) downloads into CSVs.
usage: prep_daily.py <wm_dir> <yf_dir> <out_dir>
"""
import sys, re, os, json, glob
import pandas as pd, numpy as np

WM, YF, OUT = sys.argv[1:4]
NAME = {"Cu": "Copper", "Al": "Aluminum", "Ni": "Nickel", "Zn": "Zinc", "Pb": "Lead", "Sn": "Tin"}
rows = []
for f in sorted(glob.glob(f"{WM}/*.html")):
    sym = os.path.basename(f).split("_")[0]
    h = open(f, encoding="utf-8", errors="replace").read()
    for tr in re.findall(r"<tr>(.*?)</tr>", h, flags=re.S):
        tds = [re.sub(r"<.*?>", "", x).strip() for x in re.findall(r"<td[^>]*>(.*?)</td>", tr, flags=re.S)]
        if len(tds) < 4:
            continue
        try:
            d = pd.to_datetime(tds[0], format="%d. %B %Y")
        except Exception:
            continue
        num = lambda s: float(s.replace(",", "")) if re.match(r"^[\d,\.]+$", s) else np.nan
        rows.append((NAME[sym], d, num(tds[1]), num(tds[2]), num(tds[3])))
lme = pd.DataFrame(rows, columns=["metal", "date", "cash", "m3", "stock"]).drop_duplicates(["metal", "date"]).sort_values(["metal", "date"])
lme.to_csv(f"{OUT}/lme_daily.csv", index=False)
print(lme.groupby("metal").agg(start=("date", "min"), end=("date", "max"), n=("cash", "count"), stock_n=("stock", "count")))

fut = {}
for f in glob.glob(f"{YF}/*.json"):
    s = os.path.basename(f)[:-5]
    try:
        j = json.load(open(f))["chart"]["result"][0]
    except Exception:
        print("skipping unreadable", f); continue
    ts = pd.to_datetime(j["timestamp"], unit="s").normalize()
    c = j["indicators"]["quote"][0]["close"]
    fut[s] = pd.Series(c, index=ts, dtype=float).groupby(level=0).last()
fut = pd.DataFrame(fut).sort_index()
fut.index.name = "date"
fut.to_csv(f"{OUT}/futures_daily.csv")
print(fut.apply(lambda s: (s.first_valid_index(), s.last_valid_index(), s.count())).T)
