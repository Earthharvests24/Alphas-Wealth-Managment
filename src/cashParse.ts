import type { Direction } from './cash'
import type { Watch } from './ocr'
import { readLines, type Line } from './policyPdf'
import { date, norm, num, readGrids, text, type Cell, type Grid } from './statements'

type Entry = { on_date: string; detail: string; amount: number; direction: Direction; balance: number | null }
export type Statement = { rows: Entry[]; skipped: number; card: boolean; account: string; /** Entries where the bank's running balance does not add up. Null when there is no balance to check. */ breaks: number | null }

const BANKS: [RegExp, string][] = [
  [/icici/i, 'ICICI'], [/hdfc/i, 'HDFC'], [/state bank of india|\bsbi\b|sbin0/i, 'SBI'], [/axis bank|utib0/i, 'Axis'], [/kotak/i, 'Kotak'], [/idfc/i, 'IDFC FIRST'], [/indusind/i, 'IndusInd'], [/yes bank/i, 'Yes Bank'],
  [/bank of baroda|barb0/i, 'Bank of Baroda'], [/punjab national/i, 'PNB'], [/canara/i, 'Canara'], [/union bank/i, 'Union Bank'], [/federal bank/i, 'Federal'], [/american express|\bamex\b/i, 'American Express'], [/\bau small|au bank/i, 'AU'], [/\brbl\b/i, 'RBL'],
]
/** A name for the account, such as "HDFC account 4321", from the top of the statement and the file's name. */
function accountOf(top: string, file: string, card: boolean) {
  const bank = [top, file].map(s => BANKS.map(([r, n]) => [s.search(r), n] as const).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0])[0]?.[1]).find(Boolean)
  if (!bank) return ''
  const digits = (card ? /card[^\d*x]{0,30}([\dx* -]{8,24}\d{3,5})/i : /(?:a\/c|acct|account)[^\d*x]{0,30}([\dx* -]*\d{4,})/i).exec(top)?.[1].replace(/\D/g, '').slice(-4) ?? ''
  return `${bank} ${card ? 'card' : 'account'}${digits ? ` ${digits}` : ''}`
}
const CARD = /minimum (amount|payment)? ?due|total (amount|payment)? ?due|credit card (statement|number|no)|credit limit/i
const OPENING = /opening balance|brought forward|\bb\/f\b|closing balance|carried forward|\bc\/f\b/i

/** Newest-first statements are turned around, so each balance can be checked against the one before. */
function follow(rows: Entry[]) {
  const breaks = (r: Entry[]) => r.reduce((n, e, i) => { const p = r[i - 1]?.balance; return p == null || e.balance == null ? n : n + Number(Math.abs(p + (e.direction === 'in' ? e.amount : -e.amount) - e.balance) > 0.02) }, 0)
  const known = rows.filter(r => r.balance != null).length
  if (known < 2) return { rows, breaks: null }
  const back = [...rows].reverse(), a = breaks(rows), b = breaks(back)
  return b < a ? { rows: back, breaks: b } : { rows, breaks: a }
}
const day = (c: Cell) => (typeof c === 'number' && c > 36000 && c < 60000 ? new Date(Math.round((c - 25569) * 864e5)).toISOString().slice(0, 10) : date(c))

