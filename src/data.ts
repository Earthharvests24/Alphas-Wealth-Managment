import { createClient } from '@supabase/supabase-js'
import type { Flow } from './cash'

const env = import.meta.env as Record<string, string | undefined>
const url = env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL
const key = env.VITE_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY

// PKCE keeps sign-in tokens out of the URL hash, which the app uses for navigation.
export const supabase = url && key ? createClient(url, key, { auth: { flowType: 'pkce' } }) : null

/** Where the owner pastes setup text. */
export const sqlEditor = `https://supabase.com/dashboard/project/${url?.match(/\/\/([a-z0-9]+)\./)?.[1] ?? '_'}/sql/new`

export type AssetClass = 'mutual_fund' | 'stock' | 'ppf_epf' | 'gold' | 'cash' | 'other'
export type Holding = {
  id: number; name: string; asset_class: AssetClass; account: string; units: number | null; invested: number; value: number
  short_term_gain: number | null; one_year_return: number | null; deposited_this_fy: number | null
  matures_on: string | null; is_sample: boolean
  /** From the broker's file. Missing until the trades setup has been run and the statement uploaded again. */
  code?: string | null; isin?: string | null; day_change?: number | null; booked?: number | null
  /** The separate statement rows behind this one, when a fund is held in more than one folio. */
  folios?: Holding[]
}
export type Trade = { id: number; account: string; asset_class: AssetClass; name: string; code: string | null; isin: string | null; traded_on: string; side: 'buy' | 'sell'; units: number; price: number }
export type Sale = { id: number; asset: string; asset_class: AssetClass; account: string; bought_on: string | null; sold_on: string; gain: number; term: 'short' | 'long'; is_sample: boolean }
export type Point = { on_date: string; value: number }
export type Period = { id: number; kind: 'month' | 'quarter' | 'year'; starts_on: string; label: string; new_money: number | null; invested: number | null; end_value: number | null; return_pct: number | null; benchmark_pct: number | null }
export type PolicyKind = 'life' | 'endowment' | 'health' | 'both' | 'other'
/** cover is the life, health or other amount. A combined policy ('both') keeps life in cover and health in health_cover. */
/** One payment that covers several years, starting with the year `from`. */
export type Advance = { total: number; years: number; from: number }
export type Policy = { advance: Advance | null; id: number; name: string; kind: PolicyKind; cover: number; health_cover: number; annual_premium: number; due_note: string | null; is_sample: boolean }
export type Goal = { id: number; name: string; on_track: boolean; note: string | null }
export type Reminder = { id: number; due_on: string; body: string }
export type Stats = { xirr: number | null; benchmark_xirr: number | null }
export type ImportLog = { id: number; source: string; imported_on: string; row_count: number; is_sample: boolean }

export type Portfolio = {
  holdings: Holding[]; sales: Sale[]; points: Point[]; periods: Period[]; policies: Policy[]
  goals: Goal[]; reminders: Reminder[]; stats: Stats | null; imports: ImportLog[]
  /** tradesReady is false until the trades table exists in the database. */
  trades: Trade[]; tradesReady: boolean
  /** Money in and out. flowsReady is false until the cashflow table exists in the database. */
  flows: Flow[]; flowsReady: boolean
  /** Risk answers and "Also check" ticks. profileReady is false until the plan_profile table exists. */
  profile: Profile; profileReady: boolean
}
export type Profile = { risk: number[] | null; checks: Record<string, boolean> }

