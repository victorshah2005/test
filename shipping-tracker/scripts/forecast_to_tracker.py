#!/usr/bin/env python3
"""Convert the metals-forecast outputs into the tracker's fcst.json, scen.json, lme.json, px.json, bt.json and hist.json.
lme.json = last 130 trading days of LME cash, 3-month and stock from the cached Westmetall pages.
px.json / bt.json = price history and past-forecast backtests from metals-forecast/chart_data.json.
fan.json = the full monthly forecast fan (1 to 24 months).
hist.json = the 6-hourly tracker history in src/history.jsonl (the scheduled refresh appends one line per run).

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
TAG2 = {'Aluminum': 'aluminium', 'Copper': 'copper', 'Iron ore': 'iron', 'Nickel': 'nickel', 'Steel (US HRC)': 'steel', 'Zinc': 'zinc'}
tag2 = lambda m: TAG2.get(m, '')
tag = lambda m: TAG.get(m, m.lower())

cd = json.loads((root.parent / 'metals-forecast' / 'chart_data.json').read_text())['metals']
fcst = []
for f in src['forecasts']:
    r = {k: v for k, v in f.items() if k != 'horizon_months'}
    r['unit'] = cd.get(f['metal'], {}).get('unit', '')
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

# px: last 60 monthly averages and 400 daily prices per metal; bt: past forecasts vs actuals (3 and 12 month horizons)
px, bt = [], []
for m, v in cd.items():
    px += [{'metal': m, 'tags': tag2(m), 'date': r['month'] + '-15', 'price': float(r['avg']), 'freq': 'm'} for r in v['monthly_history'][-60:]]
    px += [{'metal': m, 'tags': tag2(m), 'date': r['date'], 'price': round(float(r['price']), 2), 'freq': 'd'} for r in v['daily_history'][-400:]]
    base = {r['month']: float(r['avg']) for r in v['monthly_history']}
    for h, lst in v['backtest'].items():
        for r in lst:
            if r['origin'] < '2021-01' or r['origin'] not in base:
                continue
            bt.append({'metal': m, 'tags': tag2(m), 'h': int(h), 'origin': r['origin'], 'target': r['target_month'] + '-15', 'base': base[r['origin']],
                       'pred': r['forecast'], 'actual': r['actual'], 'lo80': r['lo80'], 'hi80': r['hi80']})
fan = []
for m, v in cd.items():
    ref = next((r for r in src['forecasts'] if r['metal'] == m), None)
    if not ref:
        continue
    pu = {r['horizon_months']: r.get('p_up') for r in src['forecasts'] if r['metal'] == m}
    for r in v['forecast']:
        if 'horizon_months' not in r:
            continue
        fan.append({'metal': m, 'tags': tag2(m), 'horizon': r['horizon_months'], 'target_month': r['target_month'], 'spot': ref['spot'], 'spot_date': ref['spot_date'],
                    'point': r['point'], 'lo80': r['lo80'], 'hi80': r['hi80'], 'lo95': r['lo95'], 'hi95': r['hi95'], 'p_up': pu.get(r['horizon_months']), 'unit': v['unit'],
                    'vol_level': ref.get('vol_level'), 'vol_annual_pct': ref.get('vol_annual_pct'), 'vol_percentile_since_2010': ref.get('vol_percentile_since_2010')})
hist = []
for line in (root / 'src' / 'history.jsonl').read_text().splitlines():
    d = json.loads(line)
    ts = d['ts'] if len(d['ts']) > 17 else d['ts'][:-1] + ':00Z'
    hist += [{'ts': ts, 'kind': 'ships', 'series': k, 'value': v, 'tags': ''} for k, v in d['areas'].items()]
    hist += [{'ts': ts, 'kind': 'stock', 'series': k, 'value': v, 'tags': ''} for k, v in d['stocks'].items()]
    hist += [{'ts': ts, 'kind': 'price', 'series': k, 'value': float(str(v).replace(',', '')), 'tags': ''} for k, v in d['markets'].items()]
for name, rows in (('px', px), ('bt', bt), ('fan', fan), ('hist', hist)):
    (root / 'src' / 'data' / f'{name}.json').write_text(json.dumps(rows, separators=(',', ':')) + '\n')
    print(name, len(rows))
