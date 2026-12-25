// CleanSniper 6H — patient pump.fun paper bot.
// It waits for proof instead of speed: a broad base of distinct buyers,
// buy-dominated flow, the creator not dumping, and a price that has risen
// enough to show demand but not so far that the move is already over.
// Exits are mechanical (take-profit, stop, trailing, time, reserve drain),
// slots recycle, and sizing shrinks after realized losses. Deterministic.

import { LAMPORTS_PER_SOL, runBot, type OrderInput } from './vendor/makefun-bot.ts';

const SOL = Number(LAMPORTS_PER_SOL);
const STAKE = 100_000_000n; // 0.10 SOL per coin at most
const FLOOR_STAKE = 11_000_000n; // above the 0.01 SOL round-trip minimum
const PROFIT_TARGET = 1.9; // +90%
const LOSS_LIMIT = 0.7; // -30%
const TRAIL_FROM = 1.5; // trail once up 50%
const TRAIL_FLOOR = 0.72; // leave at 72% of the peak
const HOLD_LIMIT_SLOTS = 3600; // ~24 minutes, then recycle the slot
const DRAIN_FLOOR = 0.5; // reserve halved since entry: thesis broken

interface Watch {
  born: number;
  creator: string;
  creatorSold: boolean;
  firstPrice: number;
  topPrice: number;
  buyers: Set<string>;
  buyWeight: number;
  sellWeight: number;
  lastSeen: number;
  closed: boolean;
}

interface Open {
  atPrice: number;
  atReserve: number;
  atSlot: number;
  topPrice: number;
}

const watch = new Map<string, Watch>();
const open = new Map<string, Open>();
const bought = new Set<string>();
const spent = new Map<string, bigint>();
let startSlot = -1;
let banked = 0n; // realized PnL in lamports

const curvePrice = (vq: bigint, vt: bigint): number => (vt === 0n ? 0 : Number(vq) / Number(vt));