export async function loadPortfolio(): Promise<Portfolio> {
  const db = supabase!
  async function all<T>(table: string, order: string, ascending = true): Promise<T[]> {
    // The API returns at most 1,000 rows per request, so page through.
    const rows: T[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from(table).select('*').order(order, { ascending }).order('user_id').range(from, from + 999)
      if (error) throw Object.assign(new Error(error.message), { code: error.code })
      rows.push(...(data as T[]))
      if (data.length < 1000) return rows
    }
  }
  // Tables added after the first setup may not be there yet.
  const later = <T,>(table: string) => all<T>(table, 'id').catch((e: { code?: string }) => { if (e.code === 'PGRST205' || e.code === '42P01') return null; throw e })
  const profiles = all<Profile>('plan_profile', 'user_id').catch((e: { code?: string }) => { if (e.code === 'PGRST205' || e.code === '42P01') return null; throw e })
  const [holdings, sales, points, periods, policies, goals, reminders, stats, imports, trades, flows] = await Promise.all([
    all<Holding>('holdings', 'id'), all<Sale>('sales', 'id'), all<Point>('net_worth_points', 'on_date'),
    all<Period>('period_reports', 'id'), all<Policy>('policies', 'id'), all<Goal>('goals', 'id'),
    all<Reminder>('reminders', 'id'), all<Stats>('portfolio_stats', 'user_id'), all<ImportLog>('imports', 'id', false),
    later<Trade>('trades'), later<Flow>('cashflow'),
  ])
  const saved = await profiles
  periods.sort((a, b) => a.starts_on.localeCompare(b.starts_on))
  reminders.sort((a, b) => a.due_on.localeCompare(b.due_on))
  return { holdings, sales, points, periods, policies: policies.map(readPolicy), goals, reminders, stats: stats[0] ?? null, imports, trades: trades ?? [], tradesReady: trades !== null, flows: (flows ?? []).map(f => ({ ...f, amount: Number(f.amount) })), flowsReady: flows !== null, profile: { risk: saved?.[0]?.risk ?? null, checks: saved?.[0]?.checks ?? {} }, profileReady: saved !== null }
}

// ---------- Changes ----------
// Row level security limits every one of these to the signed-in user's own rows.

type Reply = { error: { message: string } | null }
export const check = ({ error }: Reply) => { if (error) throw new Error(error.message) }
/** Only the fields given are changed; the rest of the row stays. */
export async function saveProfile(part: Partial<Profile>) {
  const { data, error } = await supabase!.auth.getUser()
  if (error) throw new Error(error.message)
  check(await supabase!.from('plan_profile').upsert({ user_id: data.user.id, ...part, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }))
}
const utcToday = () => new Date().toISOString().slice(0, 10) // the date the database uses for imports
const fyStart = (fy: number) => `${fy}-04-01`

async function deleteSalesOfYear(account: string, cls: AssetClass, fy: number) {
  check(await supabase!.from('sales').delete().eq('account', account).eq('asset_class', cls).gte('sold_on', fyStart(fy)).lt('sold_on', fyStart(fy + 1)))
}

export async function recordNoSales(account: string, cls: AssetClass, fy: number, file: string) {
  check(await supabase!.rpc('clear_sample_data'))
  await deleteSalesOfYear(account, cls, fy)
  check(await supabase!.from('imports').insert({ source: `${account} capital gains`, file_name: file, row_count: 0 }))
}

/** Drops the matching entry from the import log, so the sidebar stops listing data that is gone. */
async function forgetImport(source: string, rows: number) {
  const { data, error } = await supabase!.from('imports').select('id').eq('source', source).eq('row_count', rows).order('id', { ascending: false }).limit(1)
  check({ error })
  if (data?.length) check(await supabase!.from('imports').delete().eq('id', data[0].id))
}

/** Restates today's net worth after holdings change. Earlier days keep what was recorded then. */
export async function restateToday() {
  const left = (await loadPortfolio()).holdings
  const on_date = utcToday()
  check(left.length
    ? await supabase!.from('net_worth_points').upsert({ on_date, value: sum(left, h => h.value), is_sample: left.every(h => h.is_sample) }, { onConflict: 'user_id,on_date' })
    : await supabase!.from('net_worth_points').delete().eq('on_date', on_date))
}

export async function deleteHoldings(rows: Holding[], whole: boolean) {
  const { account, asset_class } = rows[0]
  const from = supabase!.from('holdings').delete()
  check(await (whole ? from.eq('account', account).eq('asset_class', asset_class) : from.in('id', rows.map(r => r.id))))
  if (whole) await forgetImport(`${account} holdings`, rows.length)
  await restateToday()
}

