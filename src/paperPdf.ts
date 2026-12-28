import type { Watch } from './ocr'
import { amount, dates, readLines, type Line } from './policyPdf'
import { UNITS } from './propertyData'

/** Reads the figures the Property tab needs from a sale deed, a receipt or loan papers, in English, Hindi or Marathi. */
export type FieldKey = 'price' | 'on' | 'area' | 'stamp' | 'reg' | 'taken' | 'irate' | 'loan'
/** What each paper is for, then what it may also mention. */
export const PAPERS: Record<string, { keys: FieldKey[]; also: FieldKey[] }> = {
  'Sale deed': { keys: ['price', 'on', 'area'], also: ['stamp', 'reg'] }, 'Stamp duty receipt': { keys: ['stamp'], also: ['reg'] }, 'Registration receipt': { keys: ['reg'], also: ['stamp'] },
  'Property tax receipt': { keys: [], also: [] }, 'Loan papers': { keys: ['taken', 'irate', 'loan'], also: [] }, 'Other paper': { keys: [], also: [] },
}
export type Read = { value: string; from: string }
export type Reading = { fields: Partial<Record<FieldKey, Read>>; unit: string | null; type: string | null; place: string | null }

const money = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const RS = '(?:\\b[Il]?rs[.,]?|₹|\\binr\\b|\\brupees\\b|रु(?:पये|पए|\\.|\\s)?)'

/** Evens out the ways a scan can spell the same thing. */
export function tidy(raw: string): string {
  return raw.replace(/[०-९]/g, d => String(d.charCodeAt(0) - 0x966)).replace(/\s+/g, ' ')
    // A comma read as a full stop: 71,30.000 is 71,30,000. Needs a real comma, so 250.840 is left alone.
    .replace(/\b\d{1,3}(?:[.,] ?\d{2,3})+\b/g, n => (n.includes(',') && /[.,] ?\d{3}$/.test(n) ? n.replace(/[.,] ?/g, ',') : n))
    .replace(/(\d(?:st|nd|rd|th)?) day of (?=[A-Za-z]{3,9},? \d{4})/gi, '$1 ')
}

const SMALL = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
/** "Seventy One Lakhs Thirty Thousand Only" as a number, or null unless every word is understood. */
export function wordsToNumber(text: string): number | null {
  let total = 0, part = 0, seen = 0
  for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    const s = SMALL.indexOf(w), t = TENS.indexOf(w === 'fourty' ? 'forty' : w)
    if (s >= 0) part += s
    else if (t >= 0) part += (t + 2) * 10
    else if (w === 'hundred') part = (part || 1) * 100
    else if (/^thousands?$/.test(w)) { total += (part || 1) * 1e3; part = 0 }
    else if (/^(lakhs?|lacs?)$/.test(w)) { total += (part || 1) * 1e5; part = 0 }
    else if (/^crores?$/.test(w)) { total += (part || 1) * 1e7; part = 0 }
    else if (w === 'only') break
    else if (w === 'and' || w === 'rupees' || w === 'rs') continue
    else return null
    seen++
  }
  return seen ? total + part : null
}

/** False for an amount cut short by a poor scan, such as 4,27 from 4,27,800. */
const whole = (n: string) => !n.includes(',') || /^\d{1,3}(,\d{2,3})*,\d{3}(?![\d,])/.test(n)

/** Looks after each label for an amount marked as rupees, or one that directly follows a colon. */
function rupeesAfter(text: string, labels: RegExp[], min: number, reach = 110): Read | null {
  for (const label of labels) {
    for (const m of text.matchAll(new RegExp(label.source, 'gi'))) {
      // Part payments are quoted in the same words as the full price.
      if (/\b(part|earnest|advance|balance|first|token|less)\b[^.]{0,18}$/i.test(text.slice(Math.max(0, m.index - 30), m.index))) continue
      const rest = text.slice(m.index + m[0].length, m.index + m[0].length + reach)
      const hit = rest.match(new RegExp(`${RS}[\\s:.)/-]*(\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:lakhs?|lacs?|crores?))?)`, 'i')) ?? rest.match(/^[^:\d]{0,25}[:=]\s*(\d[\d,]*(?:\.\d+)?)/) ?? rest.match(/^[^A-Za-z0-9\u0900-\u097F]{0,12}(\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d+)?)/)
      const digits = hit && whole(hit[1]) ? amount(hit[1]) : null
      // Deeds repeat the price in words, which survive a poor scan better than digits do.
      const after = text.slice(m.index + m[0].length, m.index + m[0].length + reach + 160)
      const spelt = (hit ? after.slice(hit.index! + hit[0].length) : after).match(hit ? /^[^A-Za-z]{0,8}(rupees [a-z ]{8,130}? only)/i : /^[^.]{0,25}(rupees [a-z ]{8,130}? only)/i)?.[1]
      const words = spelt ? wordsToNumber(spelt) : null
      const n = words && words >= min ? words : digits
      if (!n || n < min) continue
      const from = hit ? (m[0] + rest.slice(0, hit.index! + hit[0].length)).trim() : `${m[0]} ${spelt}`
      return { value: money(n), from: words && digits && words !== digits ? `${from}, corrected using “${spelt}”` : from }
    }
  }
  return null
}