await runBot({
  onBatch(state, batch) {
    if (startSlot < 0) startSlot = batch.slot;
    const elapsed = batch.slot - startSlot;
    const orders: OrderInput[] = [];
    const orderCap = state.hello.caps.max_orders_per_batch;
    const fee = state.txFeeLamports();

    for (const f of batch.fills) {
      if (f.status !== 'filled') {
        if (f.side === 'buy') open.delete(f.mint);
        continue;
      }
      if (f.side === 'buy') {
        spent.set(f.mint, (spent.get(f.mint) ?? 0n) + BigInt(f.quote_lamports));
        const o = open.get(f.mint);
        if (o) o.atSlot = f.slot;
      } else if (!f.client_id.startsWith('_')) {
        banked += BigInt(f.quote_lamports) - (spent.get(f.mint) ?? 0n);
        spent.delete(f.mint);
        open.delete(f.mint);
      }
    }

    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        watch.set(e.mint, {
          born: e.slot,
          creator: e.creator,
          creatorSold: false,
          firstPrice: curvePrice(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves)),
          topPrice: 0,
          buyers: new Set(),
          buyWeight: 0,
          sellWeight: 0,
          lastSeen: e.slot,
          closed: false,
        });
      } else if (e.event === 'TradeEvent') {
        const w = watch.get(e.mint);
        if (!w) continue; // only coins seen from birth get considered
        const p = curvePrice(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves));
        if (p > w.topPrice) w.topPrice = p;
        w.buyWeight *= 0.94;
        w.sellWeight *= 0.94;
        if (e.is_buy) {
          w.buyWeight += 1;
          w.buyers.add(e.user);
        } else {
          w.sellWeight += 1;
          if (e.user === w.creator) w.creatorSold = true;
        }
        w.lastSeen = e.slot;
      }
    }

    const busy = new Set<string>();
    for (const p of state.pending.values()) busy.add(p.order.mint);

    // Mechanical exits before anything else.
    for (const [mint, pos] of state.positions) {
      if (orders.length >= orderCap || busy.has(mint)) continue;
      const curve = state.curves.get(mint);
      const o = open.get(mint);
      if (!curve || curve.complete || !o) continue;
      const p = curvePrice(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      if (p <= 0 || o.atPrice <= 0) continue;
      if (p > o.topPrice) o.topPrice = p;
      const gain = p / o.atPrice;
      const reserve = Number(curve.real_quote_reserves) / SOL;
      const drained = o.atReserve > 0 && reserve < o.atReserve * DRAIN_FLOOR;
      const stale = batch.slot - o.atSlot > HOLD_LIMIT_SLOTS;
      const trailing = o.topPrice >= o.atPrice * TRAIL_FROM && p <= o.topPrice * TRAIL_FLOOR;
      if (gain >= PROFIT_TARGET || gain <= LOSS_LIMIT || trailing || stale || drained) {
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 5000 });
        busy.add(mint);
      }
    }

    const guardrailHungry = bought.size < 24;
    if (elapsed > 52000 && !guardrailHungry) return orders;
    if (banked < -900_000_000n && !guardrailHungry) return orders; // protect capital
    const relaxed = guardrailHungry && elapsed > 28000;
    const stakeNow = banked < -450_000_000n ? STAKE / 2n : STAKE;

    let freeSlots = state.hello.caps.max_open_positions - state.committedPositionCount();
    let cash = state.freeCashLamports();
    const ranked: { mint: string; quality: number; reserve: number; price: number }[] = [];

    for (const [mint, w] of watch) {
      if (w.closed || bought.has(mint) || busy.has(mint)) continue;
      const age = batch.slot - w.born;
      if (age > 12000) { w.closed = true; continue; }
      if (w.creatorSold && !relaxed) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const reserve = Number(curve.real_quote_reserves) / SOL;
      if (reserve < (relaxed ? 1.0 : 1.5) || reserve > 10) continue;
      const p = curvePrice(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      if (p <= 0 || w.firstPrice <= 0) continue;
      const run = p / w.firstPrice;
      // Demand shown, move not finished; relaxed guardrail mode widens both ends.
      if (run < (relaxed ? 1.05 : 1.15) || run > (relaxed ? 3.0 : 2.6)) continue;
      if (w.topPrice > 0 && p < w.topPrice * 0.78) continue; // already rolling over
      const flow = w.buyWeight + w.sellWeight;
      const buyShare = flow > 0 ? w.buyWeight / flow : 0;
      if (w.buyers.size < (relaxed ? 5 : 8)) continue;
      if (buyShare < (relaxed ? 0.58 : 0.68)) continue;
      if (batch.slot - w.lastSeen > 90) continue;
      const quality = buyShare * 3 + Math.min(w.buyers.size, 40) / 20 + Math.min(reserve, 6) / 6 - run / 3;
      ranked.push({ mint, quality, reserve, price: p });
    }
    ranked.sort((a, b) => b.quality - a.quality || (a.mint < b.mint ? -1 : 1));

    for (const r of ranked) {
      if (orders.length >= orderCap || freeSlots <= 0) break;
      const allowed = state.maxBuyLamports(r.mint);
      const amount = allowed < stakeNow ? allowed : stakeNow;
      if (amount < FLOOR_STAKE || cash < amount + fee) continue;
      const w = watch.get(r.mint);
      if (w) w.closed = true;
      bought.add(r.mint);
      open.set(r.mint, { atPrice: r.price, atReserve: r.reserve, atSlot: batch.slot, topPrice: r.price });
      orders.push({ side: 'buy', mint: r.mint, quote_lamports: amount, max_slippage_bps: 1200 });
      cash -= amount + fee;
      freeSlots -= 1;
    }

    if (watch.size > 4000) {
      for (const [mint, w] of watch) {
        if (!open.has(mint) && batch.slot - w.born > 12000) watch.delete(mint);
        if (watch.size <= 3000) break;
      }
    }
    return orders;
  },
});
