import type { PolicyKind } from './data'
import { scanLines, type Watch } from './ocr'

/** Reads an insurance policy PDF in the browser and picks out what the policy form asks for. */

type Cell = { text: string; x0: number; x1: number }
export type Line = Cell[]
export type Bit = { text: string; x: number; y: number; w: number; h: number }
export type Found = {
  kind: PolicyKind | null; name: string | null; cover: number | null; health: number | null; premium: number | null
  worth: number | null; paid: number | null; due: { word: 'Renews' | 'Premium due' | 'Matures'; date: string } | null
  /** Where each figure came from, in the document's own words, for the user to check. */
  sources: { field: string; text: string }[]
}

export class NeedsPassword extends Error {
  constructor(public wrong: boolean) { super(wrong ? 'That password did not open the PDF.' : 'This PDF has a password.') }
}

const MAX_PAGES = 15 // the schedule is at the front; the rest is policy wording

/** Groups pieces of text into lines, and each line into cells where there is a wide gap. */
export function toLines(pieces: Bit[]): Line[] {
  const rows: Bit[][] = []
  for (const b of [...pieces].sort((a, c) => c.y - a.y || a.x - c.x)) {
    const row = rows.at(-1)
    if (row && Math.abs(row[0].y - b.y) < b.h * 0.5) row.push(b); else rows.push([b])
  }
  return rows.map(row => {
    const line: Line = []
    for (const b of row.sort((a, c) => a.x - c.x)) {
      const last = line.at(-1)
      const gap = last ? b.x - last.x1 : 0
      if (last && gap < b.h * 0.9) { last.text += (gap > b.h * 0.12 && !/\s$/.test(last.text) ? ' ' : '') + b.text; last.x1 = Math.max(last.x1, b.x + b.w) }
      else line.push({ text: b.text, x0: b.x, x1: b.x + b.w })
    }
    return line.map(c => ({ ...c, text: c.text.replace(/\s+/g, ' ').trim() }))
  })
}

/**
 * Reads the text in a PDF. When there is hardly any, or `enough` finds nothing useful in it, the pages are read as
 * pictures instead, stopping as soon as `enough` is satisfied.
 */
export async function readLines(file: File, password: string | undefined, enough: (lines: Line[], page: number, of: number) => boolean, maxScan: number, watch?: Watch, maxPages = MAX_PAGES): Promise<{ lines: Line[]; scanned: boolean }> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), password, wasmUrl: '/ocr/pdf/' })
  let opened = false
  try {
    const pdf = await task.promise
    opened = true
    const lines: Line[] = [], pages = Math.min(pdf.numPages, maxPages)
    for (let n = 1; n <= pages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent()
      lines.push(...toLines(content.items.flatMap(i => 'str' in i && i.str.trim()
        ? [{ text: i.str, x: i.transform[4] as number, y: i.transform[5] as number, w: i.width, h: Math.abs(i.transform[3] as number) || i.height || 10 }] : [])))
    }
    // A scan can still carry a little text, such as a digital signature on each page.
    const thin = lines.flat().reduce((n, c) => n + c.text.length, 0) < 200 * pages
    if (enough(lines, pages, pages) || (!thin && lines.length > 5 * pages && !garbled(lines))) return { lines, scanned: false }
    const seen = await scanLines(pdf, maxScan, enough, watch)
    return seen.length ? { lines: seen, scanned: true } : { lines, scanned: false }
  } catch (e) {
    const err = e as { name?: string; code?: number }
    if (err.name === 'PasswordException') throw new NeedsPassword(err.code === 2)
    throw new Error(opened ? 'This file could not be read. Check your connection and try again, or type the details.' : 'This file could not be opened as a PDF.')
  } finally { void task.destroy() }
}
/** Old Indian-language fonts store letters as unrelated symbols, so the text is useless although it looks fine on the page. */
const garbled = (lines: Line[]) => {
  const text = lines.flat().map(c => c.text).join(' ')
  return (text.match(/\b(the|of|and|to|date|name|no|amount|policy)\b|[\u0900-\u097F]{2,}/gi)?.length ?? 0) < text.length / 400
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DATE = /\b(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})\b|\b(\d{1,2})(?:st|nd|rd|th)?[-/ ,]*([A-Za-z]{3,9})[-/ ,]+(\d{4})\b|\b([A-Za-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})\b/g

export function dates(text: string): string[] {
  return [...text.matchAll(DATE)].flatMap(m => {
    const [d, mon, y] = m[1] ? [+m[1], +m[2], +m[3]] : m[4] ? [+m[4], MONTHS.indexOf(m[5].slice(0, 3).toLowerCase()) + 1, +m[6]] : [+m[8], MONTHS.indexOf(m[7].slice(0, 3).toLowerCase()) + 1, +m[9]]
    return mon >= 1 && mon <= 12 && d >= 1 && d <= 31 && y > 1950 && y < 2120 ? [`${y}-${String(mon).padStart(2, '0')}-${String(d).padStart(2, '0')}`] : []
  })
}

