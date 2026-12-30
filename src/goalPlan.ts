import { accountLabel, cashInfo, check, clearSample, isPolicyValue, isProperty, localToday, sum, supabase, type Goal, type Holding, type Portfolio, type Trade } from './data'
import { tradesOf } from './history'

export type Mode = 'total' | 'parts' | 'living'
export type Review = { on: string; have: number; plan: number | null }
export type Plan = {
  mode: Mode; cost: number; parts: [string, number][]; monthly: number; cover: number
  infl: number; year: number; must: boolean; sip: number; step: number
  /** Money meant to be invested at once but not in the holdings yet. */
  lump: number
  /** Percentage of each holding set aside for this goal, by linkKey. */
  links: Record<string, number>
  /** Yearly growth assumed, in percent. */
  eq: number; safe: number
  done: string[]
  /** When each quarter of the target was first reached. */
  hit: Record<string, string>
  reviews: Review[]
  /** The plan as it stood at the start or the last review: what the money should be worth on each date. */
  base: { on: string; curve: [string, number][] } | null
}

// name: [prices rise %, years away, way of costing, parts to fill in]
export type Idea = [number, number, Mode?, string[]?]
export const POPULAR: Record<string, Idea> = {
  "Child's education": [8, 10], Retirement: [6, 20, 'living'], 'Buy a house': [6, 7], 'Close home loan': [0, 8], Car: [5, 4], Travel: [6, 2],
  'Health and wellness': [8, 3], 'Emergency fund': [5, 1], Wedding: [7, 8],
}
export const IDEAS: Record<string, Idea> = {
  'Build a farm': [6, 12, 'parts', ['Land', 'Borewell and fencing', 'Farmhouse', 'Plants and equipment']], 'World tour': [6, 5, 'parts', ['Flights', 'Hotels and food', 'Visas and insurance']],
  'Start a business': [5, 4, 'parts', ['Setting up', 'First year of costs']], 'Holiday home': [6, 10], 'A year off work': [6, 6, 'living'], 'Study abroad': [8, 3], 'Solar for the house': [4, 2], 'Give to a cause': [5, 5],
}
const thisYear = () => +localToday().slice(0, 4)
export const newPlan = (): Plan => ({ mode: 'total', cost: 0, parts: [], monthly: 0, cover: 25, infl: 6, year: thisYear() + 5, must: true, sip: 0, step: 5, lump: 0, links: {}, eq: 10, safe: 7, done: [], hit: {}, reviews: [], base: null })

/** The goals table has only a name, a flag and a note, so the plan is kept in the note as "Plan " and JSON. */
export function planOf(g: Goal): Plan | null {
  if (!g.note?.startsWith('Plan {')) return null
  try { return { ...newPlan(), ...JSON.parse(g.note.slice(5)) as Partial<Plan> } } catch { return null }
}
export async function saveGoal(id: number | null, name: string, plan: Plan, on_track: boolean): Promise<number> {
  const row = { name, on_track, note: 'Plan ' + JSON.stringify(plan) }
  if (id == null) await clearSample()
  const t = supabase!.from('goals')
  const saved = await (id == null ? t.insert(row) : t.update(row).eq('id', id)).select('id').single()
  check(saved)
  return saved.data!.id
}
export const deleteGoal = async (id: number) => check(await supabase!.from('goals').delete().eq('id', id))

// ---------- What is linked ----------

