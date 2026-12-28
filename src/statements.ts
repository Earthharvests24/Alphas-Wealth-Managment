import Papa from 'papaparse'
import readXlsx from 'read-excel-file/browser'

export type HoldingRow = { name: string; units: number | null; invested: number; value: number; code: string | null; isin: string | null; day_change: number | null; booked: number | null }
export type TradeRow = { name: string; code: string | null; isin: string | null; traded_on: string; side: 'buy' | 'sell'; units: number; price: number }
export type SaleRow = { asset: string; bought_on: string | null; sold_on: string; gain: number; term: 'short' | 'long' }
/** What the statement covers, judged by its name column ("Scheme Name" or "Stock Name"). */
export type Covers = 'stock' | 'mutual_fund' | null
export type Parsed<T> = { rows: T[]; skipped: number; covers: Covers }
/** otherTax: debt fund and intraday sales, which equity tax rules do not fit. emptyFy: a valid year with no sales. */
export type ParsedSales = Parsed<SaleRow> & { otherTax: number; emptyFy: number | null }

export type Cell = string | number | boolean | Date | null | undefined
export type Grid = Cell[][]

/** Brokers often name text or web-page tables ".xls", so go by what the file holds, not its name. */
export async function readGrids(file: File): Promise<Grid[]> {
  const buf = await file.arrayBuffer()
  const head = new Uint8Array(buf.slice(0, 4))
  const starts = (...bytes: number[]) => bytes.every((v, i) => head[i] === v)
  if (starts(0x50, 0x4b)) return (await readXlsx(file)).map(s => s.data as Grid)
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) {
    try { return (await import('./oldExcel')).readOldExcel(buf) }
    catch { throw new Error('This Excel file has a password or could not be read. Open it in Excel, save it as .xlsx without a password, then choose that file.') }
  }
  if (starts(0x25, 0x50, 0x44, 0x46)) throw new Error('This is a PDF. Download the Excel or CSV version of this report instead.')

  const encoding = starts(0xff, 0xfe) ? 'utf-16le' : starts(0xfe, 0xff) ? 'utf-16be' : 'utf-8'
  const content = new TextDecoder(encoding).decode(buf)
  if (/<table[\s>]/i.test(content)) {
    const doc = new DOMParser().parseFromString(content, 'text/html')
    return [...doc.querySelectorAll('table')].map(t => [...t.rows].map(r => [...r.cells].map(c => c.textContent)))
  }
  const delimiter = content.includes('\t') ? '\t' : ''
  return [Papa.parse<string[]>(content, { skipEmptyLines: true, delimiter }).data]
}

export const text = (c: Cell) => (c == null ? '' : String(c).trim())
export const norm = (c: Cell) => text(c).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

export function num(c: Cell): number | null {
  if (typeof c === 'number') return c
  const s = text(c).replace(/₹|rs\.?|inr|,|\s/gi, '')
  const neg = /^\(.*\)$/.test(s)
  const v = s.replace(/[()]/g, '').replace('−', '-')
  return v === '' || Number.isNaN(Number(v)) ? null : neg ? -Number(v) : Number(v)
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** Indian statements write day first. */
export function date(c: Cell): string | null {
  if (c instanceof Date) return c.toISOString().slice(0, 10)
  const s = text(c)
  let y = 0, m = 0, d = 0, r: RegExpMatchArray | null
  if ((r = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [y, m, d] = [+r[1], +r[2], +r[3]]
  else if ((r = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2,4})/))) [d, m, y] = [+r[1], +r[2], +r[3]]
  else if ((r = s.match(/^(\d{1,2})[-/ ]([a-z]{3})[a-z]*[-/ ,]+(\d{2,4})/i))) [d, m, y] = [+r[1], MONTHS.indexOf(r[2].toLowerCase()) + 1, +r[3]]
  if (y < 100) y += 2000
  const t = new Date(Date.UTC(y, m - 1, d))
  return m && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null
}

type Fields = Record<string, RegExp[]>

type Cols = Record<string, number>
function matchHeader(row: Cell[], fields: Fields, required: string[][]): Cols | null {
  const heads = row.map(norm)
  const cols: Cols = {}
  for (const [field, patterns] of Object.entries(fields)) {
    for (const p of patterns) {
      const c = heads.findIndex(h => p.test(h))
      if (c >= 0) { cols[field] = c; break }
    }
  }
  return required.every(options => options.some(f => f in cols)) ? cols : null
}

const coversOf = (heading: Cell): Covers =>
  /^(scheme|fund)/.test(norm(heading)) ? 'mutual_fund' : /^(stock|company|scrip)/.test(norm(heading)) ? 'stock' : null