export function amount(text: string): number | null {
  for (const m of text.replace(DATE, ' ').matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|cr\b)?(?=(\s*(?:%|years?|yrs?|months?|days?|times))?)/gi)) {
    if (m[3]) continue
    const n = Number(m[1].replace(/,/g, '')) * (/^l/i.test(m[2] ?? '') ? 1e5 : /^c/i.test(m[2] ?? '') ? 1e7 : 1)
    if (n >= 100 && n < 1e11) return Math.round(n * 100) / 100
  }
  return null
}

type Hit<T> = { value: T; text: string }

/** Looks for a label, then for its value in the same cell, to its right, or in the same column just below. */
function find<T>(lines: Line[], labels: RegExp[], parse: (text: string) => T | null, not?: RegExp): Hit<T> | null {
  for (const label of labels) {
    for (let i = 0; i < lines.length; i++) {
      for (let c = 0; c < lines[i].length; c++) {
        const cell = lines[i][c]
        const m = cell.text.match(label)
        // Far into a cell means running prose, not a label.
        if (!m || m.index! > 25 || not?.test(cell.text.slice(0, m.index! + m[0].length + 30))) continue
        const title = cell.text.slice(0, m.index! + m[0].length)
        const rest = cell.text.slice(title.length)
        const tries = [rest.slice(0, 90), lines[i].slice(c + 1, c + 3).map(x => x.text).join(' ')]
        for (let j = i + 1; j <= Math.min(i + 3, lines.length - 1); j++) {
          const below = lines[j].find(x => x.x0 < cell.x1 && x.x1 > cell.x0)
          if (below) tries.push(below.text)
        }
        for (const t of tries) {
          const value = t.trim() ? parse(t) : null
          if (value != null) return { value, text: `${title.trim()}: ${t.replace(/^[\s:.\-–]+/, '').trim().slice(0, 70)}` }
        }
      }
    }
  }
  return null
}

const INSURERS: [RegExp, string][] = [
  [/life insurance corporation|\bLIC\b/i, 'LIC'], [/hdfc life/i, 'HDFC Life'], [/hdfc ergo/i, 'HDFC ERGO'], [/icici prudential/i, 'ICICI Prudential'], [/icici lombard/i, 'ICICI Lombard'],
  [/sbi life/i, 'SBI Life'], [/sbi general/i, 'SBI General'], [/axis max life|max life/i, 'Axis Max Life'], [/tata aia/i, 'Tata AIA'], [/tata aig/i, 'Tata AIG'],
  [/bajaj (allianz )?life/i, 'Bajaj Life'], [/bajaj (allianz )?general/i, 'Bajaj General'], [/kotak (mahindra )?life/i, 'Kotak Life'], [/aditya birla (sun life|health)/i, 'Aditya Birla'],
  [/pnb metlife/i, 'PNB MetLife'], [/canara hsbc/i, 'Canara HSBC'], [/star health/i, 'Star Health'], [/niva bupa/i, 'Niva Bupa'], [/care health/i, 'Care Health'], [/manipal ?cigna/i, 'ManipalCigna'],
  [/new india assurance/i, 'New India Assurance'], [/national insurance company/i, 'National Insurance'], [/oriental insurance/i, 'Oriental Insurance'], [/united india insurance/i, 'United India'],
  [/reliance general/i, 'Reliance General'], [/acko/i, 'ACKO'], [/go digit|digit (general|life)/i, 'Digit'], [/iffco tokio/i, 'IFFCO Tokio'], [/cholamandalam/i, 'Cholamandalam'],
]

const FREQUENCY: [RegExp, number, string][] = [
  [/half[- ]?yearly|semi[- ]?annual/i, 2, 'twice a year'], [/quarterly/i, 4, 'every quarter'], [/monthly/i, 12, 'every month'], [/single/i, 0, 'once'], [/yearly|annual/i, 1, 'once a year'],
]

function detectKind(text: string): PolicyKind | null {
  const count = (re: RegExp) => text.match(re)?.length ?? 0
  if (count(/private car|two[- ]wheeler|own damage|motor insurance|travel insurance|home insurance/gi) > 1) return 'other'
  const health = count(/sum insured|mediclaim|hospitali[sz]ation|health insurance|floater|cashless/gi)
  const life = count(/sum assured|lives? assured|life insured|death benefit|life cover/gi)
  if (!health && !life) return null
  if (health > life) return 'health'
  if (/term (plan|insurance|assurance|life)|pure (risk|protection)|tech[- ]term|click ?2 ?protect|smart term/i.test(text)) return 'life'
  return /\bulip\b|unit[- ]linked|endowment|money[- ]?back|jeevan|with[- ]profits?|participating|fund value|savings? plan|maturity (date|benefit|sum)/i.test(text) ? 'endowment' : 'life'
}

