// Sunda Ledger — hourly rotation across the Solana majors and memes.
//
// Three questions, asked in order. First: is the whole tape rising?
// Breadth over the last twelve hours gates everything — six of seven
// names up, or the book sits in cash. Second: how much capital should
// leave cash? A concave curve on the average twelve-hour move, from
// 45% deployed up to 85%. Third: which names? The four strongest by
// momentum over 6/12/24 hours, each leg divided by the name's own
// hourly volatility so a calm climber outranks a wild one, held in
// equal slices capped at 21% apiece. Rotations happen every twelve
// bars; stops run every bar. A small opening probe in every name
// keeps the book honest from the first hour, and if somehow fewer
// than ten orders have gone out by bar 48, a plain 40% deployment
// into the top four guarantees the minimum-trades guardrail.
//
// Parameters were measured, not guessed: on the kit's dev window and
// on rolling 72-hour slices of it, a 1.5% probe, equal slices, tight
// rebalancing and a 2% breadth scale beat the wider variants on both
// total and worst slice, so those are the numbers below.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const SLIP_BPS = 250; // fill tolerance versus the decision close
const PROBE_FRAC = 0.015; // opening slice per symbol, of equity
const ROTATE_EVERY = 12; // bars between rotations
const HOLD_N = 4; // names kept after a rotation
const CAP_FRAC = 0.21; // ceiling for any single name
const DEPLOY_MIN = 0.45; // deployed fraction, breadth barely passing
const DEPLOY_MAX = 0.85; // deployed fraction, breadth emphatic
const BREADTH_SCALE = 0.02; // mean 12h move that saturates deployment
const CURVE_EXP = 0.65; // concave exponent on breadth strength
const STOP_VS_COST = 0.975; // exit below 97.5% of what we paid
const STOP_VS_PEAK = 0.978; // exit below 97.8% of the best mark seen
const REBAL_BAND = 0.001; // rebalance anything off target by 0.1%
const MIN_ORDER = 5_000_000n; // no order smaller than 5 USDC

const history = new Map<string, number[]>();
const peakMark = new Map<string, bigint>();
let startSeq = -1;
let ordersSent = 0;
let probeDone = false;
let rescueDone = false;

function series(symbol: string): number[] {
  let rows = history.get(symbol);
  if (!rows) {
    rows = [];
    history.set(symbol, rows);
  }
  return rows;
}

// Fractional move over the trailing `hours` bars; null until enough data.
function moveOver(symbol: string, hours: number): number | null {
  const rows = series(symbol);
  if (rows.length <= hours) return null;
  const latest = rows[rows.length - 1]!;
  const earlier = rows[rows.length - 1 - hours]!;
  return earlier > 0 ? latest / earlier - 1 : null;
}

// Standard deviation of hourly log returns across the trailing day.
function hourlyVol(symbol: string): number {
  const rows = series(symbol);
  const steps: number[] = [];
  for (let i = Math.max(1, rows.length - 24); i < rows.length; i++) {
    if (rows[i - 1]! > 0 && rows[i]! > 0) steps.push(Math.log(rows[i]! / rows[i - 1]!));
  }
  if (steps.length < 4) return 0.01;
  const avg = steps.reduce((a, b) => a + b, 0) / steps.length;
  const spread = steps.reduce((a, b) => a + (b - avg) * (b - avg), 0) / steps.length;
  return Math.max(Math.sqrt(spread), 0.0015);
}

interface Ranked {
  symbol: string;
  score: number;
  move6: number;
  move12: number;
}

// Volatility-adjusted momentum: 6h, 12h and 24h legs weighted
// 0.25 / 0.40 / 0.35, each normalised by vol times sqrt(horizon).
function rankUniverse(symbols: string[]): Ranked[] {
  const ranked: Ranked[] = [];
  for (const symbol of symbols) {
    const move6 = moveOver(symbol, 6);
    const move12 = moveOver(symbol, 12);
    const move24 = moveOver(symbol, 24);
    if (move6 === null || move12 === null) continue;
    const vol = hourlyVol(symbol);
    const score =
      (0.25 * move6) / (vol * Math.sqrt(6)) +
      (0.4 * move12) / (vol * Math.sqrt(12)) +
      (0.35 * (move24 ?? move12)) / (vol * Math.sqrt(24));
    ranked.push({ symbol, score, move6, move12 });
  }
  ranked.sort((a, b) => b.score - a.score || (a.symbol < b.symbol ? -1 : 1));
  return ranked;
}