export async function deleteTrades(rows: Trade[], whole: boolean) {
  const { account, asset_class } = rows[0]
  const from = supabase!.from('trades').delete()
  check(await (whole ? from.eq('account', account).eq('asset_class', asset_class) : from.in('id', rows.map(r => r.id))))
  if (whole) await forgetImport(`${account} transactions`, rows.length)
}

export async function deleteSales(rows: Sale[], whole: boolean) {
  const { account, asset_class, sold_on } = rows[0]
  if (whole) {
    await deleteSalesOfYear(account, asset_class, fyOf(sold_on))
    await forgetImport(`${account} capital gains`, rows.length)
  } else check(await supabase!.from('sales').delete().in('id', rows.map(r => r.id)))
}

export type PpfInput = Pick<Holding, 'name' | 'account' | 'invested' | 'value' | 'one_year_return' | 'deposited_this_fy' | 'matures_on'>
export async function savePpf(id: number | null, row: PpfInput) {
  check(await supabase!.rpc('clear_sample_data'))
  const t = supabase!.from('holdings')
  check(await (id == null ? t.insert({ ...row, asset_class: 'ppf_epf' }) : t.update(row).eq('id', id)))
  await restateToday()
}

export type PolicyInput = Pick<Policy, 'name' | 'kind' | 'cover' | 'health_cover' | 'annual_premium' | 'advance' | 'due_note'>

/**
 * The policies table has one cover amount, no combined type and no multi-year payments. Both are kept at the
 * start of the note and unpacked on load: "Health cover 500000; Paid 50135 for 2026-2028; Renews Jan 10, 2029".
 * A combined policy is stored as a life policy. annual_premium always holds one year's share.
 */
const COMBINED = /^Health cover (\d+(?:\.\d+)?)(?:; )?/
const ADVANCE = /^Paid (\d+(?:\.\d+)?) for (\d{4})-(\d{4})(?:; )?/
function readPolicy(row: Policy): Policy {
  const m = row.kind === 'life' ? row.due_note?.match(COMBINED) : null
  const note = m ? row.due_note!.slice(m[0].length) : row.due_note
  const a = note?.match(ADVANCE)
  return {
    ...row, ...(m ? { kind: 'both' as const, health_cover: Number(m[1]) } : { health_cover: 0 }),
    advance: a ? { total: Number(a[1]), from: Number(a[2]), years: Number(a[3]) - Number(a[2]) + 1 } : null,
    due_note: (a ? note!.slice(a[0].length) : note) || null,
  }
}
function packPolicy({ health_cover, advance, ...row }: PolicyInput): Omit<PolicyInput, 'health_cover' | 'advance'> {
  const both = row.kind === 'both'
  const note = [both && `Health cover ${health_cover}`, advance && `Paid ${advance.total} for ${advance.from}-${advance.from + advance.years - 1}`, row.due_note].filter(Boolean).join('; ')
  return { ...row, kind: both ? 'life' : row.kind, due_note: note || null }
}
export const advanceYears = (a: Advance) => Array.from({ length: a.years }, (_, i) => a.from + i)
export const advanceText = (a: Advance) => `${rupees(a.total)} paid for ${a.from}–${a.from + a.years - 1}`
export const lifeCover = (x: Policy) => (['life', 'endowment', 'both'].includes(x.kind) ? x.cover : 0)
export const healthCover = (x: Policy) => (x.kind === 'health' ? x.cover : x.health_cover)
export const coverText = (x: Policy) => (x.kind === 'both' ? `${short(x.cover)} life + ${short(x.health_cover)} health` : short(x.cover))

/**
 * What an endowment or ULIP is worth today is an asset, so it is kept as a holding that counts in net worth.
 * The holding's account names the policy it belongs to.
 */