export function extract(lines: Line[], today: string): Found {
  const text = lines.map(l => l.map(c => c.text).join('  ')).join('\n')
  const sources: Found['sources'] = []
  const note = <T,>(field: string, hit: Hit<T> | null) => { if (hit) sources.push({ field, text: hit.text }); return hit?.value ?? null }
  const RIDER = /rider|accident|critical|maturity|bonus|per day/i

  let kind = detectKind(text)
  const lifeHit = find(lines, [/(basic|base|total)? ?sum assured/i, /life cover/i, /death benefit/i], amount, RIDER)
  const healthLabel = [/health (cover|sum insured|benefit)/i, /hospitali[sz]ation (cover|sum insured|benefit)/i]
  const healthHit = find(lines, kind === 'health' ? [/(basic|base|total|annual)? ?sum insured/i, ...healthLabel, /coverage amount/i] : healthLabel, amount, RIDER)
  if (lifeHit && healthHit && kind !== 'other') kind = 'both'
  const otherHit = kind === 'other' ? find(lines, [/sum insured|insured'?s? declared value|\bIDV\b/i], amount) : null
  const cover = note(kind === 'both' ? 'Life cover' : 'Cover', kind === 'both' ? lifeHit : kind === 'health' ? healthHit ?? lifeHit : kind === 'other' ? otherHit : lifeHit)
  const health = kind === 'both' ? note('Health cover', healthHit) : null

  const freq = find(lines, [/(premium )?(payment )?(frequency|mode)( of (premium )?payment)?/i, /premium paying mode/i], t => FREQUENCY.find(f => f[0].test(t)) ?? null)
  const times = freq?.value[1] ?? 1
  const PAID = /paid (till|to|so|up)|premiums paid|rider|gst|tax\b.*amount|waiver/i
  const yearly = find(lines, [/annuali[sz]ed premium|annual premium|yearly premium|premium per (annum|year)/i], amount, PAID)
  const each = find(lines, [/total premium|gross premium|premium payable|premium \(?incl/i, /(instal?lment|modal) premium/i, /premium amount/i, /^(net )?premium\b/i], amount, PAID)
  let premium: number | null = null
  if (freq && times === 0) { premium = 0; sources.push({ field: 'Premium', text: `${freq.text} (nothing more to pay each year)` }) }
  else if (yearly && (times !== 1 || !each)) premium = note('Premium', yearly)
  else if (each) {
    premium = Math.round(each.value * times * 100) / 100
    sources.push({ field: 'Premium', text: times === 1 ? each.text : `${each.text}, paid ${freq!.value[2]}, so × ${times}` })
  }

  const saves = kind === 'endowment' || kind === 'both'
  const worth = saves ? note('Current value', find(lines, [/(total )?fund value/i, /surrender value/i], amount, /guaranteed|factor|minimum/i)) : null
  const paid = saves && worth != null ? note('Premiums paid', find(lines, [/total premiums? paid/i, /premiums? paid (till|to|so)/i], amount)) : null

  // The last date after the label, because a period reads "from ... to ...".
  const last = (t: string) => dates(t).at(-1) ?? null
  const options = ([
    [kind === 'health' || kind === 'other' ? 'Renews' : 'Premium due', find(lines, [/next (premium )?(due|renewal)( date)?|(renewal|premium) due( date| on)?|renewal date/i], last)],
    ['Renews', find(lines, [/period of (insurance|cover)|policy period/i, /(policy )?(expiry|end) date|valid (till|up ?to|until)|date of expiry/i], last)],
    ['Matures', find(lines, [/maturity date|date of maturity/i], last)],
  ] as const).flatMap(([word, hit]) => (hit ? [{ word, hit }] : []))
  const due = options.find(o => o.hit.value >= today) ?? options[0]
  if (due) sources.push({ field: 'Next date', text: due.hit.text })

  const insurer = INSURERS.map(([re, label]) => ({ label, at: text.search(re) })).filter(x => x.at >= 0).sort((a, b) => a.at - b.at)[0]?.label
  const product = find(lines, [/(plan|product) name|name of (the )?(plan|product|policy)/i, /policy name|^plan(?= ?:)|^product(?= ?:)/i], t => {
    const name = t.replace(/^[\s:.\-–]+/, '').replace(/\(?\s*(UIN|plan no|table no|policy no).*$/i, '').replace(/[\s,(–-]+$/, '').trim()
    return /[A-Za-z]{3}/.test(name) && name.length <= 80 ? name : null
  })
  const words = { life: 'Term life', endowment: 'Endowment policy', health: 'Health policy', both: 'Life and health policy', other: 'Policy' }
  const plan = product?.value ?? (insurer && kind ? words[kind] : null)
  const name = plan ? (insurer && !plan.toLowerCase().includes(insurer.split(' ')[0].toLowerCase()) ? `${insurer} ${plan}` : plan) : null
  if (product) sources.unshift({ field: 'Name', text: product.text })

  return { kind, name, cover, health, premium, worth, paid, due: due ? { word: due.word, date: due.hit.value } : null, sources }
}

/** Returns null when nothing could be read, even after looking at the pages as pictures. */
export async function readPolicyPdf(file: File, today: string, password?: string, watch?: Watch): Promise<Found | null> {
  const enough = (lines: Line[]) => { const f = extract(lines, today); return !!(f.kind && f.cover && f.premium != null && f.due) }
  const { lines } = await readLines(file, password, enough, 8, watch)
  return lines.flat().reduce((n, c) => n + c.text.length, 0) < 80 ? null : extract(lines, today)
}