const AREA_UNIT = 'sq(?:uare)?[.,]?\\s*(?:ft|feet|foot|yds?|yards?|m|mtrs?|mts?|met(?:er|re)s?)\\b\\.?|gunthas?|acres?|चौ[.,]?\\s*(?:मी|मीटर|फु|फूट|फुट)|वर्ग\\s*(?:मीटर|फुट|फीट|गज)|गुंठे|एकर|एकड़'
const AREA = [
  new RegExp(`((?:admeasuring|measuring|carpet area|built[- ]?up area|plot area|total area|area|क्षेत्रफळ|क्षेत्रफल|क्षेत्र)[^\\d]{0,45})(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${AREA_UNIT})`, 'i'),
  new RegExp(`()(\\d[\\d,]*(?:\\.\\d+)?)\\s*(${AREA_UNIT})`, 'i'),
]
const unitOf = (s: string) => (/^sq|^चौ|^वर्ग/i.test(s) ? (/f(t|ee|oo)|फ/i.test(s) ? 'sq ft' : /y|गज/i.test(s.slice(2)) ? 'sq yd' : 'sq m') : /^(g|गु)/i.test(s) ? 'guntha' : 'acre')

/** The office of the sub-registrar is in every paper, so "office" alone means nothing. */
const TYPES: [RegExp, string][] = [
  [/\b(flat|apartment)\b(?! owner)|सदनिका|फ्लॅट|फ्लैट/i, 'Apartment'], [/\bshop (?:no|premises|bearing)|\boffice (?:no|premises|unit)|दुकान/i, 'Shop or office'], [/warehouse|godown|industrial shed|गोदाम/i, 'Warehouse'],
  [/bungalow|\bvilla\b|row house|residential house|बंगला|मकान/i, 'House or villa'], [/\bplot\b|\bland\b|survey no|gat no|भूखंड|जमीन|प्लॉट/i, 'Land'],
]
const DEED = /sale deed|deed of (?:absolute )?sale|conveyance deed|deed of conveyance|agreement (?:for|to|of) sale|खरेदी ?खत|विक्री|विक्रय|बिक्री|करारनामा/i

export function guessKind(text: string): string | null {
  if (/loan (?:account|statement|sanction)|sanction letter|home loan|principal outstanding|loan outstanding|sanctioned (?:loan )?amount|कर्ज/i.test(text) && !DEED.test(text.slice(0, 1500))) return 'Loan papers'
  if (DEED.test(text)) return 'Sale deed'
  if (/property tax|house tax|municipal tax|मालमत्ता कर|संपत्ति कर|घरपट्टी/i.test(text)) return 'Property tax receipt'
  if (/stamp duty|e-?stamp|e-?challan|मुद्रांक|स्टा[ंम]प/i.test(text)) return 'Stamp duty receipt'
  if (/registration (?:fee|charge|receipt)|sub[- ]?registrar|नोंदणी फी|पंजीयन|पंजीकरण/i.test(text)) return 'Registration receipt'
  return null
}