await runBars({
  onBatch(state) {
    const universe = state.hello.symbols.map((s) => s.symbol);
    for (const symbol of universe) {
      const close = state.close(symbol);
      if (close !== null) series(symbol).push(Number(close));
    }
    if (state.warmingUp) return [];
    if (startSeq < 0) startSeq = state.seq;
    const barIndex = state.seq - startSeq;
    const equity = Number(state.equity);
    const orders: OrderInput[] = [];

    const queueBuy = (symbol: string, fraction: number) => {
      const wanted = BigInt(Math.floor(equity * fraction));
      const room = state.weightRoom(symbol);
      const spend = wanted < room ? wanted : room;
      if (spend >= MIN_ORDER) {
        orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: SLIP_BPS });
      }
    };
    const queueExit = (symbol: string) => {
      const held = state.positions.get(symbol);
      if (held && held.qty > 0n) {
        orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: SLIP_BPS });
      }
    };
    const finish = () => {
      ordersSent += orders.length;
      return orders;
    };

    // First tradable bar: the small probe, spread over every priced name.
    if (!probeDone) {
      probeDone = true;
      for (const symbol of universe) {
        if (state.close(symbol) !== null) queueBuy(symbol, PROBE_FRAC);
      }
      return finish();
    }

    // Stops are checked on every bar, not just rotation bars: a name
    // down 2.5% from cost, or 2.2% from its best mark, is sold outright.
    const stoppedOut = new Set<string>();
    for (const [symbol, held] of state.positions) {
      const mark = state.value(symbol, held.qty);
      const seen = peakMark.get(symbol);
      if (seen === undefined || mark > seen) peakMark.set(symbol, mark);
      const peak = peakMark.get(symbol)!;
      const underCost = mark * 1000n < held.cost * BigInt(Math.round(STOP_VS_COST * 1000));
      const underPeak = mark * 1000n < peak * BigInt(Math.round(STOP_VS_PEAK * 1000));
      if (underCost || underPeak) {
        stoppedOut.add(symbol);
        queueExit(symbol);
        peakMark.delete(symbol);
      }
    }

    const rotationBar = barIndex > 0 && barIndex % ROTATE_EVERY === 0;
    const rescueBar = !rescueDone && barIndex >= 48 && ordersSent < 10;
    if (!rotationBar && !rescueBar) return finish();
    if (rescueBar) rescueDone = true;

    const ranked = rankUniverse(universe);
    const risingCount = ranked.filter((r) => r.move12 > 0).length;
    const breadthPasses = risingCount >= 6;

    if (!breadthPasses && !rescueBar) {
      // Fewer than six of seven rising over twelve hours: hold cash.
      for (const symbol of universe) {
        if (!stoppedOut.has(symbol)) queueExit(symbol);
      }
      peakMark.clear();
      return finish();
    }

    // Admission: a name must actually be climbing, on either horizon.
    const eligible = ranked.filter((r) => rescueBar || r.move12 > 0.002 || r.move6 > 0.005);
    const chosen = eligible.slice(0, HOLD_N);
    if (chosen.length === 0) return finish();

    let deployFrac: number;
    if (rescueBar && !breadthPasses) {
      deployFrac = 0.4;
    } else {
      const meanMove = ranked.reduce((a, r) => a + r.move12, 0) / Math.max(ranked.length, 1);
      const strength = Math.min(1, Math.max(0, meanMove / BREADTH_SCALE));
      deployFrac = DEPLOY_MIN + (DEPLOY_MAX - DEPLOY_MIN) * Math.pow(strength, CURVE_EXP);
    }

    // Equal slices of the deployed fraction, each capped; whatever the
    // cap refuses is redistributed among the names still under it.
    const targetWeight = new Map<string, number>();
    let unassigned = deployFrac;
    let pending = chosen.map((c) => c.symbol);
    while (pending.length > 0 && unassigned > 0.0001) {
      const slice = unassigned / pending.length;
      if (slice <= CAP_FRAC) {
        for (const symbol of pending) targetWeight.set(symbol, slice);
        break;
      }
      const first = pending[0]!;
      targetWeight.set(first, CAP_FRAC);
      unassigned -= CAP_FRAC;
      pending = pending.filter((s) => s !== first);
    }

    // Exits and trims first, then top-ups funded from cash on hand.
    for (const symbol of universe) {
      if (stoppedOut.has(symbol)) continue;
      const held = state.positions.get(symbol);
      if (!held || held.qty === 0n) continue;
      const target = targetWeight.get(symbol);
      if (target === undefined) {
        queueExit(symbol);
        peakMark.delete(symbol);
      } else {
        const mark = Number(state.value(symbol, held.qty));
        const excess = mark - equity * target;
        if (excess > equity * REBAL_BAND) {
          const trimQty = (held.qty * BigInt(Math.floor(excess))) / BigInt(Math.max(1, Math.floor(mark)));
          if (trimQty > 0n) {
            orders.push({ side: 'sell', symbol, qty: trimQty, max_slippage_bps: SLIP_BPS });
          }
        }
      }
    }
    let cashBudget = Number(state.cash) * 0.995;
    for (const pick of chosen) {
      if (stoppedOut.has(pick.symbol)) continue;
      const target = targetWeight.get(pick.symbol) ?? 0;
      const held = state.positions.get(pick.symbol);
      const mark = held ? Number(state.value(pick.symbol, held.qty)) : 0;
      const shortfall = equity * target - mark;
      if (shortfall > equity * REBAL_BAND || (mark === 0 && shortfall > 0)) {
        const spend = Math.min(shortfall, cashBudget);
        if (spend > 0) {
          queueBuy(pick.symbol, spend / equity);
          cashBudget -= spend;
        }
      }
    }

    return finish();
  },
});
