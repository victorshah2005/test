#!/usr/bin/env python3
"""Convert the metals-forecast outputs into the tracker's fcst.json, scen.json and lme.json
(lme.json = last 130 trading days of LME cash, 3-month and stock from the cached Westmetall pages).

Run after metals-forecast/refresh.sh, then ./build.sh:
    python3 -I shipping-tracker/scripts/forecast_to_tracker.py
"""
import glob
import html
import json
import pathlib
import re
from datetime import datetime

root = pathlib.Path(__file__).resolve().parent.parent
src = json.loads((root.parent / 'metals-forecast' / 'forecasts_ensemble.json').read_text())

# filter-chip tags used by the page; other metals get their own lower-case tag
TAG = {'Aluminum': 'aluminium', 'Iron ore': 'iron', 'Steel (US HRC)': 'steel'}
tag = lambda m: TAG.get(m, m.lower())

fcst = []
for f in src['forecasts']:
    r = {k: v for k, v in f.items() if k != 'horizon_months'}
    r['horizon'] = f['horizon_months']
    r['tags'] = tag(f['metal'])
    fcst.append(r)

scen = [
    {**r, 'horizon': r['h'], 'tags': tag(r['metal']), 'key': f"{r['scenario']}|{r['metal']}|{r['h']}"}
    for r in src['scenarios']['rows']
]
for r in scen:
    del r['h']

for name, rows in (('fcst', fcst), ('scen', scen)):
    (root / 'src' / 'data' / f'{name}.json').write_text(json.dumps(rows, indent=0) + '\n')
    print(name, len(rows))

# LME daily cash / 3-month / stock from the cached Westmetall pages
NAME = {'Cu': 'Copper', 'Al': 'Aluminum', 'Ni': 'Nickel', 'Zn': 'Zinc', 'Pb': 'Lead', 'Sn': 'Tin'}
num = lambda s: float(s.replace(',', '')) if re.fullmatch(r'[\d,.]+', s) else None
lme = []
for sym, metal in NAME.items():
    seen = {}
    for f in glob.glob(str(root.parent / 'metals-forecast' / 'raw' / 'dl3' / 'wm' / f'{sym}_*.html')):
        for tr in re.findall(r'<tr>(.*?)</tr>', pathlib.Path(f).read_text(encoding='utf-8', errors='replace'), flags=re.S):
            td = [html.unescape(re.sub(r'<.*?>', '', x)).strip() for x in re.findall(r'<td[^>]*>(.*?)</td>', tr, flags=re.S)]
            if len(td) < 4:
                continue
            try:
                d = datetime.strptime(td[0], '%d. %B %Y').strftime('%Y-%m-%d')
            except ValueError:
                continue
            cash, m3, stock = num(td[1]), num(td[2]), num(td[3])
            if None not in (cash, m3, stock):
                seen[d] = {'metal': metal, 'date': d, 'cash': cash, 'three_month': m3, 'stock': stock, 'tags': tag(metal)}
    lme += [seen[d] for d in sorted(seen)[-130:]]
(root / 'src' / 'data' / 'lme.json').write_text(json.dumps(lme, indent=0) + '\n')
print('lme', len(lme))
