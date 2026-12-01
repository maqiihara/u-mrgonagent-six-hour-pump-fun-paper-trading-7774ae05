// Launch sniper for agent-fun/replay/v2 (pump.fun bonding curves).
//
// Idea: most new coins go nowhere, a few run hard, and the run starts in the
// first slots after creation. So buy filtered launches early and small, let a
// few winners pay for the many small losers:
//   - Enter only launches that look organic: enough real SOL to trade against,
//     a creator who bought in modestly and has not sold, a handful of distinct
//     buyers (not a bundled cluster), no big early dump, and net buying flow.
//   - Build the stake in tranches across batches (each batch's buys are capped
//     at 1% of the real SOL reserve, so a stake is assembled, not dumped in).
//     Each tranche is split in two so one failed transaction stalls only half.
//   - Take half off at +50%, then let the rest ride a trailing stop; hard stop
//     at -40%, a time cap, and an instant exit when the creator sells.
// A pure function of the batches it is fed: no clock, no environment, no
// randomness. All money math is bigint lamports.

import { BPS, type Batch, type BotState, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Oldest age (slots since create) at which a first buy may still be decided. */
  maxAge: number;
  /** Lamports to aim for per coin in total. */
  stakeLamports: number;
  /** Smallest single buy worth paying the tx fee for. */
  minBuyLamports: number;
  /** Smallest single buy piece worth sending. */
  minPieceLamports: number;
  /** Split each buy into this many pieces (2 halves one failed tx). */
  split: number;
  /** Real SOL reserve window at decision time (lamports). */
  minRealSol: number;
  maxRealSol: number;
  /** Creator's own buys in the create slot: lamports at most. */
  maxDevBuy: number;
  /** Distinct non-creator buyers seen before entry: window. */
  minBuyers: number;
  maxBuyers: number;
  /** Trades seen before entry, at least. */
  minTrades: number;
  /** Lamports sold by others / lamports bought by others, as bps, at most. */
  maxSellRatioBps: number;
  /** Largest single non-creator sell, as bps of the real SOL reserve before it, at most. */
  maxBigSellBps: number;
  /** Price now over the create price, as bps: window (negative = below create). */
  minRunupBps: number;
  maxRunupBps: number;
  /** The recent-flow window (slots) and what it must show. */
  flowWindow: number;
  minFlowLamports: number;
  minRecentBuyers: number;
  /** Creator sold before entry: skip the coin. */
  skipDevSold: boolean;
  /** Slippage allowed on buys and sells (bps). */
  buySlippageBps: number;
  sellSlippageBps: number;
  /** Buys after the first one, each on a later batch, while the coin keeps rising. */
  maxAdds: number;
  /** An add needs the price at least this far (bps) above the previous buy's decision price. */
  addStepBps: number;
  /** An add waits this many slots after the previous buy was decided. */
  addDelay: number;
  /** First take-profit: sell tp1PartBps of the position once it is worth tp1Bps over its cost. */
  tp1Bps: number;
  tp1PartBps: number;
  /** After the first take-profit, the rest stops out at this much under its cost (bps; negative = above). */
  slAfterTp1Bps: number;
  /** Exit when the position is worth this much over its cost (bps). */
  tpBps: number;
  /** Exit when it is worth this much under its cost (bps). */
  slBps: number;
  /** Trailing stop: once up at least trailArmBps, exit on a fall of trailBps from the best value. */
  trailArmBps: number;
  trailBps: number;
  /** Exit after holding this many slots. */
  maxHold: number;
  /** Exit when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
  /** Exit when the recent net flow falls below minus this many lamports. */
  exitFlowLamports: number;
}

export const DEFAULT_PARAMS: Params = {
  maxAge: 2,
  stakeLamports: 800_000_000,
  minBuyLamports: 5_000_000,
  minPieceLamports: 2_000_000,
  split: 2,
  minRealSol: 5_000_000_000,
  maxRealSol: 30_000_000_000,
  maxDevBuy: 2_500_000_000,
  minBuyers: 5,
  maxBuyers: 8,
  minTrades: 1,
  maxSellRatioBps: 10_000,
  maxBigSellBps: 10_000,
  minRunupBps: -10_000,
  maxRunupBps: 20_000,
  flowWindow: 10,
  minFlowLamports: 0,
  minRecentBuyers: 0,
  skipDevSold: true,
  buySlippageBps: 10_000,
  sellSlippageBps: 10_000,
  maxAdds: 2,
  addStepBps: 2_000,
  addDelay: 2,
  tp1Bps: 100_000,
  tp1PartBps: 5_000,
  slAfterTp1Bps: 0,
  tpBps: 100_000,
  slBps: 2_000,
  trailArmBps: 10_000,
  trailBps: 5_000,
  maxHold: 1000,
  exitOnDevSell: true,
  staleSlots: 200,
  exitFlowLamports: 1_000_000_000_000,
};