/** Statement rows get a new id with every upload, so those are known by account and name. The rest keep their id. */
export const linkKey = (h: Holding) => (['stock', 'mutual_fund', 'gold'].includes(h.asset_class) ? [h.asset_class, h.account, h.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()].join('|') : `#${h.id}`)
export const linkable = (p: Portfolio) => p.holdings.filter(h => !h.is_sample && h.value > 0)
/** How much of a holding moves with the share market, judged from the fund's name. */
export function equityPart(h: Holding) {
  if (h.asset_class === 'stock') return 1
  if (h.asset_class !== 'mutual_fund') return 0
  if (/liquid|debt|bond|gilt|g ?sec|sdl|overnight|money market|duration|psu debt|banking (and|&) psu|credit risk|floater|floating|fixed maturity|arbitrage|gold|silver|savings fund/i.test(h.name)) return 0
  return /conservative/i.test(h.name) ? 0.2 : /hybrid|balanced|dynamic asset|multi.?asset|equity savings/i.test(h.name) ? 0.65 : 1
}
export const kindOf = (h: Holding) => h.asset_class === 'stock' ? 'Stock' : h.asset_class === 'mutual_fund' ? (equityPart(h) === 1 ? 'Equity fund' : equityPart(h) ? 'Mixed fund' : 'Debt or gold fund')
  : h.asset_class === 'ppf_epf' ? 'PPF or EPF' : h.asset_class === 'gold' ? 'Gold' : isProperty(h) ? 'Property' : isPolicyValue(h) ? 'Insurance' : cashInfo(h)?.kind === 'fd' ? 'Fixed deposit' : h.asset_class === 'cash' ? 'Bank or cash' : 'Other'
export const where = (h: Holding) => `${kindOf(h)} · ${accountLabel(h)}`

export type Linked = { h: Holding; share: number; value: number }
export function linkedOf(p: Portfolio, x: Plan) {
  const byKey = new Map(linkable(p).map(h => [linkKey(h), h]))
  const rows: Linked[] = Object.entries(x.links).flatMap(([k, share]) => { const h = byKey.get(k); return h ? [{ h, share, value: h.value * share / 100 }] : [] })
  const now = sum(rows, r => r.value)
  return {
    rows, now, have: now + x.lump, putIn: sum(rows, r => r.h.invested * r.share / 100),
    equity: now ? sum(rows, r => r.value * equityPart(r.h)) / now * 100 : 0,
    lost: Object.keys(x.links).filter(k => !byKey.has(k)),
  }
}
/** What went into the linked funds and stocks each month over the last six months of transactions. */
export function monthlyBuys(p: Portfolio, rows: Linked[]) {
  const last = p.trades.reduce((d, t) => (t.traded_on > d ? t.traded_on : d), '')
  if (!last) return 0
  const from = new Date(Date.parse(last) - 182 * 864e5).toISOString().slice(0, 10)
  const spent = (ts: Trade[]) => sum(ts.filter(t => t.side === 'buy' && t.traded_on > from), t => t.units * t.price)
  return sum(rows, r => spent(tradesOf(p, r.h)) * r.share / 100) / 6
}

// ---------- The maths ----------

/** Long-term gains on shares and equity funds are taxed at 12.5%. The yearly exemption is ignored, to be careful. */
export const TAX = 0.125
/** The most that should sit in shares, by years left. It falls in steps so a crash near the date does less harm. */
const PATH = { must: [[0, 0], [5, 10], [10, 40], [15, 60]], want: [[0, 0], [5, 20], [10, 50], [15, 60]] }
let cap: number | null = null
/** The saved risk profile's limit on equity, or null. Set when the portfolio loads, so every page uses the same one. */
export const setEquityCap = (v: number | null) => { cap = v }
export const longTermShare = () => cap ?? 60
export const shareFor = (years: number, must: boolean) => Math.min(cap ?? 60, onPath(years, must))
function onPath(years: number, must: boolean) {
  const path = PATH[must ? 'must' : 'want']
  // A Growth profile may go past 60%, but only for goals more than 15 years away.
  if (years >= 15) return 60 + Math.max(0, longTermShare() - 60) * Math.min(1, (years - 15) / 5)
  const i = path.findIndex(([y]) => years <= y)
  if (i <= 0) return 0
  const [[a, from], [b, to]] = [path[i - 1], path[i]]
  return from + (to - from) * (years - a) / (b - a)
}
export const monthsLeft = (x: Plan) => { const [y, m] = localToday().split('-').map(Number); return Math.max(1, (x.year - y) * 12 + 12 - m) }
export const yearsLeft = (x: Plan) => monthsLeft(x) / 12
export const costToday = (x: Plan) => (x.mode === 'living' ? x.monthly * 12 * x.cover : x.mode === 'parts' ? sum(x.parts, r => r[1]) : x.cost)
export const targetOf = (x: Plan) => costToday(x) * (1 + x.infl / 100) ** yearsLeft(x)