/** Statements open with account details, so look for the first row that holds every required heading. */
function findTable(grids: Grid[], fields: Fields, required: string[][]) {
  for (const grid of grids) {
    for (let i = 0; i < Math.min(grid.length, 60); i++) {
      const cols = matchHeader(grid[i], fields, required)
      if (cols) return { cols, body: grid.slice(i + 1), covers: coversOf(grid[i][cols.name]) }
    }
  }
  return null
}

const isTotal = (name: string) => /^(grand )?(sub ?)?total\b/i.test(name)

export async function parseHoldings(file: File): Promise<Parsed<HoldingRow>> {
  const table = findTable(await readGrids(file), {
    name: [/^(stock|scheme|fund|company|security|scrip) ?name$/, /^(stock|scheme|fund|company|security|scrip|symbol|name)$/, /^stock symbol$/],
    units: [/^(quantity|qty|units|total quantity|balance units)$/, /^(qty|quantity|units)\b/],
    avg: [/^(average|avg)\b.*(price|cost|nav|value)?/],
    invested: [/^invested( value| amount)?$/, /^(buy value|value at cost|investment value|cost value|total cost)$/],
    price: [/^(current|closing|market|last)( market)? (price|nav)$/, /^(cmp|ltp|nav)$/],
    value: [/^(current|closing|market|present)( market)? value$/, /^value at (market|current|closing) price$/, /^value$/],
    code: [/^(stock |trading )?symbol$/, /^(stock|scrip) code$/], isin: [/^isin\b/],
    day: [/^(day s? ?)?change over prev/], booked: [/^reali[sz]ed (p l|profit|gain|pnl)/],
  }, [['name'], ['value', 'price'], ['invested', 'avg']])
  if (!table) throw new Error('No holdings table found. The file needs columns for name, invested or average cost, and current value.')
  const { cols, body, covers } = table
  const rows: HoldingRow[] = []
  let skipped = 0
  for (const r of body) {
    const name = text(r[cols.name])
    if (!name || isTotal(name)) continue
    const units = num(r[cols.units])
    const per = (c: number) => { const v = num(r[c]); return v == null || units == null ? null : v * units }
    const value = num(r[cols.value]) ?? per(cols.price)
    const invested = num(r[cols.invested]) ?? per(cols.avg)
    if (value == null || invested == null || value < 0 || invested < 0) { skipped++; continue }
    if (value === 0 && !units) continue
    rows.push({ name, units, invested, value, code: text(r[cols.code]) || null, isin: text(r[cols.isin]) || null, day_change: num(r[cols.day]), booked: num(r[cols.booked]) })
  }
  if (!rows.length) throw new Error('The table was found, but no rows could be read.')
  return { rows, skipped, covers }
}

const TRADE_FIELDS: Fields = {
  name: [/^(stock|scheme|fund|company|security|scrip) ?name$/, /^(stock|scheme|fund|company|security|scrip|name)$/, /^(stock )?symbol$/],
  code: [/^(stock |trading )?symbol$/, /^(stock|scrip) code$/], isin: [/^isin\b/],
  on: [/^(transaction|trade|execution|order|purchase|nav|allotment|deal)( execution)? date\b/, /^date\b/],
  side: [/^(action|buy sell|side|type|(transaction|trade|order) type|transaction)$/],
  units: [/^(quantity|qty|units|(executed|traded|filled|trade) (quantity|qty)|units allotted)$/],
  price: [/^(transaction|trade|execution|executed|average|avg)? ?(price|rate|nav)\b/, /^nav\b/],
  amount: [/^(value|amount|(trade|transaction|order|total) (value|amount))\b/],
  status: [/^(order |transaction )?status$/],
}
const BUY = /^(b|buy|bought|purchase|sip|allot|switch ?in|additional|bonus|reinvest|dividend reinvest|transfer in)/
const SELL = /^(s|sell|sold|sale|redeem|redemption|switch ?out|swp|transfer out)\b/

/** Reads dated purchases and sales: ICICI Direct's transactions file, or Groww's order history. */
export async function parseTrades(file: File): Promise<Parsed<TradeRow>> {
  const table = findTable(await readGrids(file), TRADE_FIELDS, [['name'], ['on'], ['side'], ['units'], ['price', 'amount']])
  if (!table) throw new Error('No transactions found. The file needs columns for name, date, buy or sell, quantity, and price.')
  const { cols, body, covers } = table
  const rows: TradeRow[] = []
  let skipped = 0
  for (const r of body) {
    const name = text(r[cols.name])
    if (!name || isTotal(name) || r.filter(c => text(c)).length < 3) continue
    if (cols.status != null && /cancel|reject|fail|pending|expired/i.test(text(r[cols.status]))) continue
    const kind = norm(r[cols.side]), units = num(r[cols.units]), amount = num(r[cols.amount]), traded_on = date(r[cols.on])
    const side = SELL.test(kind) ? 'sell' : BUY.test(kind) ? 'buy' : null
    const price = num(r[cols.price]) ?? (amount != null && units ? Math.abs(amount / units) : null)
    if (!side || !units || price == null || price < 0 || !traded_on) { skipped++; continue }
    rows.push({ name, code: text(r[cols.code]) || null, isin: text(r[cols.isin]) || null, traded_on, side, units: Math.abs(units), price })
  }
  if (!rows.length) throw new Error('The table was found, but no transactions could be read.')
  return { rows, skipped, covers }
}