function fromGrid(grid: Grid) {
  const find = (heads: string[], ...tests: RegExp[]) => { for (const t of tests) { const i = heads.findIndex(h => t.test(h)); if (i >= 0) return i } return -1 }
  for (let i = 0; i < Math.min(grid.length, 80); i++) {
    const heads = grid[i].map(norm)
    const on = find(heads, /^(transaction|txn|tran|trans)( posted)? date/, /^date\b/, /^(value|posting|post) (date|dt)/)
    const what = find(heads, /narration|remarks|description|particulars/, /details|merchant/)
    const out = find(heads, /withdraw|^debit|^dr\b/), into = find(heads, /deposit|^credit(?! card)|^cr\b/), amount = find(heads, /^(transaction |billing |txn )?amount(?!.*sign)/, /^amt/)
    if (on < 0 || what < 0 || (out < 0 || into < 0) && amount < 0) continue
    const sign = find(heads, /sign|^type$|^(cr dr|dr cr|debit credit|credit debit)$|(transaction|txn) type/), bal = find(heads, /balance/)
    const rows: Entry[] = []
    let skipped = 0
    for (const r of grid.slice(i + 1)) {
      const on_date = day(r[on]), detail = text(r[what])
      if (!on_date || OPENING.test(detail)) continue
      const o = out >= 0 && into >= 0 ? num(r[out]) || 0 : 0, d = out >= 0 && into >= 0 ? num(r[into]) || 0 : 0
      const raw = text(r[amount]), v = num(raw.replace(/\s*(cr|dr)\.?$/i, '')), mark = `${raw.match(/(cr|dr)\.?$/i)?.[1] ?? ''} ${text(r[sign])}`
      const [value, direction]: [number, Direction] = out >= 0 && into >= 0 ? (d ? [Math.abs(d), d > 0 ? 'in' : 'out'] : [Math.abs(o), o > 0 ? 'out' : 'in'])
        : [Math.abs(v ?? 0), /\bcr\b|credit/i.test(mark) ? 'in' : /\bdr\b|debit/i.test(mark) || bal < 0 ? ((v ?? 0) < 0 ? 'in' : 'out') : (v ?? 0) < 0 ? 'out' : 'in']
      if (!value) { skipped++; continue }
      const b = text(r[bal]), balance = num(b.replace(/\s*(cr|dr)\.?$/i, ''))
      rows.push({ on_date, detail, amount: value, direction, balance: balance == null ? null : /dr\.?$/i.test(b) ? -Math.abs(balance) : balance })
    }
    return { rows, skipped, top: grid.slice(0, i).flat().map(text).join(' '), noBalance: bal < 0 }
  }
  return null
}