/** Today and the end of each December until the goal, as months from now. */
export function dates(x: Plan) {
  const n = monthsLeft(x), at = [0]
  for (let m = n % 12 || 12; m <= n; m += 12) at.push(m)
  return at
}
const eqNet = (x: Plan) => x.eq * (1 - TAX) / 100
/** Steady growth to each date, following the suggested mix. The SIP goes up once a year. */
export function project(x: Plan, have: number, sip: number) {
  const at = dates(x), n = monthsLeft(x), out = [have]
  let v = have, s = sip
  for (let m = 1; m <= n; m++) {
    const e = shareFor((n - m + 1) / 12, x.must) / 100
    v = v * (1 + e * eqNet(x) + (1 - e) * x.safe / 100) ** (1 / 12) + s
    if (m % 12 === 0) s *= 1 + x.step / 100
    if (at.includes(m)) out.push(v)
  }
  return out
}

const PATHS = 1000, SWING = 0.2
type Futures = { lump: Float64Array[]; sip: Float64Array[] }
const cache = new Map<string, Futures>()
/** What ₹1 today, and ₹1 a month, become in 1,000 possible markets. Seeded, so the same plan always gives the same answer. */
function futures(x: Plan): Futures {
  const n = monthsLeft(x), key = [n, x.must, x.eq, x.safe, x.step, cap].join()
  const known = cache.get(key)
  if (known) return known
  const at = dates(x), lump = at.map(() => new Float64Array(PATHS)), sip = at.map(() => new Float64Array(PATHS))
  let seed = 20261228
  const random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const muE = Math.log(1 + eqNet(x)) / 12, muS = Math.log(1 + x.safe / 100) / 12, sd = SWING / Math.sqrt(12)
  const shares = Array.from({ length: n }, (_, m) => shareFor((n - m) / 12, x.must) / 100)
  for (let i = 0; i < PATHS; i++) {
    let l = 1, s = 0, add = 1, k = 1
    lump[0][i] = 1
    for (let m = 1; m <= n; m++) {
      const z = Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()), e = shares[m - 1]
      const g = e * Math.exp(muE + sd * z) + (1 - e) * Math.exp(muS)
      l *= g; s = s * g + add
      if (m % 12 === 0) add *= 1 + x.step / 100
      if (m === at[k]) { lump[k][i] = l; sip[k][i] = s; k++ }
    }
  }
  if (cache.size > 60) cache.clear()
  const made = { lump, sip }
  cache.set(key, made)
  return made
}
const ranked = (a: Float64Array, q: number) => a.sort()[Math.min(PATHS - 1, Math.round(q * (PATHS - 1)))]
/** The weak (worst tenth) and strong (best tenth) outcome at each date. */
export function band(x: Plan, have: number, sip: number) {
  const f = futures(x)
  return f.lump.map((l, k) => { const v = l.map((a, i) => a * have + f.sip[k][i] * sip); return { weak: ranked(v, 0.1), strong: ranked(v, 0.9) } })
}
export function chanceOf(x: Plan, have: number, sip: number) {
  const f = futures(x), l = f.lump.at(-1)!, s = f.sip.at(-1)!, t = targetOf(x) * 0.9995
  let ok = 0
  for (let i = 0; i < PATHS; i++) if (l[i] * have + s[i] * sip >= t) ok++
  return ok / PATHS
}
/** The SIP that reaches the target in the given share of markets. */
export function sipFor(x: Plan, have: number, chance: number) {
  const f = futures(x), l = f.lump.at(-1)!, s = f.sip.at(-1)!, t = targetOf(x)
  return Math.max(0, ranked(l.map((a, i) => (t - a * have) / s[i]), chance))
}

