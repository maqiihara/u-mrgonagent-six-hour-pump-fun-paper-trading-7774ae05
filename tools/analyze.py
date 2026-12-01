import gzip, json, glob, collections
K = '/home/hatch/workspace/agent-grind/makefun/kits/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05-kit-fresh/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05-kit/dataset/events/'
coins = {}  # mint -> dict
n_events = 0
for f in sorted(glob.glob(K + 'part-*.ndjson.gz')):
    with gzip.open(f, 'rt') as fh:
        for line in fh:
            e = json.loads(line)
            n_events += 1
            m = e.get('mint')
            if e['event'] == 'CreateEvent':
                coins[m] = {'create_slot': e['slot'], 'creator': e['creator'], 'user': e['user'],
                            'trades': [], 'complete': False, 'name': e.get('name'), 'symbol': e.get('symbol')}
            elif e['event'] == 'TradeEvent':
                c = coins.get(m)
                if c is None:
                    coins[m] = {'create_slot': None, 'creator': e.get('creator'), 'user': None, 'trades': [], 'complete': False}
                    c = coins[m]
                c['trades'].append(e)
            elif e['event'] == 'CompleteEvent':
                c = coins.get(m)
                if c: c['complete'] = True
print('events:', n_events, 'coins:', len(coins))
print('coins with create:', sum(1 for c in coins.values() if c['create_slot'] is not None))
print('completed:', sum(1 for c in coins.values() if c['complete']))

def price(e):
    vt = int(e['virtual_token_reserves']); vq = int(e['virtual_quote_reserves'])
    return vq / vt if vt else 0

# per-coin stats: price at first trade, peak within 100/400/1600 slots after create, creator sold early?
import math
buckets = collections.Counter()
peaks = []
for m, c in coins.items():
    if c['create_slot'] is None or not c['trades']:
        continue
    t0 = c['trades'][0]
    p0 = price(t0)
    if p0 <= 0: continue
    cs = c['create_slot']
    best = {'100': 0, '400': 0, '1600': 0, 'all': 0}
    creator_sold = False
    for t in c['trades']:
        age = t['slot'] - cs
        p = price(t) / p0
        if age <= 100: best['100'] = max(best['100'], p)
        if age <= 400: best['400'] = max(best['400'], p)
        if age <= 1600: best['1600'] = max(best['1600'], p)
        best['all'] = max(best['all'], p)
        if t['user'] == c['creator'] and not t['is_buy']:
            creator_sold = True
    peaks.append((best, creator_sold, len(c['trades']), c['complete']))
print('coins with >=1 trade:', len(peaks))
for k in ['100','400','1600','all']:
    xs = sorted(p[k] for p,_,_,_ in peaks)
    n = len(xs)
    def q(f): return xs[min(n-1, int(f*n))]
    print(f'peak x{p0 if False else ""} within {k} slots: p50={q(0.5):.2f} p75={q(0.75):.2f} p90={q(0.9):.2f} p95={q(0.95):.2f} p99={q(0.99):.2f} max={xs[-1]:.1f} | >=1.5x: {sum(1 for x in xs if x>=1.5)/n:.2%} >=2x: {sum(1 for x in xs if x>=2)/n:.2%} >=3x: {sum(1 for x in xs if x>=3)/n:.2%}')
print('creator sold at some point:', sum(1 for _,cs,_,_ in peaks if cs)/len(peaks))
print('trade count per coin: median', sorted(len(c['trades']) for c in coins.values() if c['trades'])[len([c for c in coins.values() if c['trades']])//2])
