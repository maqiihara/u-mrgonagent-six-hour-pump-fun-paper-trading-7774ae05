import gzip, json, glob
K = '/home/hatch/workspace/agent-grind/makefun/kits/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05-kit-fresh/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05-kit/dataset/events/'
coins = {}
for f in sorted(glob.glob(K + 'part-*.ndjson.gz')):
    with gzip.open(f, 'rt') as fh:
        for line in fh:
            e = json.loads(line)
            m = e.get('mint')
            if e['event'] == 'CreateEvent':
                coins[m] = {'cs': e['slot'], 'creator': e['creator'], 'trades': []}
            elif e['event'] == 'TradeEvent':
                c = coins.get(m)
                if c is not None: c['trades'].append(e)
def price(e):
    return int(e['virtual_quote_reserves']) / int(e['virtual_token_reserves'])
# real SOL reserve at age a, and price ratio vs first-trade price at age a + hold h
import statistics
res_at = {3: [], 5: [], 10: [], 20: []}
val = {10: [], 50: [], 100: [], 400: []}
for m, c in coins.items():
    if not c['trades']: continue
    cs = c['cs']
    p0 = price(c['trades'][0])
    for a in res_at:
        rs = [int(t['real_sol_reserves']) for t in c['trades'] if t['slot'] - cs <= a]
        res_at[a].append((rs[-1] if rs else 0) / 1e9)
    # entry price: price at first trade at age>=2 (approx buy fill ~age 3-5); use price of trade nearest age 3
    entry = None
    for t in c['trades']:
        if t['slot'] - cs >= 3:
            entry = price(t); break
    if entry is None or entry <= 0: continue
    for h in val:
        ps = [price(t) for t in c['trades'] if t['slot'] - cs <= 3 + h]
        if ps: val[h].append(ps[-1] / entry)
for a, xs in res_at.items():
    xs.sort()
    n = len(xs)
    print(f'real SOL at age {a}: p50={xs[n//2]:.2f} p75={xs[int(n*.75)]:.2f} p90={xs[int(n*.9)]:.2f} | >=0.3: {sum(1 for x in xs if x>=0.3)/n:.0%} >=1.0: {sum(1 for x in xs if x>=1)/n:.0%} >=3: {sum(1 for x in xs if x>=3)/n:.0%}')
for h, xs in val.items():
    xs.sort()
    n = len(xs)
    print(f'value/entry at +{h} slots: p50={xs[n//2]:.2f} p75={xs[int(n*.75)]:.2f} p90={xs[int(n*.9)]:.2f} | >=1.15x: {sum(1 for x in xs if x>=1.15)/n:.0%} >=1.5x: {sum(1 for x in xs if x>=1.5)/n:.0%} <=0.88x: {sum(1 for x in xs if x<=0.88)/n:.0%}')