/** The monthly SIP a goal needs: what is planned when that is enough, or what would close the gap. */
export const neededSip = (x: Plan, have: number) => (stateOf(x, have).gap ? fixesFor(x, have).sip : x.sip)

export type Tone = 'good' | 'warn' | 'bad' | 'none'
export type State = { tone: Tone; label: string }
export const up100 = (v: number) => Math.ceil(v / 100 - 1e-6) * 100
export function stateOf(x: Plan, have: number): State & { target: number; got: number; gap: number; chance: number } {
  const target = targetOf(x), got = project(x, have, x.sip).at(-1)!
  if (!target) return { tone: 'none', label: 'Add the cost', target, got, gap: 0, chance: 0 }
  const r = got / target
  const [tone, label]: [Tone, string] = r >= 0.9995 ? ['good', 'On track'] : r >= 0.9 ? ['warn', 'Slightly behind'] : ['bad', 'Behind']
  return { tone, label, target, got, gap: tone === 'good' ? 0 : target - got, chance: chanceOf(x, have, x.sip) }
}
export function fixesFor(x: Plan, have: number) {
  const target = targetOf(x), got = project(x, have, x.sip).at(-1)!, perSip = project(x, 0, 1).at(-1)!, perLump = project(x, 1, 0).at(-1)!
  let later: number | null = null
  for (let k = 1; k <= 20 && !later; k++) { const y = { ...x, year: x.year + k }; if (project(y, have, y.sip).at(-1)! >= targetOf(y)) later = y.year }
  return { sip: up100(Math.max(0, (target - have * perLump) / perSip)), lump: up100(Math.max(0, target - got) / perLump), later, percent: target ? Math.max(1, Math.floor(got / target * 100)) : 100, surer: up100(sipFor(x, have, 0.75)) }
}

// ---------- Progress and reviews ----------

const plusMonths = (iso: string, n: number) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n + 1, 0); return d.toISOString().slice(0, 10) }
export function curveOf(x: Plan, have: number): [string, number][] {
  const now = localToday(), v = project(x, have, x.sip)
  return dates(x).map((m, i) => [i ? plusMonths(now, m) : now, Math.round(v[i])])
}
/** What the saved plan expected the money to be worth on a date. */
export function expected(x: Plan, on: string): number | null {
  const c = x.base?.curve
  if (!c || on < c[0][0]) return null
  const i = c.findIndex(([d]) => d >= on)
  if (i < 0) return c.at(-1)![1]
  if (!i) return c[0][1]
  const [[a, v], [b, w]] = [c[i - 1], c[i]]
  return v + (w - v) * (Date.parse(on) - Date.parse(a)) / (Date.parse(b) - Date.parse(a))
}
export const reviewDue = (x: Plan) => { const on = x.base?.on ?? localToday(); return `${+on.slice(0, 4) + 1}${on.slice(4).replace('-02-29', '-02-28')}` }
/** Fills in the starting plan while a goal is being set up, and records each quarter of the target when it is reached. */
export function settle(x: Plan, have: number): Plan {
  const today = localToday(), t = targetOf(x)
  let next = x
  const settingUp = !x.base || (!x.reviews.length && Date.parse(today) - Date.parse(x.base.on) < 30 * 864e5)
  if (t && (have || x.sip) && settingUp) next = { ...next, base: { on: x.base?.on ?? today, curve: curveOf(x, have) } }
  const now = have - x.lump
  for (const q of [25, 50, 75, 100]) if (t && now >= t * q / 100 && !next.hit[q]) next = { ...next, hit: { ...next.hit, [q]: today } }
  return next
}
export type GoalView = { id: number; name: string; plan: Plan; have: number; state: ReturnType<typeof stateOf> }
export const goalsOf = (p: Portfolio): GoalView[] => p.goals.flatMap(g => { const plan = planOf(g); if (!plan) return []; const have = linkedOf(p, plan).have; return [{ id: g.id, name: g.name, plan, have, state: stateOf(plan, have) }] })
