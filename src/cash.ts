import { cashParts, check, clearSample, healthCover, localToday, sum, supabase, type Portfolio } from './data'
import { goalsOf, linkedOf, linkKey, neededSip, shareFor, yearsLeft } from './goalPlan'
import { propertiesOf } from './propertyData'
import { profileOf } from './riskProfile'
import { matchSlips, slipOf, slipsOf } from './slip'

export type Direction = 'in' | 'out'
export type Flow = { id: number; account: string; kind: 'bank' | 'card' | 'typed'; on_date: string; detail: string; payee: string; amount: number; direction: Direction; category: string; chosen: boolean; monthly: boolean }
export type FlowRow = Pick<Flow, 'on_date' | 'detail' | 'payee' | 'amount' | 'direction' | 'category' | 'chosen'>

export const UNSORTED = 'Not sorted yet', INVEST = 'Investments', BILL = 'Credit card bill', MOVE = 'Own transfers', ONCE = 'Large one-time cost'
export const EARN = ['Salary', 'Business income', 'Rent received', 'Interest', 'Dividends', 'Other income']
export const NEEDS = ['Rent', 'Loan EMIs', 'Groceries', 'Petrol and transport', 'Bills and recharges', 'Health', 'Insurance', 'Education', 'Taxes', 'Bank charges']
export const WANTS = ['Eating out', 'Travel', 'Shopping', 'Fun and subscriptions', 'Family and people', 'Cash withdrawn', BILL, UNSORTED]
export type Sort = 'earn' | 'spend' | 'invest' | 'move' | 'once'
export const sortOf = (c: string): Sort => EARN.includes(c) ? 'earn' : c === INVEST ? 'invest' : c === MOVE ? 'move' : c === ONCE ? 'once' : 'spend'
export const ALL = [...EARN, ...NEEDS, ...WANTS, INVEST, MOVE, ONCE]

// ---------- Sorting payments ----------