export function extractPaper(raw: string, kind: string, today: string): Reading {
  const text = tidy(raw)
  const all: Partial<Record<FieldKey, Read | null>> = {}
  let unit: string | null = null
  const { keys, also } = PAPERS[kind] ?? PAPERS['Other paper']
  const want = (k: FieldKey) => keys.includes(k) || also.includes(k)
  if (want('price')) all.price = rupeesAfter(text, [/(?:total|sale|agreed|entire|full)(?: and [a-z]+)? (?:sale )?consideration/, /(?:sale|purchase) price/, /agreement value/, /\bconsideration\b/, /मोबदला|प्रतिफल|खरेदी किंमत|विक्रय मूल्य|किंमत/], 10000)
  if (want('on')) {
    for (const m of text.matchAll(/(?:date of (?:execution|the deed|registration)|(?:executed|made|entered)[^.]{0,60}?\bon\b|deed (?:dated|date)|\bdated?\b|दिनांक|दि\.)/gi)) {
      const near = text.slice(m.index, m.index + m[0].length + 60)
      const d = dates(near).find(x => x <= today)
      if (d) { all.on = { value: d, from: near.match(/^.*?(?:19|20)\d{2}(?!\d)/)?.[0] ?? near.slice(0, m[0].length) }; break } // stop at the year, before any names
    }
  }
  if (want('area')) {
    const m = AREA.map(re => text.match(re)).find(Boolean)
    if (m) { unit = unitOf(m[3]); all.area = { value: money(Number(m[2].replace(/,/g, ''))), from: m[0].trim() } }
  }
  // A plain "amount" is only trusted on the receipt that is for that one thing.
  const paid = [/(?:total |challan |paid )?amount(?: paid)?/, /एकूण|कुल/]
  if (want('stamp')) all.stamp = rupeesAfter(text, [/stamp duty(?: amount)?(?: paid)?/, /मुद्रांक शुल्क|स्टा[ंम]प (?:शुल्क|ड्यूटी|ड्युटी)/, ...(keys.includes('stamp') ? paid : [])], 100, 60)
  if (want('reg')) all.reg = rupeesAfter(text, [/registration (?:fees?|charges?)/, /नोंदणी (?:फी|शुल्क)|पंजी(?:यन|करण) (?:शुल्क|फीस)/, ...(keys.includes('reg') ? paid : [])], 100, 60)
  if (want('taken')) all.taken = rupeesAfter(text, [/sanction(?:ed)? (?:loan )?(?:amount|limit)/, /loan (?:amount|sanctioned)/, /amount financed/, /disbursed amount/, /मंजूर (?:रक्कम|कर्ज)|कर्ज रक्कम|ऋण राशि/], 10000)
  if (want('loan')) all.loan = rupeesAfter(text, [/(?:principal|loan|total|balance) outstanding/, /outstanding (?:principal|balance|amount|loan)/, /closing balance/, /शिल्लक|बकाया/], 1)
  if (want('irate')) {
    const m = text.match(/(?:rate of interest|interest rate|\broi\b|व्याज ?दर|ब्याज दर)[^%\d]{0,40}(\d{1,2}(?:\.\d+)?)\s*(?:%|per ?cent|टक्के)/i)
    if (m && +m[1] > 0 && +m[1] < 30) all.irate = { value: String(+m[1]), from: m[0].trim() }
  }
  const place = text.match(/(?:situated?|located|lying)(?: and being| and lying| and situated?)?,? (?:at|in) (?:the )?(?:village|mouje|mauje)?[: ]*((?:[A-Z][a-z]{2,} ?){1,2}(?:, ?(?:(?:Taluka|Tal|District|Dist|City)[.:]? ?)?[A-Z][a-z]{2,})?)/)?.[1]
    ?? text.match(/मौजे[: ]+([\u0900-\u097F]{2,})/)?.[1]
  return {
    fields: Object.fromEntries(Object.entries(all).filter(([, v]) => v)) as Reading['fields'], unit,
    type: TYPES.find(([re]) => re.test(text))?.[1] ?? null, place: place ? place.replace(/(?:Taluka|Tal|District|Dist|City)[.:]? ?/g, '').trim() : null,
  }
}

const join = (lines: Line[]) => lines.map(l => l.map(c => c.text).join(' ')).join(' ')

/** The text of a paper, read from the file or, for scans and photos, from the pictures. Throws NeedsPassword for a locked PDF. */
export async function readPaper(file: File, kind: string | null, today: string, password?: string, watch?: Watch): Promise<{ text: string; scanned: boolean }> {
  const enough = (lines: Line[], page: number, of: number) => {
    const text = join(lines), k = kind ?? guessKind(text)
    if (!k) return false
    // A registered deed often opens with its own receipts, so look further before deciding it is only a receipt.
    if (!kind && of > 3 && page < 6 && k !== 'Sale deed' && k !== 'Loan papers') return false
    const { fields } = extractPaper(text, k, today)
    return text.length > 40 && PAPERS[k].keys.every(f => fields[f])
  }
  const { lines, scanned } = await readLines(file, password, enough, 12, watch)
  return { text: join(lines), scanned }
}
export const convertArea = (n: number, from: string, to: string) => Math.round((n * UNITS[from] / UNITS[to]) * 100) / 100