const policyAccount = (id: number) => `Insurance policy ${id}`
export const isPolicyValue = (h: Holding) => h.asset_class === 'other' && /^Insurance policy \d+$/.test(h.account)
export const isProperty = (h: Holding) => h.asset_class === 'other' && h.account.startsWith('Property {')
export const policyValue = (p: Portfolio, id: number) => p.holdings.find(h => isPolicyValue(h) && h.account === policyAccount(id))
export const accountLabel = (h: Holding) => {
  const c = cashInfo(h)
  return isPolicyValue(h) ? 'Insurance' : isProperty(h) ? 'Property' : c ? (c.kind === 'hand' ? 'Cash in hand' : c.bank) : h.account
}

/**
 * Bank balances, cash and fixed deposits are holdings of class "cash". Their account text carries what the table has
 * no column for: "Bank: SBI; 2026-12-28", "Hand; 2026-12-28" (balance dates) or "FD: SBI; 2025-04-01; added" (opening date).
 */
export type CashInfo = { kind: 'bank'; bank: string; date: string } | { kind: 'hand'; date: string } | { kind: 'fd'; bank: string; date: string; payout: boolean }
export function cashInfo(h: Holding): CashInfo | null {
  if (h.asset_class !== 'cash') return null
  const m = h.account.match(/^(?:(Bank|FD): (.+)|Hand); (\d{4}-\d{2}-\d{2})(?:; (added|payout))?$/)
  if (!m) return null
  return m[1] === 'FD' ? { kind: 'fd', bank: m[2], date: m[3], payout: m[4] === 'payout' } : m[1] ? { kind: 'bank', bank: m[2], date: m[3] } : { kind: 'hand', date: m[3] }
}
/** Older or sample cash rows without details count as money in the bank. */
export function cashParts(p: Portfolio) {
  const of = (kind: string) => p.holdings.filter(h => h.asset_class === 'cash' && (cashInfo(h)?.kind ?? 'bank') === kind)
  return { bank: of('bank'), hand: of('hand'), fd: of('fd') }
}
export const dayCount = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 864e5))
export const isStale = (iso: string) => dayCount(iso, localToday()) > 30
/** Compounds quarterly, as Indian banks do, or simple interest under six months. Stops growing at maturity. */
export function fdValue(principal: number, rate: number, from: string, to: string, payout: boolean, on: string) {
  if (payout) return principal
  const years = dayCount(from, on < to ? on : to) / 365
  const value = dayCount(from, to) < 181 ? principal * (1 + (rate / 100) * years) : principal * (1 + rate / 400) ** (4 * years)
  return Math.round(value * 100) / 100
}
export async function saveCash(id: number | null, row: Pick<Holding, 'name' | 'value' | 'invested' | 'one_year_return' | 'matures_on'>, c: CashInfo) {
  check(await supabase!.rpc('clear_sample_data'))
  const account = c.kind === 'hand' ? `Hand; ${c.date}` : c.kind === 'bank' ? `Bank: ${c.bank}; ${c.date}` : `FD: ${c.bank}; ${c.date}; ${c.payout ? 'payout' : 'added'}`
  const t = supabase!.from('holdings')
  check(await (id == null ? t.insert({ ...row, account, asset_class: 'cash' }) : t.update({ ...row, account }).eq('id', id)))
  await restateToday()
}
/** Saves today's value of each fixed deposit, so the net worth chart moves without an upload. */
export async function growDeposits(p: Portfolio): Promise<boolean> {
  const grown = p.holdings.flatMap(h => {
    const c = cashInfo(h)
    if (c?.kind !== 'fd' || h.one_year_return == null || !h.matures_on) return []
    const value = fdValue(h.invested, h.one_year_return, c.date, h.matures_on, c.payout, localToday())
    return Math.abs(value - h.value) >= 0.01 ? [{ id: h.id, value }] : []
  })
  if (!grown.length) return false
  for (const g of grown) check(await supabase!.from('holdings').update({ value: g.value }).eq('id', g.id))
  await restateToday()
  return true
}

