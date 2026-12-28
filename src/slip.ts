import { check, clearSample, localToday, supabase } from './data'
import type { Flow } from './cash'
import type { Watch } from './ocr'
import { readLines, type Line } from './policyPdf'

/** What a salary slip says. month is "2026-11"; other is every deduction besides tax and provident fund. */
export type Slip = { month: string; employer: string; gross: number; tax: number; pf: number; other: number; net: number }
export type SlipRead = Partial<Slip> & { /** Gross less deductions equals take-home. Null when the slip does not show enough to tell. */ adds: boolean | null }

// ---------- Reading ----------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const NAMED = String.raw`(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,.'’-]*(20\d{2}|\d{2})(?!\d)`
function monthOf(text: string): string | undefined {
  const now = localToday().slice(0, 7)
  const ok = (y: number, m: number) => { const s = `${y < 100 ? y + 2000 : y}-${String(m).padStart(2, '0')}`; return m >= 1 && m <= 12 && s <= now && s > `${+now.slice(0, 4) - 15}` ? s : undefined }
  const named = (r: RegExpMatchArray | null) => (r ? ok(+r[2], MONTHS.indexOf(r[1].toLowerCase()) + 1) : undefined)
  const near = String.raw`(?:pay ?slip|salary ?slip|wage ?slip|pay ?(?:period|month)|salary|month|period)[^\n]{0,40}?`
  return named(text.match(new RegExp(near + NAMED, 'i')))
    ?? ((r: RegExpMatchArray | null) => (r ? ok(+r[2], +r[1]) : undefined))(text.match(new RegExp(near + String.raw`(?:\d{1,2}[-/.])?(\d{1,2})[-/.](20\d{2})`, 'i')))
    // A month on its own, not part of a full date such as a joining date.
    ?? named(text.match(new RegExp(String.raw`(?<!\d[\s./-]*(?:st|nd|rd|th)?[\s./-]*)\b` + NAMED, 'i')))
}

const AMOUNT = /(?<![\d.,/-])(\d[\d,]*(?:\.\d{1,2})?)(?![\d%]|[/-]\d)/g
const numbers = (s: string) => [...s.replace(new RegExp(NAMED, 'gi'), ' ').matchAll(AMOUNT)].map(m => Number(m[1].replace(/,/g, '')))
const isAmount = (s: string) => /^[\s₹]*(rs\.?|inr)?\s*[\d,]+(\.\d{1,2})?\s*(\/?-)?$/i.test(s)
/** Every amount beside or under a label. Slips often show two columns, such as full and actual, or this month and the year so far. */
function amounts(lines: Line[], label: RegExp, not?: RegExp): number[] {
  const out: number[] = []
  lines.forEach((line, i) => line.forEach((cell, c) => {
    const m = cell.text.match(label)
    if (!m || m.index! > 25 || not?.test(cell.text)) return
    const found = numbers(cell.text.slice(m.index! + m[0].length))
    for (const next of line.slice(c + 1)) { if (isAmount(next.text)) found.push(...numbers(next.text)); else if (/[a-z]{3}/i.test(next.text.replace(/\b(rs|inr)\b\.?/i, ''))) break }
    for (let j = i + 1; !found.length && j <= Math.min(i + 2, lines.length - 1); j++) { const below = lines[j].find(x => x.x0 < cell.x1 + 5 && x.x1 > cell.x0 - 5); if (below && isAmount(below.text)) found.push(...numbers(below.text)) }
    out.push(...found)
  }))
  return out
}