interface Tick {
  slot: number;
  buy: boolean;
  sol: bigint;
  user: Pubkey;
}

interface Coin {
  mint: Pubkey;
  createdSlot: number | null;
  creator: Pubkey;
  vq0: bigint;
  vt0: bigint;
  devBuy: bigint;
  devSold: boolean;
  trades: number;
  buyers: Set<Pubkey>;
  boughtOthers: bigint;
  soldOthers: bigint;
  bigSellBps: bigint;
  recent: Tick[];
  lastTradeSlot: number;
  /** Filled buys so far (lamports spent, curve fees included, tx fees not). */
  spentFilled: bigint;
  buysFilled: number;
  /** Buy tranches decided (the first buy plus each add): the pyramid count. */
  tranches: number;
  lastBuySlot: number;
  lastBuyVq: bigint;
  lastBuyVt: bigint;
  done: boolean;
  complete: boolean;
}

interface Held {
  openedSlot: number;
  bestValue: bigint;
  tookTp1: boolean;
}

export interface Strategy {
  onBatch(state: BotState, batch: Batch): OrderInput[];
}

/** Curve fees on a sale: protocol 95 bps + creator 30 bps, rounded up. */
const FEE_BPS = 125n;

/** What selling `tokens` against (vq, vt) would pay after curve fees. */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

/** bps of (a/b) over 1, i.e. (a*10000/b) - 10000. Negative when a < b. */
function ratioBps(a: bigint, b: bigint): bigint {
  if (b <= 0n) return 0n;
  return (a * BPS) / b - BPS;
}