const START = /^(?:\d{1,5}\s+)?(\d{1,2}[-/. ](?:\d{1,2}|[a-z]{3,9})[-/., ']+\d{2,4})(?=\D|$)/i
const MONEY = /([+-]\s*)?(?:₹|rs\.?|inr|\bC\s)?\s*(?<![\d.,/])(\d[\d,]*\.\d{2})(?![\d.])\s*(\(?(?:cr|dr)\.?\)?(?![a-z]))?/gi
/** Marks where a PDF broke a line, which can be in the middle of a word. */
export const WRAP = '\u2028'
const FURNITURE = /page \d|^\s*\d+\s*of\s*\d+|statement (of|period|summary)|customer (id|care)|registered office|this is a (system|computer)|generated on|^total\b|^legends?\b|toll.?free|www\.|closing balance/i

function fromLines(lines: Line[], card: boolean) {
  type Money = { v: number; mark: string; x1: number }
  const rows: Entry[] = [], open: { e: Entry; own: boolean }[] = []
  let outX: number | null = null, inX: number | null = null, balance: number | null = null, skipped = 0, orphans: string[] = [], centred = false, fresh = false, first = -1
  const top = new Set<string>()
  const settle = (next: { e: Entry; own: boolean } | null) => {
    const last = open.at(-1)
    // Some banks centre the wording around the date, so what lies between two entries belongs half to each.
    const cut = centred && next ? (fresh ? 0 : Math.ceil(orphans.length / 2)) : fresh ? 0 : orphans.length
    if (last) last.e.detail = [last.e.detail, ...orphans.slice(0, Math.min(cut, 4))].join(WRAP).trim()
    if (next && centred) next.e.detail = [...orphans.slice(last ? cut : -2), next.e.detail].join(WRAP).trim()
    orphans = []; fresh = false
  }
  lines.forEach((line, n) => {
    const whole = line.map(c => c.text).join('  '), start = whole.match(START), on_date = start && date(start[1])
    const money: Money[] = line.flatMap(c => [...c.text.matchAll(MONEY)].map(m => ({ v: Number(m[2].replace(/,/g, '')), mark: `${m[1] ?? ''}${m[3] ?? ''}`, x1: c.x1 })))
    const w = line.find(c => /withdraw|^debits?\b/i.test(c.text)), d = line.find(c => /deposit|^credits?\b/i.test(c.text))
    if (w && d && w !== d && !on_date) { outX = w.x1; inX = d.x1; if (open.length) { settle(null); fresh = true } orphans = []; return }
    if (OPENING.test(whole) && money.length) { if (/opening|forward|b\/f/i.test(whole) && balance == null) balance = money.at(-1)!.v; return }
    if (!on_date || !money.length) {
      // Page headings repeat what stood above the first entry.
      if (first < 0) top.add(whole); else if (top.has(whole)) return
      if (outX != null || open.length) { if (!money.length && !FURNITURE.test(whole) && whole.length > 2 && whole.length < 160 && (!on_date || whole.length > 24)) { orphans.push(whole); if (!open.length) centred = true } }
      return
    }
    const detail = whole.slice(start[0].length).replace(MONEY, ' ').replace(/^\s*\|?\s*(\d{1,2}:\d{2}(:\d{2})?)?\s*(\d{1,2}[-/. ](\d{1,2}|[a-z]{3})[-/. ]\d{2,4})?/i, ' ').replace(/\s[+-]?\s*(₹|rs\.?|\bC\b)\s*(?=\s|$)/gi, ' ').trim()
    let amount: Money | undefined, direction: Direction | null = null, after: number | null = null
    if (card) { amount = money.at(-1)!; direction = /cr|\+/i.test(amount.mark) ? 'in' : 'out' }
    else {
      const b = money.length > 1 ? money.at(-1)! : null
      amount = (b ? money.slice(0, -1).filter(m => m.v) : money).at(-1)
      after = b ? (/dr/i.test(b.mark) ? -b.v : b.v) : null
      if (amount) {
        const v = amount.v, was = balance, now = after
        if (/cr/i.test(amount.mark)) direction = 'in'; else if (/dr/i.test(amount.mark)) direction = 'out'
        else if (outX != null && inX != null) direction = Math.abs(amount.x1 - inX) < Math.abs(amount.x1 - outX) ? 'in' : 'out'
        // The running balance settles it, whichever way the statement is ordered.
        if (was != null && now != null) { if (Math.abs(was + v - now) < 0.02) direction = 'in'; else if (Math.abs(was - v - now) < 0.02) direction = 'out' }
      }
      if (after != null) balance = after
    }
    if (!amount?.v || !direction) { skipped++; return }
    const e: Entry = { on_date, detail, amount: amount.v, direction, balance: after }
    if (first < 0) first = n
    const next = { e, own: detail.length > 2 }
    settle(next); open.push(next); rows.push(e)
  })
  settle(null)
  // Newest first: each balance is the one after its own entry, so compare with the row below instead.
  if (!card && rows.length > 1 && rows[0].on_date > rows.at(-1)!.on_date) rows.forEach((e, i) => { const was = rows[i + 1]?.balance; if (was == null || e.balance == null) return; if (Math.abs(was + e.amount - e.balance) < 0.02) e.direction = 'in'; else if (Math.abs(was - e.amount - e.balance) < 0.02) e.direction = 'out' })
  return { rows, skipped, top: lines.slice(0, Math.max(first, 0)).map(l => l.map(c => c.text).join(' ')).join(' ') }
}

export async function readStatement(file: File, password?: string, watch?: Watch): Promise<Statement> {
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer()), pdf = String.fromCharCode(...head).startsWith('%PDF')
  if (pdf || file.type.startsWith('image/')) {
    const source = pdf ? file : await (await import('./ocr')).asPdf([file])
    const isCard = (lines: Line[]) => { const s = lines.map(l => l.map(c => c.text).join(' ')).join('\n'); return CARD.test(s) && !lines.some(l => l.some(c => /withdraw/i.test(c.text)) && l.some(c => /deposit/i.test(c.text))) }
    const { lines, scanned } = await readLines(source, password, (all, page, of) => page >= of && fromLines(all, isCard(all)).rows.length > 0, 12, watch, 80)
    const card = isCard(lines), r = fromLines(lines, card)
    if (!r.rows.length) throw new Error(scanned ? 'No payments could be read from this scan. Download the statement from your bank as Excel, CSV or PDF instead.' : 'No payments were found in this PDF. Try the Excel or CSV version from your bank.')
    const f = follow(r.rows)
    return { rows: f.rows, breaks: f.breaks, skipped: r.skipped, card, account: accountOf(r.top || lines.slice(0, 40).map(l => l.map(c => c.text).join(' ')).join(' '), file.name, card) }
  }
  for (const grid of await readGrids(file)) {
    const r = fromGrid(grid)
    if (!r?.rows.length) continue
    const card = r.noBalance && (CARD.test(r.top) || /card/i.test(r.top + file.name)), f = follow(r.rows)
    return { rows: f.rows, breaks: f.breaks, skipped: r.skipped, card, account: accountOf(r.top, file.name, card) }
  }
  throw new Error('No payments table found. The file needs columns for date, details, and money in and out.')
}
