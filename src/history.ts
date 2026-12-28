import type { Holding, Portfolio, Trade } from './data'
import { heldOverAYear } from './statements'

export type Lot = { on: string; units: number; price: number }
export type Sold = { on: string; bought: string | null; units: number | null; boughtAt: number | null; soldAt: number | null; gain: number; long: boolean }
export type Row = Holding & {
  gain: number; ret: number | null; avg: number | null; price: number | null; today: number | null
  overYear: number | null; real: number | null
}
export type History = {
  trades: Trade[]; lots: Lot[]; sold: Sold[]
  /** Units still held according to the trades. When it differs from the statement, some trades are missing. */
  units: number; complete: boolean; perYear: number | null
}

const key = (name: string) => name.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').replace(/\b(limited|ltd|the|fund|direct|plan|growth|option)\b/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * A statement lists a fund once for each folio. This joins those rows into one, as brokers do on screen. Direct and
 * regular plans, or growth and dividend options, have different names and stay apart. Nothing changes in the database.
 */
export function joinFolios(p: Portfolio): Portfolio {
  const groups = new Map<string, Holding[]>()
  for (const h of p.holdings) {
    const k = h.asset_class === 'mutual_fund' ? [h.account, h.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()].join('|') : `#${h.id}`
    groups.set(k, [...groups.get(k) ?? [], h])
  }
  return { ...p, holdings: [...groups.values()].map(rows => (rows.length === 1 ? rows[0] : joined(rows))) }
}
function joined(all: Holding[]): Holding {
  const rows = [...all].sort((a, b) => b.value - a.value)
  const add = (pick: (h: Holding) => number | null | undefined) => rows.reduce((s, h) => s + (pick(h) ?? 0), 0)
  /** Adds up only when every folio has the figure, so a part is never shown as the whole. */
  const whole = (pick: (h: Holding) => number | null | undefined) => (rows.every(h => pick(h) != null) ? add(pick) : null)
  const same = <T,>(pick: (h: Holding) => T) => (rows.every(h => pick(h) === pick(rows[0])) ? pick(rows[0]) : null)
  const value = add(h => h.value), before = whole(h => (h.day_change == null ? null : h.value / (1 + h.day_change / 100)))
  return {
    ...rows[0], folios: rows, value, invested: add(h => h.invested), units: whole(h => h.units), short_term_gain: whole(h => h.short_term_gain), booked: whole(h => h.booked),
    day_change: before ? (value / before - 1) * 100 : null, one_year_return: same(h => h.one_year_return), isin: rows.find(h => h.isin)?.isin ?? null, code: rows.find(h => h.code)?.code ?? null,
  }
}

/** Matches on ISIN, then the broker's code, then the name without words such as "Limited". */
export function tradesOf(p: Portfolio, h: Holding): Trade[] {
  const same = p.trades.filter(t => t.account === h.account && t.asset_class === h.asset_class)
  for (const match of [(t: Trade) => !!h.isin && t.isin === h.isin, (t: Trade) => !!h.code && t.code === h.code, (t: Trade) => key(t.name) === key(h.name)]) {
    const found = same.filter(match)
    if (found.length) return found
  }
  return []
}

/** The yearly rate at which the money put in grows to what came out plus what is left. */
function yearly(flows: [string, number][]): number | null {
  const t0 = Date.parse(flows[0][0])
  const worth = (r: number) => flows.reduce((s, [on, v]) => s + v / (1 + r) ** ((Date.parse(on) - t0) / 31557600000), 0)
  let lo = -0.99, hi = 10
  if (worth(lo) < 0 || worth(hi) > 0) return null
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (worth(mid) > 0) lo = mid; else hi = mid }
  return lo * 100
}

/** Works out what is left of each purchase. Tax rules in India sell the oldest units first. */
export function historyOf(p: Portfolio, h: Holding, today: string): History {
  const trades = tradesOf(p, h).sort((a, b) => a.traded_on.localeCompare(b.traded_on) || a.side.localeCompare(b.side))
  const lots: Lot[] = [], sold: Sold[] = []
  let unmatched = false
  for (const t of trades) {
    if (t.side === 'buy') {
      const last = lots.at(-1)
      if (last && last.on === t.traded_on && last.price === t.price) last.units += t.units // one order filled in parts
      else lots.push({ on: t.traded_on, units: t.units, price: t.price })
      continue
    }
    let left = t.units
    while (left > 1e-6 && lots.length) {
      const lot = lots[0], units = Math.min(left, lot.units)
      const last = sold.at(-1)
      if (last && last.on === t.traded_on && last.bought === lot.on && last.boughtAt === lot.price && last.soldAt === t.price) { last.units! += units; last.gain += units * (t.price - lot.price) }
      else sold.push({ on: t.traded_on, bought: lot.on, units, boughtAt: lot.price, soldAt: t.price, gain: units * (t.price - lot.price), long: heldOverAYear(lot.on, t.traded_on) })
      lot.units -= units; left -= units
      if (lot.units < 1e-6) lots.shift()
    }
    if (left > 1e-6) unmatched = true
  }
  const units = lots.reduce((s, l) => s + l.units, 0)
  const complete = trades.length > 0 && !unmatched && h.units != null && Math.abs(units - h.units) <= Math.max(0.01, h.units * 0.0005)
  const known = complete && heldOverAYear(trades[0].traded_on, today)
  const perYear = known ? yearly([...trades.map(t => [t.traded_on, (t.side === 'buy' ? -1 : 1) * t.units * t.price] as [string, number]), [today, h.value]]) : null
  if (!trades.length) {
    for (const s of p.sales) {
      if (s.account === h.account && s.asset_class === h.asset_class && key(s.asset) === key(h.name)) sold.push({ on: s.sold_on, bought: s.bought_on, units: null, boughtAt: null, soldAt: null, gain: s.gain, long: s.term === 'long' })
    }
    sold.sort((a, b) => a.on.localeCompare(b.on))
  }
  return { trades, lots, sold, units, complete, perYear }
}

export function toRow(p: Portfolio, h: Holding, today: string): Row {
  const x = historyOf(p, h, today)
  return {
    ...h, gain: h.value - h.invested, ret: h.invested > 0 ? ((h.value - h.invested) / h.invested) * 100 : null,
    avg: h.units ? h.invested / h.units : null, price: h.units ? h.value / h.units : null,
    today: h.day_change == null ? null : h.value - h.value / (1 + h.day_change / 100),
    overYear: x.complete ? x.lots.filter(l => heldOverAYear(l.on, today)).reduce((s, l) => s + l.units, 0) : null,
    // The broker's own figure covers every past sale, so it wins over what the uploaded trades add up to.
    real: h.booked ?? (x.sold.length ? x.sold.reduce((s, y) => s + y.gain, 0) : null),
  }
}