const SALE_FIELDS: Fields = {
  asset: [/^(stock|scheme|fund|company|security|scrip) ?name$/, /^(stock|scheme|fund|company|security|scrip|symbol|name)$/, /^stock symbol$/],
  bought: [/^(buy|purchase|purchased|acquisition) date$/, /^date of (purchase|acquisition)$/],
  sold: [/^(sell|sale|sold|redeem|redemption) date$/, /^date of (sale|redemption|transfer)$/],
  gain: [/^(realised|realized) (p l|profit|gain|pnl)/, /^(profit|gain)( or)? loss$/, /^(p l|pnl|gain|profit|capital gain)$/],
  st: [/^(short term|stcg)\b/],
  lt: [/^(long term|ltcg)\b/],
}

/** A statement can hold several titled sections, each with its own headings, and any of them can be empty. */
export async function parseSales(file: File): Promise<ParsedSales> {
  const rows: SaleRow[] = []
  let skipped = 0, otherTax = 0, found = false
  let covers: Covers = null, emptyFy: number | null = null
  for (const grid of await readGrids(file)) {
    let cols: Cols | null = null
    let section = ''
    for (const r of grid) {
      const filled = r.filter(c => text(c))
      if (!filled.length) continue
      const header = matchHeader(r, SALE_FIELDS, [['asset'], ['sold'], ['gain', 'st', 'lt']])
      if (header) { cols = header; found = true; covers ??= coversOf(r[header.asset]); continue }
      if (filled.length === 1) {
        section = text(filled[0])
        const fy = section.match(/\b(?:FY|financial year)\D{0,3}(\d{4})/i)
        if (fy) emptyFy ??= Number(fy[1])
        continue
      }
      if (!cols) continue
      const asset = text(r[cols.asset])
      if (!asset || isTotal(asset)) continue
      const sold_on = date(r[cols.sold]), bought_on = date(r[cols.bought])
      const st = num(r[cols.st]), lt = num(r[cols.lt])
      const gain = num(r[cols.gain]) ?? (st != null || lt != null ? (st ?? 0) + (lt ?? 0) : null)
      const term = lt ? 'long' : st ? 'short' : sold_on && bought_on ? (heldOverAYear(bought_on, sold_on) ? 'long' : 'short') : null
      if (!sold_on || gain == null || !term) { skipped++; continue }
      if (/\bdebt\b|intraday|speculat/i.test(section)) { otherTax++; continue }
      rows.push({ asset, bought_on, sold_on, gain, term })
    }
  }
  if (!found) throw new Error('No sales table found. The file needs columns for name, sell date, and gain or profit.')
  if (!rows.length && skipped) throw new Error('The table was found, but no rows could be read.')
  if (!rows.length && otherTax) throw new Error('This file only has debt fund or intraday sales, which are not supported yet.')
  if (!rows.length && emptyFy == null) throw new Error('This statement lists no sales, so there is nothing to import.')
  return { rows, skipped, covers, otherTax, emptyFy: rows.length ? null : emptyFy }
}

export function heldOverAYear(bought: string, sold: string) {
  return sold > `${+bought.slice(0, 4) + 1}${bought.slice(4)}`
}

/** Reads the latest balance from a bank account statement, which may list the newest or the oldest entry first. */
export async function parseBalance(file: File): Promise<{ balance: number; on: string }> {
  const table = findTable(await readGrids(file), {
    on: [/^(transaction|txn|tran|post(ing)?) date\b/, /^(value )?date\b/],
    balance: [/^(closing |running |available |account )?balance\b/],
  }, [['on'], ['balance']])
  if (!table) throw new Error('No balance found. The statement needs a table with a date and a balance on each line.')
  const rows = table.body.flatMap(r => {
    const s = text(r[table.cols.balance]), on = date(r[table.cols.on]), n = num(s.replace(/\s*\(?(cr|dr)\.?\)?$/i, ''))
    return on && n != null ? [{ on, balance: /dr\.?\)?$/i.test(s) ? -Math.abs(n) : n }] : []
  })
  if (!rows.length) throw new Error('The table was found, but no balance could be read.')
  const first = rows[0], last = rows.at(-1)!
  const latest = last.on >= first.on ? last : first
  if (latest.balance < 0) throw new Error('This account is overdrawn, and the dashboard cannot record money you owe yet.')
  return latest
}
