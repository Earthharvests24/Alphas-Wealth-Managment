import { amount, dates, readLines } from './policyPdf'
import { UNITS } from './propertyData'

/** Reads the figures the Property tab needs from a sale deed, a receipt or loan papers. */
export type FieldKey = 'price' | 'on' | 'area' | 'stamp' | 'reg' | 'taken' | 'irate' | 'loan'
export const PAPERS: Record<string, FieldKey[]> = {
  'Sale deed': ['price', 'on', 'area'], 'Stamp duty receipt': ['stamp'], 'Registration receipt': ['reg'], 'Property tax receipt': [], 'Loan papers': ['taken', 'irate', 'loan'], 'Other paper': [],
}
export type Read = { value: string; from: string }
export type Reading = { fields: Partial<Record<FieldKey, Read>>; unit: string | null }

const money = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })

/** Looks after each label for an amount marked as rupees, or one that directly follows a colon. */
function rupeesAfter(text: string, labels: RegExp[], min: number, reach = 110): Read | null {
  for (const label of labels) {
    for (const m of text.matchAll(new RegExp(label.source, 'gi'))) {
      // Part payments are quoted in the same words as the full price.
      if (/\b(part|earnest|advance|balance|first|token|less)\b[^.]{0,18}$/i.test(text.slice(Math.max(0, m.index - 30), m.index))) continue
      const rest = text.slice(m.index + m[0].length, m.index + m[0].length + reach)
      const hit = rest.match(/(?:\brs\.?|₹|\binr\b|\brupees\b)\s*[:.]?\s*(\d[\d,]*(?:\.\d+)?(?:\s*(?:lakhs?|lacs?|crores?))?)/i) ?? rest.match(/^[^:\d]{0,25}[:=]\s*(\d[\d,]*(?:\.\d+)?)/)
      const n = hit && amount(hit[1])
      if (hit && n && n >= min) return { value: money(n), from: (m[0] + rest.slice(0, hit.index! + hit[0].length)).trim() }
    }
  }
  return null
}

const AREA = /\b((?:admeasuring|measuring|carpet area|built[- ]?up area|plot area|total area|area)[^\d]{0,45})(\d[\d,]*(?:\.\d+)?)\s*(sq(?:uare)?\.?\s*(?:ft|feet|foot|yds?|yards?|m|mtrs?|mts?|met(?:er|re)s?)\b\.?|gunthas?|acres?)/i
const unitOf = (s: string) => (/^sq/i.test(s) ? (/f(t|ee|oo)/i.test(s) ? 'sq ft' : /y/i.test(s.slice(2)) ? 'sq yd' : 'sq m') : /^g/i.test(s) ? 'guntha' : 'acre')

export function extractPaper(raw: string, kind: string, today: string): Reading {
  const text = raw.replace(/\s+/g, ' ').replace(/(\d(?:st|nd|rd|th)?) day of (?=[A-Za-z]{3,9},? \d{4})/gi, '$1 ')
  const all: Partial<Record<FieldKey, Read | null>> = {}
  let unit: string | null = null
  const want = PAPERS[kind] ?? []
  if (want.includes('price')) all.price = rupeesAfter(text, [/(?:total|sale|agreed|entire|full)(?: and [a-z]+)? (?:sale )?consideration/, /(?:sale|purchase) price/, /agreement value/, /\bconsideration\b/], 10000)
  if (want.includes('on')) {
    for (const m of text.matchAll(/(?:date of (?:execution|the deed|registration)|(?:executed|made|entered)[^.]{0,60}?\bon\b|deed (?:dated|date)|\bdated?\b)/gi)) {
      const near = text.slice(m.index, m.index + m[0].length + 60)
      const d = dates(near).find(x => x <= today)
      if (d) { all.on = { value: d, from: near.match(/^.*?\b(?:19|20)\d{2}\b/)?.[0] ?? near.slice(0, m[0].length) }; break } // stop at the year, before any names
    }
  }
  if (want.includes('area')) {
    const m = text.match(AREA)
    if (m) { unit = unitOf(m[3]); all.area = { value: money(Number(m[2].replace(/,/g, ''))), from: m[0].trim() } }
  }
  if (want.includes('stamp')) all.stamp = rupeesAfter(text, [/stamp duty(?: amount)?(?: paid)?/, /(?:total |challan |paid )?amount(?: paid)?/], 100, 60)
  if (want.includes('reg')) all.reg = rupeesAfter(text, [/registration (?:fees?|charges?)/, /(?:total |challan |paid )?amount(?: paid)?/], 100, 60)
  if (want.includes('taken')) all.taken = rupeesAfter(text, [/sanction(?:ed)? (?:loan )?(?:amount|limit)/, /loan (?:amount|sanctioned)/, /amount financed/, /disbursed amount/], 10000)
  if (want.includes('loan')) all.loan = rupeesAfter(text, [/(?:principal|loan|total|balance) outstanding/, /outstanding (?:principal|balance|amount|loan)/, /closing balance/], 1)
  if (want.includes('irate')) {
    const m = text.match(/(?:rate of interest|interest rate|\broi\b)[^%\d]{0,40}(\d{1,2}(?:\.\d+)?)\s*(?:%|per ?cent)/i)
    if (m && +m[1] > 0 && +m[1] < 30) all.irate = { value: String(+m[1]), from: m[0].trim() }
  }
  return { fields: Object.fromEntries(Object.entries(all).filter(([, v]) => v)) as Reading['fields'], unit }
}

/** Null when there is no text to read: a photo or a scan. Throws NeedsPassword for a locked PDF. */
export async function readPaper(file: File, kind: string, today: string, password?: string): Promise<Reading | null> {
  if (/^image\//.test(file.type)) return null
  const lines = await readLines(file, password)
  const text = lines.map(l => l.map(c => c.text).join(' ')).join(' ')
  return text.length < 80 ? null : extractPaper(text, kind, today)
}
export const convertArea = (n: number, from: string, to: string) => Math.round((n * UNITS[from] / UNITS[to]) * 100) / 100