export async function savePolicy(id: number | null, row: PolicyInput, worth: { value: number; invested: number } | null): Promise<number> {
  check(await supabase!.rpc('clear_sample_data'))
  const t = supabase!.from('policies')
  const saved = await (id == null ? t.insert(packPolicy(row)) : t.update(packPolicy(row)).eq('id', id)).select('id').single()
  check(saved)
  const saved_id: number = saved.data!.id
  const account = policyAccount(saved_id)
  const old = await supabase!.from('holdings').select('id').eq('account', account).eq('asset_class', 'other')
  check(old)
  if (!worth && !old.data?.length) return saved_id
  const h = supabase!.from('holdings')
  if (!worth) check(await h.delete().eq('account', account).eq('asset_class', 'other'))
  else if (old.data?.length) check(await h.update({ name: row.name, ...worth }).eq('id', old.data[0].id))
  else check(await h.insert({ name: row.name, account, asset_class: 'other', ...worth }))
  await restateToday()
  return saved_id
}

// Policy PDFs sit in a private bucket at <user id>/<policy id>.pdf, which storage rules limit to their owner.
export const clearSample = async () => check(await supabase!.rpc('clear_sample_data'))
export const documents = () => supabase!.storage.from('policy-documents')
export async function documentFolder() {
  const { data } = await supabase!.auth.getSession()
  if (!data.session) throw new Error('Sign in again to use your documents.')
  return data.session.user.id
}

/** Ids of the policies that have a PDF. Empty before the storage setup has been run. */
export async function listDocuments(): Promise<Set<number>> {
  const { data } = await documents().list(await documentFolder(), { limit: 1000 })
  return new Set((data ?? []).flatMap(f => (/^\d+\.pdf$/.test(f.name) ? [parseInt(f.name)] : [])))
}
export async function saveDocument(id: number, file: File) {
  const { error } = await documents().upload(`${await documentFolder()}/${id}.pdf`, file, { upsert: true, contentType: 'application/pdf' })
  if (error) throw new Error(/bucket|row-level/i.test(error.message) ? 'document storage is not set up yet. Run the policy documents setup in Supabase, then edit this policy and upload the PDF again.' : error.message)
}
export async function documentLink(id: number) {
  const { data, error } = await documents().createSignedUrl(`${await documentFolder()}/${id}.pdf`, 300)
  check({ error })
  return data!.signedUrl
}
export async function deleteDocuments(ids: number[]) {
  const have = await listDocuments()
  const folder = await documentFolder()
  const paths = ids.filter(id => have.has(id)).map(id => `${folder}/${id}.pdf`)
  if (paths.length) check(await documents().remove(paths))
}

export async function deletePolicies(rows: Policy[]) {
  await deleteDocuments(rows.map(r => r.id))
  check(await supabase!.from('holdings').delete().eq('asset_class', 'other').in('account', rows.map(r => policyAccount(r.id))))
  check(await supabase!.from('policies').delete().in('id', rows.map(r => r.id)))
  await restateToday()
}

export async function deletePoint(on_date: string) {
  check(await supabase!.from('net_worth_points').delete().eq('on_date', on_date))
}

// ---------- Calculations ----------

export const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((t, r) => t + f(r), 0)

/** Financial year (April to March) as its starting calendar year. */
export const fyOf = (iso: string) => { const [y, m] = iso.split('-').map(Number); return m >= 4 ? y : y - 1 }

/** Adds the year once a date is far enough away to be mistaken for the coming one. */
export const dueDay = (iso: string) => (Date.parse(iso) - Date.now() > 300 * 864e5 ? fullDay(iso) : day(iso))
export const localToday = () => new Date().toLocaleDateString('en-CA')

/**
 * A payment due more than a year away means the last one covered several years. Counting back from the due date in
 * whole years to the last anniversary gives how many. Null when the premium looks yearly.
 */