export function extractSlip(lines: Line[]): SlipRead {
  const nets = amounts(lines, /net ?(pay|salary|amount|payable|transfer|earnings?|credit)|take ?home|(amount|salary) (credited|payable|paid)/i, /yearly|annual|in words$/i).filter(v => v >= 500)
  const grosses = amounts(lines, /gross ?(pay|salary|earnings?|amount|wages)?|total (earnings?|gross|additions?|payments?)/i, /deduction|yearly|annual/i).filter(v => v >= 500)
  const cuts = amounts(lines, /total deductions?|gross deductions?|deductions? total/i)
  // The first set that adds up is this month's; later ones are usually the year so far.
  let net: number | undefined, gross: number | undefined, cut: number | undefined, adds: boolean | null = null
  search: for (const g of grosses) for (const d of cuts) for (const n of nets) if (Math.abs(g - d - n) <= 1.5) { [gross, cut, net] = [g, d, n]; adds = true; break search }
  if (!adds) {
    net = nets[0]; gross = grosses.find(g => net == null || g >= net); cut = cuts[0]
    if (net == null && gross != null && cut != null) net = gross - cut
    else if (net != null && gross == null) gross = cut != null ? net + cut : net
    else if (net != null && gross != null && cut != null) adds = false
  }
  const most = gross != null && net != null ? gross - net + 1.5 : 0, part = (label: RegExp, not: RegExp) => amounts(lines, label, not).find(v => v > 0 && v <= most) ?? 0
  const pf = part(/provident fund|\be?\.?p\.?f\b/i, /employer|\bno\b|number|uan|a\/c|account|pension|admin|voluntary/i) + part(/voluntary (provident|pf)|\bvpf\b/i, /employer|\bno\b/i)
  const tax = part(/income ?tax|\bt\.?d\.?s\b|tax deducted|^i\.? ?tax/i, /profession|total|taxable|regime|project|annual/i)
  const text = lines.map(l => l.map(c => c.text).join('  ')).join('\n')
  const employer = lines.slice(0, 14).flat().map(c => c.text).find(t => t.length < 80 && /\b(pvt|private|ltd|limited|llp|inc|corporation|technologies|solutions|services|industries|bank|university|hospital|foundation)\b/i.test(t) && !/account|a\/c|ifsc|bank name|bank ?:/i.test(t))?.replace(/^.*?(company|employer)( name)?\s*:\s*/i, '').replace(/^(pay|salary) ?slip\s*(of|for|-|:)?\s*/i, '').trim()
  return { month: monthOf(text), employer, gross, net, tax, pf, adds }
}

export async function readSlip(file: File, password?: string, watch?: Watch): Promise<SlipRead> {
  const source = await (await import('./ocr')).asPdf([file])
  const { lines } = await readLines(source, password, all => { const r = extractSlip(all); return r.net != null && r.month != null }, 3, watch)
  return extractSlip(lines)
}

// ---------- Keeping ----------

const ACCOUNT = 'Salary slip'
/** A slip is kept as typed-in income, with its details as JSON in the detail text. */
export function slipOf(f: Flow): Slip | null {
  if (f.account !== ACCOUNT || !f.detail.startsWith('Slip {')) return null
  try { return JSON.parse(f.detail.slice(5)) as Slip } catch { return null }
}
export const slipsOf = (flows: Flow[]) => flows.flatMap(f => { const x = slipOf(f); return x ? [{ f, x }] : [] })
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
export const replaces = (flows: Flow[], x: Slip) => slipsOf(flows).filter(s => s.x.month === x.month && same(s.x.employer, x.employer))
/** One slip a month for each employer, so uploading it again replaces the first. */
export async function saveSlip(flows: Flow[], x: Slip) {
  await clearSample()
  const [y, m] = x.month.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), today = localToday(), old = replaces(flows, x)
  const row = { account: ACCOUNT, kind: 'typed', on_date: last < today ? last : today, detail: 'Slip ' + JSON.stringify(x), payee: x.employer || 'Salary', amount: x.net, direction: 'in', category: 'Salary', chosen: true, monthly: false }
  const t = supabase!.from('cashflow')
  check(await (old.length ? t.update(row).eq('id', old[0].f.id) : t.insert(row)))
}

const days = (iso: string, n: number) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10)
/** Finds each slip's salary in the bank statements, so it is counted once. It arrives late that month or early the next. */
export function matchSlips(flows: Flow[]) {
  const pairs = new Map<number, Flow>(), used = new Set<number>()
  for (const { f, x } of slipsOf(flows).sort((a, b) => a.x.month.localeCompare(b.x.month))) {
    const from = `${x.month}-10`, to = days(`${x.month}-28`, 18), word = x.employer.toLowerCase().match(/[a-z]{4,}/)?.[0]
    const near = flows.filter(b => b.kind === 'bank' && b.direction === 'in' && ['Salary', 'Other income'].includes(b.category) && !used.has(b.id) && b.on_date >= from && b.on_date <= to).sort((a, b) => a.on_date.localeCompare(b.on_date))
    const hit = near.find(b => Math.abs(b.amount - x.net) <= Math.max(2, x.net * 0.01)) ?? near.find(b => word && b.category === 'Salary' && b.detail.toLowerCase().includes(word))
    if (hit) { pairs.set(f.id, hit); used.add(hit.id) }
  }
  // Once an employer is seen paying into an account, that account's statements stand for all its slips in those months.
  // Otherwise a salary paid on the 1st, which belongs to last month's slip, would be joined by this month's slip.
  const all = slipsOf(flows)
  for (const { f, x } of all) {
    const known = all.find(s => pairs.has(s.f.id) && same(s.x.employer, x.employer)), bank = known && pairs.get(known.f.id)
    if (pairs.has(f.id) || !bank) continue
    const months = flows.filter(b => b.kind === 'bank' && b.account === bank.account).map(b => b.on_date.slice(0, 7)).sort()
    if (x.month >= months[0] && x.month <= months.at(-1)!) pairs.set(f.id, bank)
  }
  return pairs
}