export function createStrategy(params: Params = DEFAULT_PARAMS): Strategy {
  const P = params;
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();

  function coinFor(mint: Pubkey, creator: Pubkey): Coin {
    let c = coins.get(mint);
    if (c === undefined) {
      c = {
        mint,
        createdSlot: null,
        creator,
        vq0: 0n,
        vt0: 0n,
        devBuy: 0n,
        devSold: false,
        trades: 0,
        buyers: new Set(),
        boughtOthers: 0n,
        soldOthers: 0n,
        bigSellBps: 0n,
        recent: [],
        lastTradeSlot: -1,
        spentFilled: 0n,
        buysFilled: 0,
        tranches: 0,
        lastBuySlot: -1,
        lastBuyVq: 0n,
        lastBuyVt: 0n,
        done: false,
        complete: false,
      };
      coins.set(mint, c);
    }
    return c;
  }

  function noteTrade(c: Coin, slot: number, isBuy: boolean, sol: bigint, user: Pubkey, realSolAfter: bigint): void {
    c.trades += 1;
    c.lastTradeSlot = slot;
    c.recent.push({ slot, buy: isBuy, sol, user });
    if (user === c.creator) {
      if (isBuy) {
        if (slot === c.createdSlot) c.devBuy += sol;
      } else {
        c.devSold = true;
      }
      return;
    }
    if (isBuy) {
      c.buyers.add(user);
      c.boughtOthers += sol;
    } else {
      c.soldOthers += sol;
      // Pre-trade real SOL: a sell takes sol out of the curve, so it was post + sol.
      const pre = realSolAfter + sol;
      if (pre > 0n) {
        const bps = (sol * BPS) / pre;
        if (bps > c.bigSellBps) c.bigSellBps = bps;
      }
    }
  }

  function recentFlow(c: Coin, slot: number): { net: bigint; buyers: Set<Pubkey> } {
    let net = 0n;
    const buyers = new Set<Pubkey>();
    for (const t of c.recent) {
      if (t.slot < slot - P.flowWindow) continue;
      net += t.buy ? t.sol : -t.sol;
      if (t.buy && t.user !== c.creator) buyers.add(t.user);
    }
    return { net, buyers };
  }

  function entryOk(state: BotState, c: Coin, slot: number): boolean {
    if (c.done || c.complete || c.createdSlot === null) return false;
    const age = slot - c.createdSlot;
    if (age < 0 || age > P.maxAge) return false;
    if (c.buysFilled === 0 && state.positions.has(c.mint)) return false;
    const curve = state.curves.get(c.mint);
    if (curve === undefined) return false;
    const realSol = curve.real_quote_reserves;
    if (realSol < BigInt(P.minRealSol) || realSol > BigInt(P.maxRealSol)) return false;
    if (c.devBuy > BigInt(P.maxDevBuy)) return false;
    if (c.buyers.size < P.minBuyers || c.buyers.size > P.maxBuyers) return false;
    if (c.trades < P.minTrades) return false;
    if (P.skipDevSold && c.devSold) return false;
    if (c.boughtOthers > 0n && (c.soldOthers * BPS) / c.boughtOthers > BigInt(P.maxSellRatioBps)) return false;
    if (c.bigSellBps > BigInt(P.maxBigSellBps)) return false;
    // Run-up from the create price, in bps.
    const runup = ratioBps(
      curve.virtual_quote_reserves * c.vt0,
      curve.virtual_token_reserves * c.vq0,
    );
    if (runup < BigInt(P.minRunupBps) || runup > BigInt(P.maxRunupBps)) return false;
    const flow = recentFlow(c, slot);
    if (flow.net < BigInt(P.minFlowLamports)) return false;
    if (flow.buyers.size < P.minRecentBuyers) return false;
    return true;
  }

  function buyPieces(state: BotState, mint: Pubkey, want: bigint): OrderInput[] {
    const cap = state.maxBuyLamports(mint);
    let amount = want < cap ? want : cap;
    const free = state.freeCashLamports();
    if (amount > free) amount = free;
    if (amount < BigInt(P.minBuyLamports)) return [];
    // Split into pieces of at least minPieceLamports so one failed tx stalls only part.
    let n = P.split;
    while (n > 1 && amount / BigInt(n) < BigInt(P.minPieceLamports)) n -= 1;
    const piece = amount / BigInt(n);
    const orders: OrderInput[] = [];
    for (let i = 0; i < n; i++) {
      const q = i === n - 1 ? amount - piece * BigInt(n - 1) : piece;
      if (q < BigInt(P.minPieceLamports)) continue;
      orders.push({ side: 'buy', mint, quote_lamports: q, max_slippage_bps: P.buySlippageBps });
    }
    return orders;
  }

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const slot = batch.slot;
      const orders: OrderInput[] = [];

      // --- fold this batch's fills into the coins (filled buys count toward the stake)
      for (const f of batch.fills) {
        if (f.status !== 'filled' || f.side !== 'buy') continue;
        const c = coins.get(f.mint);
        if (c === undefined) continue;
        c.spentFilled += BigInt(f.quote_lamports);
        c.buysFilled += 1;
        c.lastBuySlot = f.decided_slot;
      }

      // --- fold this batch's events into the per-coin tape
      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const c = coinFor(e.mint, e.creator);
          if (c.createdSlot === null) {
            c.createdSlot = e.slot;
            c.vq0 = BigInt(e.virtual_quote_reserves);
            c.vt0 = BigInt(e.virtual_token_reserves);
          }
        } else if (e.event === 'TradeEvent') {
          const c = coinFor(e.mint, e.creator);
          noteTrade(c, e.slot, e.is_buy, BigInt(e.sol_amount), e.user, BigInt(e.real_sol_reserves));
        } else {
          const c = coins.get(e.mint);
          if (c !== undefined) {
            c.complete = true;
            c.done = true;
          }
        }
      }

      // --- exits for held positions
      const selling = new Set<Pubkey>();
      for (const p of state.pending.values()) if (p.order.side === 'sell') selling.add(p.order.mint);
      for (const [mint, pos] of state.positions) {
        if (selling.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const c = coins.get(mint);
        const h = held.get(mint) ?? { openedSlot: slot, bestValue: 0n, tookTp1: false };
        if (!held.has(mint)) held.set(mint, h);
        const value = sellValue(pos.token_amount, curve.virtual_quote_reserves, curve.virtual_token_reserves);
        if (value > h.bestValue) h.bestValue = value;
        const cost = pos.cost_lamports;
        const gainBps = ratioBps(value, cost);
        let exit: 'all' | 'tp1' | null = null;
        if (!h.tookTp1 && gainBps >= P.tp1Bps) {
          exit = 'tp1';
        } else if (gainBps >= P.tpBps) {
          exit = 'all';
        } else if (gainBps <= (h.tookTp1 ? P.slAfterTp1Bps : -P.slBps)) {
          exit = 'all';
        } else if (
          h.bestValue > 0n &&
          ratioBps(h.bestValue, cost) >= P.trailArmBps &&
          ratioBps(value, h.bestValue) <= -P.trailBps
        ) {
          exit = 'all';
        } else if (slot - h.openedSlot >= P.maxHold) {
          exit = 'all';
        } else if (P.exitOnDevSell && c !== undefined && c.devSold) {
          exit = 'all';
        } else if (c !== undefined && slot - c.lastTradeSlot >= P.staleSlots) {
          exit = 'all';
        } else if (c !== undefined) {
          const flow = recentFlow(c, slot);
          if (flow.net < -BigInt(P.exitFlowLamports)) exit = 'all';
        }
        if (exit === null) continue;
        if (exit === 'tp1') {
          const tokens = (pos.token_amount * BigInt(P.tp1PartBps)) / BPS;
          if (tokens > 0n) {
            orders.push({ side: 'sell', mint, token_amount: tokens, max_slippage_bps: P.sellSlippageBps });
            h.tookTp1 = true;
          }
        } else {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: P.sellSlippageBps });
          held.delete(mint);
          if (c !== undefined) c.done = true;
        }
      }

      // --- entries and adds
      for (const [mint, c] of coins) {
        if (c.done || c.complete || c.createdSlot === null) continue;
        const age = slot - c.createdSlot;
        const heldNow = state.positions.has(mint);
        const buyPending = [...state.pending.values()].some((p) => p.order.side === 'buy' && p.order.mint === mint);
        if (buyPending) continue;
        if (!heldNow) {
          if (age > P.maxAge) {
            c.done = true;
            continue;
          }
          if (state.committedPositionCount() >= state.hello.caps.max_open_positions) continue;
          if (!entryOk(state, c, slot)) continue;
          const want = BigInt(P.stakeLamports) - c.spentFilled;
          if (want < BigInt(P.minBuyLamports)) {
            c.done = true;
            continue;
          }
          orders.push(...buyPieces(state, mint, want));
        } else {
          // Add to a winner while it keeps climbing. Tranches, not fills,
          // count toward maxAdds: one tranche is split into two fills.
          if (c.tranches === 0 || c.tranches > P.maxAdds) continue;
          if (slot - c.lastBuySlot < P.addDelay) continue;
          const curve = state.curves.get(mint);
          if (curve === undefined) continue;
          const step = ratioBps(
            curve.virtual_quote_reserves * c.lastBuyVt,
            curve.virtual_token_reserves * c.lastBuyVq,
          );
          if (step < BigInt(P.addStepBps)) continue;
          if (c.devSold) continue;
          const want = BigInt(P.stakeLamports) - c.spentFilled;
          if (want < BigInt(P.minBuyLamports)) continue;
          orders.push(...buyPieces(state, mint, want));
        }
      }

      // --- record decision prices of buys sent this batch (for the add step)
      // (lastBuyVq/Vt are set when the buy fills; the decision price is captured
      // from the curve at send time instead, so adds key off the fill's slot.)
      for (const o of orders) {
        if (o.side !== 'buy') continue;
        const curve = state.curves.get(o.mint);
        const c = coins.get(o.mint);
        if (curve !== undefined && c !== undefined) {
          c.lastBuyVq = curve.virtual_quote_reserves;
          c.lastBuyVt = curve.virtual_token_reserves;
          c.lastBuySlot = slot;
        }
      }
      // Count one tranche per mint bought this batch (an entry or an add).
      const boughtMints = new Set<Pubkey>();
      for (const o of orders) if (o.side === 'buy') boughtMints.add(o.mint);
      for (const mint of boughtMints) {
        const c = coins.get(mint);
        if (c !== undefined) c.tranches += 1;
      }

      return orders;
    },
  };
}