export function guessAdvance(word: string, date: string, total: number): Advance | null {
  const today = localToday()
  if (word === 'Matures' || !date || !(total > 0)) return null
  let years = 0
  while (`${+date.slice(0, 4) - years}${date.slice(4)}` > today) years++
  return years >= 2 && years <= 5 ? { total, years, from: +date.slice(0, 4) - years } : null
}
export const DUE_WORDS = ['Renews', 'Premium due', 'Matures'] as const
/** A policy's next date is kept as a readable note, such as "Renews Mar 12, 2027". */
export function parseDue(note: string | null): { word: string; date: string } | null {
  const m = note?.match(/^(Renews|Premium due|Matures) ([A-Z][a-z]{2} \d{1,2}, \d{4})$/)
  return m ? { word: m[1], date: new Date(m[2]).toLocaleDateString('en-CA') } : null
}

/** Saved reminders plus policy dates from today on, soonest first. Sample policies already have reminders. */
export function comingUp(p: Portfolio) {
  const today = localToday()
  const policies = p.policies.filter(x => !x.is_sample).flatMap(x => {
    const due = parseDue(x.due_note)
    if (!due || due.date < today) return []
    return [{ key: `p${x.id}`, due_on: due.date, body: due.word === 'Matures' ? `${x.name} matures` : `${x.name} premium, ${x.advance ? `last paid ${rupees(x.advance.total)} for ${x.advance.years} years` : rupees(x.annual_premium)}` }]
  })
  const deposits = p.holdings.flatMap(h => {
    const c = cashInfo(h)
    if (c?.kind !== 'fd' || !h.matures_on || h.matures_on < today) return []
    return [{ key: `h${h.id}`, due_on: h.matures_on, body: `${c.bank} FD matures, about ${rupees(fdValue(h.invested, h.one_year_return ?? 0, c.date, h.matures_on, c.payout, h.matures_on))}` }]
  })
  return [...p.reminders.map(r => ({ key: `r${r.id}`, due_on: r.due_on, body: r.body })), ...policies, ...deposits].sort((a, b) => a.due_on.localeCompare(b.due_on)).slice(0, 8)
}

export function asOf(p: Portfolio) { return p.points.at(-1)?.on_date ?? localToday() }

export const LTCG_EXEMPTION = 125000

/** Listed equity and equity funds: 20% short term, 12.5% long term above the exemption, plus 4% cess. */
export function capitalGains(sales: Sale[], fy: number) {
  const rows = sales.filter(s => fyOf(s.sold_on) === fy)
  const short = sum(rows.filter(s => s.term === 'short'), s => s.gain)
  const long = sum(rows.filter(s => s.term === 'long'), s => s.gain)
  // Short-term losses can reduce long-term gains; long-term losses only reduce long-term gains.
  const taxableShort = Math.max(0, short)
  const taxableLong = Math.max(0, long + Math.min(0, short) - LTCG_EXEMPTION)
  const tax = (taxableShort * 0.2 + taxableLong * 0.125) * 1.04
  const used = Math.min(LTCG_EXEMPTION, Math.max(0, long + Math.min(0, short)))
  return { rows, short, long, tax, exemptionUsed: used, exemptionLeft: LTCG_EXEMPTION - used }
}

// ---------- Formatting ----------

export const rupees = (n: number) => `${n < 0 ? '−' : ''}₹${Math.round(Math.abs(n)).toLocaleString('en-IN')}`
export const signed = (n: number) => (n > 0 ? '+' : '') + rupees(n)
const trim = (n: number, d: number) => n.toFixed(d).replace(/\.0+$/, '')
export const short = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? '−' : ''
  return a >= 1e7 ? `${s}₹${trim(a / 1e7, 2).replace(/(\.\d)0$/, '$1')} Cr` : a >= 1e5 ? `${s}₹${(a / 1e5).toFixed(1)} L` : rupees(n)
}
export const pct = (n: number, d = 1, sign = true) => `${n < 0 ? '−' : sign && n > 0 ? '+' : ''}${Math.abs(n).toFixed(d)}%`
const at = (iso: string) => new Date(iso + 'T00:00:00')
export const day = (iso: string) => at(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
export const fullDay = (iso: string) => at(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
export const month = (iso: string) => at(iso).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
export const fyLabel = (fy: number) => `FY ${fy}–${String(fy + 1).slice(2)}`