const INVESTING = /mutual ?f|\bmf\b|\bsip\b|groww|nextbillion|zerodha|upstox|kuvera|indmoney|smallcase|angel ?(one|broking)|indian clearing|\biccl\b|\bnsccl\b|nse clearing|bse ?star|icici ?direct|icici sec|\bisec\b|asset manag|\bamc\b|\bppf\b|\bnps\b|\bepf\b|sukanya|recurring dep|\brd inst|fixed dep|\bfd\b|term dep|sovereign gold/i
const RULES: [RegExp, string][] = [
  [/credit ?card|\bcc ?(bill|pay|pmt)|card ?pay|\bcred\b|cred\.club|cred club/i, BILL],
  [INVESTING, INVEST],
  [/\bself\b|own a(ccount|\/c)|\bsweep\b/i, MOVE],
  [/netflix|hotstar|spotify|prime ?video|amazon ?prime|youtube|google ?play|apple\.com|itunes|bookmyshow|\bpvr\b|\binox\b|sony ?liv|zee5|playstation|subscription/i, 'Fun and subscriptions'],
  [/insur|\blic\b|lic of india|hdfc life|sbi life|max life|icici pru|star health|niva bupa|policybazaar|\backo\b|\bpremium\b/i, 'Insurance'],
  [/\bemi\b|\bloan|home ?fin|housing fin|bajaj fin/i, 'Loan EMIs'],
  [/income ?tax|advance ?tax|property ?tax|\bcbdt\b|\bgst (pay|pmt)|tin.?nsdl/i, 'Taxes'],
  [/\brent\b|house ?rent|nobroker|landlord|housing society|maintenance/i, 'Rent'],
  [/petrol|diesel|\bfuel|hindustan petro|\bhpcl\b|indian ?oil|\biocl?\b|bharat petro|\bbpcl\b|\bshell\b|nayara|fastag|\btoll\b|parking|\buber\b|\bola\b|olacabs|rapido|metro ?rail|\bdmrc\b|namma yatri/i, 'Petrol and transport'],
  [/blinkit|grofers|zepto|instamart|big ?basket|\bbb ?daily|\bd ?mart\b|avenue super|jio ?mart|reliance (fresh|smart)|nature.?s basket|grocer|kirana|super ?mar(ke)?t|\bmilk\b|dairy|vegetable|\bfruits?\b|country delight|licious/i, 'Groceries'],
  [/irctc|make ?my ?trip|\bmmt\b|goibibo|cleartrip|\byatra\b|ixigo|indigo|air ?india|akasa|spicejet|airbnb|booking\.com|agoda|\boyo\b|\bhotels?\b|resort|redbus|\brailway|\btravels?\b/i, 'Travel'],
  [/swiggy|zomato|restaurant|\bcafe|coffee|starbucks|domino|pizza|mcdonald|\bkfc\b|burger|eatsure|\bfoods?\b|bakery|biryani|barbeque|\bdhaba|\bchai\b|kitchen/i, 'Eating out'],
  [/electric|bescom|msedcl|mahadiscom|tata power|adani (elec|gas)|\bbses\b|torrent (power|gas)|\bjio\b|airtel|vodafone|\bbsnl\b|broadband|fibernet|hathway|recharge|\bgas\b|indane|water (bill|board)|\bdth\b|tata (sky|play)|\bbbps\b|bill ?desk|bill ?pay/i, 'Bills and recharges'],
  [/hospital|clinic|pharma|medical|medicine|apollo|\b1mg\b|netmeds|diagnos|path ?lab|dental|cult\.?fit|\bgym\b|practo/i, 'Health'],
  [/school|college|university|tuition|academy|\bbyju|coursera|udemy|education/i, 'Education'],
  [/amazon|amzn|flipkart|myntra|\bajio\b|nykaa|meesho|croma|reliance (digital|trends|retail)|decathlon|\bikea\b|shoppers stop|westside|zudio|\bzara\b|tanishq|\bmall\b|\bstores?\b|fashion|tata ?cliq|pepperfry/i, 'Shopping'],
  [/\batm\b|cash wdl|cash withdraw|\bnfs\b|\batw\b|\bnwd\b|\bcwdr\b/i, 'Cash withdrawn'],
  [/charge|\bfees?\b|interest|\b[isc]gst\b|penal|late pay/i, 'Bank charges'],
]
export function categorise(detail: string, direction: Direction, kind: Flow['kind']): string {
  const hit = (rules = RULES) => rules.find(([r]) => r.test(detail))?.[1]
  if (kind === 'card') return direction === 'in' && !/refund|reversal|cashback/i.test(detail) && /payment|autopay|bbps|neft|imps|upi|thank|received/i.test(detail) ? BILL : hit(RULES.slice(1)) ?? UNSORTED
  if (direction === 'out') return hit() ?? UNSORTED
  if (/salary|\bsal\b|payroll|wages|stipend/i.test(detail)) return 'Salary'
  if (/dividend|\bdiv\b/i.test(detail)) return 'Dividends'
  if (/refund|reversal|returned/i.test(detail)) return hit() ?? UNSORTED
  if (/\bself\b|own a(ccount|\/c)|\bsweep\b|loan (disb|cr)/i.test(detail)) return MOVE
  if (/interest|\bint\b[ .:]*(pd|paid|cr)|\bint\.pd/i.test(detail)) return 'Interest'
  if (INVESTING.test(detail) || /redemption|redeem|maturity/i.test(detail)) return INVEST
  if (/\brent\b/i.test(detail)) return 'Rent received'
  const shop = hit(RULES.filter(([, c]) => ['Groceries', 'Eating out', 'Travel', 'Shopping', 'Petrol and transport'].includes(c)))
  return shop ?? 'Other income'
}

const NOISE = /^(upi|upiout|upiin|neft|imps|rtgs|ach|nach|ecs|pos|ecom|vps|vsi|iin|bil|bill|onl|inft|inf|mmt|mbk|ib|inb|cms|clg|chq|dr|cr|d|c|to|by|from|txn|trf|transfer|transfer to|transfer from|to transfer|by transfer|p2a|p2m|p2v|ref|no|na|null|collect|pay|payment|payment from ph.*|payment for.*|sent using.*|upi (transaction|payment).*|[a-z]+ bank( .*)?|bank of .*|union bank.*|[a-z]{4}0[a-z0-9]{6}|ybl|axl|ibl|paytm|okaxis|oksbi|okicici|okhdfcbank|india|mumbai|in)$/i
/** Who the money went to or came from, picked out of the bank's own wording. */
export function payeeOf(detail: string) {
  for (const raw of detail.split(/[/\\|:*;]+|-(?=\D)|(?<=\D)-|\s{2,}/)) {
    let s = raw.replace(/@.*$/, '').replace(/^(upi|pos|neft|imps|rtgs|ach [dc]|nach|by transfer|to transfer)\b[\s-]*/i, '').replace(/\S*\d{4,}\S*/g, ' ').replace(/[^\p{L}\d&.' ]+/gu, ' ').replace(/\s+/g, ' ').trim()
    if (s.length < 3 || NOISE.test(s) || !/\p{L}{3}/u.test(s)) continue
    s = s.split(' ').slice(0, 4).join(' ')
    return s === s.toUpperCase() || s === s.toLowerCase() ? s.toLowerCase().replace(/(^|\s)\p{L}/gu, c => c.toUpperCase()) : s
  }
  return ''
}
/** Long numbers are account, card or phone numbers, and are not needed. */
export const tidyDetail = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/\d{7,}/g, m => `…${m.slice(-4)}`).slice(0, 160)

/** Sorts statement rows, using any choice made before for the same payee. */
export function sortRows(rows: { on_date: string; detail: string; amount: number; direction: Direction }[], kind: Flow['kind'], known: Flow[]): FlowRow[] {
  const choices = new Map(known.filter(f => f.chosen && f.payee && f.category !== ONCE).map(f => [`${f.payee}|${f.direction}`, f.category]))
  return rows.map(r => {
    // A line break in a PDF can split a word, so try the wording both ways.
    const [spaced, joined] = [' ', ''].map(v => r.detail.replaceAll('\u2028', v))
    let type = categorise(spaced, r.direction, kind), read = spaced
    if (spaced !== joined && [UNSORTED, 'Other income'].includes(type)) { type = categorise(joined, r.direction, kind); read = joined }
    const payee = payeeOf(read), mine = choices.get(`${payee}|${r.direction}`)
    return { on_date: r.on_date, amount: r.amount, direction: r.direction, payee, detail: tidyDetail(read) || 'No details', category: mine ?? type, chosen: mine != null }
  })
}

// ---------- Saving ----------

export async function importFlows(account: string, kind: 'bank' | 'card', file: string, rows: FlowRow[]) {
  const { data, error } = await supabase!.rpc('import_cashflow', { p_account: account, p_kind: kind, p_file_name: file, p_rows: rows })
  if (error) throw new Error(error.message)
  return data as number
}
export async function typeFlow(row: Pick<Flow, 'on_date' | 'detail' | 'amount' | 'direction' | 'category' | 'monthly'>) {
  await clearSample()
  check(await supabase!.from('cashflow').insert({ ...row, account: 'Typed in', kind: 'typed', payee: row.detail, chosen: true }))
}
export async function moveFlows(rows: Flow[], category: string) {
  for (let i = 0; i < rows.length; i += 100) check(await supabase!.from('cashflow').update({ category, chosen: true }).in('id', rows.slice(i, i + 100).map(r => r.id)))
}
export async function deleteFlows(rows: Flow[], whole: boolean) {
  const { account, kind } = rows[0], t = supabase!.from('cashflow').delete()
  check(await (whole ? t.eq('account', account).eq('kind', kind) : t.in('id', rows.map(r => r.id))))
  if (whole && kind !== 'typed') check(await supabase!.from('imports').delete().eq('source', `${account} statement`))
}

/** The bank's own wording, or what a salary slip said. */
export const wording = (f: Flow) => { const x = slipOf(f); return x ? `Salary slip for ${x.month}` : f.detail }

// ---------- Adding it up ----------

const monthOf = (d: string) => d.slice(0, 7)
const before = (m: string) => { const [y, n] = m.split('-').map(Number); return n === 1 ? `${y - 1}-12` : `${y}-${String(n - 1).padStart(2, '0')}` }

export type Books = { rows: Flow[]; months: string[]; full: string[]; skippedBills: Flow[]; paired: Flow[]; /** Bank entry behind each salary slip, by the slip's id. */ slips: Map<number, Flow> }
/**
 * Works out what counts. A card bill is left out when that card's own statement covers the month before, because the
 * purchases are already counted one by one. Money that leaves one bank account and reaches another is a transfer.
 */
export function booksOf(flows: Flow[]): Books {
  const cardMonths = new Set(flows.filter(f => f.kind === 'card').map(f => monthOf(f.on_date)))
  const slips = matchSlips(flows), paid = new Set([...slips.values()].map(f => f.id))
  const loose = (f: Flow) => f.kind === 'bank' && !f.chosen && !paid.has(f.id) && f.amount >= 1000 && ['Other income', UNSORTED].includes(f.category)
  const arrivals = flows.filter(f => loose(f) && f.direction === 'in'), pairs = new Set<number>()
  for (const out of flows) if (loose(out) && out.direction === 'out') {
    const match = arrivals.find(a => !pairs.has(a.id) && a.account !== out.account && a.amount === out.amount && Math.abs(Date.parse(a.on_date) - Date.parse(out.on_date)) <= 3 * 864e5)
    if (match) { pairs.add(out.id); pairs.add(match.id) }
  }
  const skippedBills = flows.filter(f => f.category === BILL && (f.kind === 'card' ? f.direction === 'in' : cardMonths.has(before(monthOf(f.on_date)))))
  const skip = new Set(skippedBills.map(f => f.id))
  const rows = flows.map(f => (pairs.has(f.id) || skip.has(f.id) || slips.has(f.id) ? { ...f, category: MOVE } : paid.has(f.id) ? { ...f, category: 'Salary' } : f))
  const dated = flows.filter(f => !f.monthly).sort((a, b) => a.on_date.localeCompare(b.on_date))
  const months = [...new Set(dated.map(f => monthOf(f.on_date)))].sort()
  if (!months.length && flows.length) months.push(monthOf(localToday()))
  // The first and last months are often only partly covered by the statements. Without statements, every month counts.
  const stated = dated.filter(f => f.kind !== 'typed'), first = stated[0]?.on_date, last = stated.at(-1)?.on_date
  let full = months.filter(m => !(first && last && (m < monthOf(first) || m > monthOf(last)))).filter(m => !(first && m === monthOf(first) && +first.slice(8) > 7) && !(last && m === monthOf(last) && +last.slice(8) < 24)).slice(-6)
  if (!full.length) full = months.slice(-1)
  return { rows, months, full, skippedBills: skippedBills.filter(f => f.kind !== 'card'), paired: flows.filter(f => pairs.has(f.id)), slips }
}

export type Line = { category: string; amount: number; rows: Flow[] }
export type Sheet = { earned: number; spent: number; invested: number; left: number; earn: Line[]; spend: Line[]; once: number; months: number; monthlyRows: Flow[] }
/** One month, or the monthly average of several. Large one-time costs are shown for a month but kept out of an average. */
export function sheetOf(b: Books, months: string[]): Sheet {
  const n = months.length || 1, wanted = new Set(months), by = new Map<string, Line>()
  let invested = 0, once = 0
  // A salary typed in for every month steps aside in months that have a slip.
  const slipMonths = new Set(slipsOf(b.rows).map(s => s.x.month)), open = months.filter(m => !slipMonths.has(m)).length / n
  const inView = b.rows.filter(f => f.monthly || wanted.has(monthOf(f.on_date)))
  for (const f of inView) {
    const sort = sortOf(f.category), v = (sort === 'earn') === (f.direction === 'in') ? f.amount : -f.amount, share = f.monthly ? v * (f.category === 'Salary' ? open : 1) : v / n
    if (sort === 'move') continue
    if (sort === 'invest') { invested += share; continue }
    if (sort === 'once') { once += share; if (n > 1) continue }
    const line = by.get(f.category) ?? { category: f.category, amount: 0, rows: [] }
    line.amount += share; line.rows.push(f); by.set(f.category, line)
  }
  const lines = [...by.values()].sort((x, y) => y.amount - x.amount), earn = lines.filter(l => sortOf(l.category) === 'earn'), spend = lines.filter(l => sortOf(l.category) !== 'earn')
  const earned = sum(earn, l => l.amount), spent = sum(spend, l => l.amount)
  return { earned, spent, invested, left: earned - spent - invested, earn, spend, once, months: n, monthlyRows: inView }
}

/** The same payee for about the same amount in three or more different months. */
export function repeating(b: Books) {
  const by = new Map<string, Flow[]>()
  for (const f of b.rows) if (f.direction === 'out' && f.payee && !f.monthly && sortOf(f.category) === 'spend' && !['Rent', 'Loan EMIs', 'Groceries', 'Petrol and transport', BILL, 'Cash withdrawn'].includes(f.category)) { const k = `${f.payee}|${Math.round(Math.log(f.amount) * 20)}`; by.set(k, [...(by.get(k) ?? []), f]) }
  return [...by.values()].filter(r => { const m = new Set(r.map(f => monthOf(f.on_date))); return m.size >= 3 && r.length <= m.size + 1 && (m.has(b.months.at(-1)!) || m.has(b.months.at(-2) ?? '')) })
    .map(r => { const last = [...r].sort((x, y) => x.on_date.localeCompare(y.on_date)).at(-1)!; return { payee: last.payee, category: last.category, amount: last.amount } }).sort((x, y) => y.amount - x.amount)
}

// ---------- Where the money should go ----------

export type Stop = { key: string; title: string; why: string; amount: number; equity: number; done?: boolean; href?: string }
const down100 = (v: number) => Math.floor(v / 100 + 1e-6) * 100
export const SAFE_MONTHS = 6
/** Spare money each month, handed out in order: safety money, then goals, then the long term. */
export function routeOf(p: Portfolio, s: Sheet, extra: number) {
  const free = down100(Math.max(0, s.earned - s.spent + extra)), stops: Stop[] = []
  let left = free
  // The most that may go into equity. With no saved profile, the earlier rules apply unchanged.
  const cap = profileOf(p.profile.risk)?.equity ?? 100
  const cash = cashParts(p), goals = goalsOf(p).filter(g => g.state.target > 0), rainy = (n: string) => /emergency|rainy|safety/i.test(n)
  // Bank money and deposits already promised to another goal are not safety money.
  const promised = (h: Portfolio['holdings'][number]) => sum(goals.filter(g => !rainy(g.name)), g => g.plan.links[linkKey(h)] ?? 0)
  const have = sum([...cash.bank, ...cash.hand, ...cash.fd].filter(h => !h.is_sample), h => h.value * Math.max(0, 100 - promised(h)) / 100)
  const need = s.spent * SAFE_MONTHS, months = s.spent > 0 ? have / s.spent : 0
  if (s.spent > 0) {
    const amount = have >= need ? 0 : Math.min(down100(free / 2), Math.ceil((need - have) / 12 / 100) * 100)
    stops.push({ key: 'safe', title: 'Safety money', done: have >= need, amount, equity: 0, why: have >= need ? `You have ${months > 24 ? 'over 24' : Math.floor(months)} months of spending in the bank and FDs. ${SAFE_MONTHS} months is enough.` : !have ? `No bank balance or FD is saved here yet. Add yours in Bank accounts, or start building ${SAFE_MONTHS} months of spending in a savings account, FD or liquid fund.` : `You have ${months.toFixed(1)} months of spending in the bank and FDs. Build it up to ${SAFE_MONTHS} months, in a savings account, FD or liquid fund.` })
    left -= amount
  }
  for (const g of goals.filter(g => !rainy(g.name)).sort((a, b) => Number(b.plan.must) - Number(a.plan.must) || a.plan.year - b.plan.year)) {
    const needed = neededSip(g.plan, linkedOf(p, g.plan).have), amount = Math.min(left, needed), y = yearsLeft(g.plan)
    if (!needed) { stops.push({ key: `g${g.id}`, title: g.name, amount: 0, equity: 0, done: true, why: 'Already covered by the investments linked to it.' }); continue }
    stops.push({ key: `g${g.id}`, title: g.name, amount, equity: Math.round(amount * Math.min(cap, shareFor(y, g.plan.must)) / 10000) * 100, href: '#/goals', why: `${g.plan.must ? 'Must have' : 'Good to have'}, ${g.plan.year}. ${amount >= needed ? 'Gets everything it needs' : amount ? `Needs ${needed.toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })}, so this is part of it` : 'Nothing left for it yet'}.` })
    left -= amount
  }
  const loan = propertiesOf(p).filter(o => o.c.loan > 0 && o.x.irate >= 9).sort((a, b) => b.x.irate - a.x.irate)[0]
  if (left > 0) stops.push(loan
    ? { key: 'loan', title: `Pay extra on the loan for ${loan.h.name}`, amount: left, equity: 0, why: `At ${loan.x.irate}% interest, this saves about as much as shares may earn, without the risk. Check for charges first.` }
    : { key: 'long', title: goals.length ? 'Long-term wealth' : 'Long-term wealth, no goal yet', amount: left, equity: Math.round(left * Math.min(cap, 60) / 10000) * 100, href: '#/goals', why: goals.length ? 'What remains after your goals. Leave it for 10 years or more.' : 'Set a goal and this money gets a purpose. Until then, leave it for 10 years or more.' })
  const health = sum(p.policies.filter(x => !x.is_sample), healthCover)
  return { free, stops, equity: sum(stops, x => x.equity), safe: sum(stops, x => x.amount - x.equity), have, months, health, spare: Math.max(0, have - s.spent * 12) }
}
