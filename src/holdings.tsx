import { useState } from 'react'
import { fullDay, localToday, pct, rupees, signed, sum, type Holding, type Portfolio } from './data'
import { historyOf, toRow, type Lot, type Row } from './history'
import { heldOverAYear } from './statements'

type Key = 'name' | 'units' | 'overYear' | 'avg' | 'price' | 'invested' | 'value' | 'today' | 'gain' | 'ret' | 'real'
type Cls = 'stock' | 'mutual_fund'
const ROUTE: Record<Cls, string> = { stock: 'equity', mutual_fund: 'mutual-funds' }

const tone = (n: number | null) => (n == null || Math.abs(n) < 0.005 ? '' : n > 0 ? 'up' : 'down')
const paise = (n: number | null) => (n == null ? '—' : `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const count = (n: number | null) => (n == null ? '—' : n.toLocaleString('en-IN', { maximumFractionDigits: 3 }))
const gainText = (n: number | null) => (n == null ? '—' : signed(n))

const Summary = ({ label, items }: { label: string; items: [string, string, string][] }) => <section className="hero" aria-label={label}>
  {items.map(([k, v, s]) => <div key={k}><div>{k}</div><div className="big">{v}</div><div>{s}</div></div>)}
</section>

/** Adds up what is known, or null when no row knows it. */
const known = (rows: Row[], pick: (r: Row) => number | null) => {
  const values = rows.flatMap(r => pick(r) ?? [])
  return values.length ? sum(values, v => v) : null
}

/** The holdings that made or lost the most money, longest bar first. */
function Gains({ rows, stock }: { rows: Row[]; stock: boolean }) {
  const top = [...rows].sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain)).slice(0, 12).sort((a, b) => b.gain - a.gain)
  const most = Math.max(0, ...top.map(r => r.gain)), least = Math.min(0, ...top.map(r => r.gain)), span = most - least
  if (top.length < 2 || !span) return null
  const zero = (-least / span) * 100
  return <section className="card"><h2>Gain or loss from each {stock ? 'stock' : 'fund'}</h2>{rows.length > top.length && <p className="sub" style={{ marginBottom: 0 }}>The {top.length} that moved the most money.</p>}
    <div className="gains">{top.map(r => { const w = (Math.abs(r.gain) / span) * 100, loss = r.gain < 0
      return <div key={r.id}><span>{r.name}</span><div className="track"><i style={{ left: `${loss ? zero - w : zero}%`, width: `${w}%`, borderRadius: loss ? '4px 0 0 4px' : '0 4px 4px 0', background: loss ? 'var(--down)' : undefined }} /><u style={{ left: `${zero}%` }} /></div><b className="r">{signed(r.gain)}</b></div> })}</div>
  </section>
}

export function HoldingsPage({ p, cls }: { p: Portfolio; cls: Cls }) {
  const [sort, setSort] = useState<{ key: Key; down: boolean }>({ key: 'value', down: true })
  const [account, setAccount] = useState('')
  const [show, setShow] = useState<'all' | 'up' | 'down'>('all')
  const [query, setQuery] = useState('')
  const stock = cls === 'stock'
  const all = p.holdings.filter(h => h.asset_class === cls)

  if (!all.length) {
    return <section className="card stack"><h2>No {stock ? 'stocks' : 'mutual funds'} yet</h2><p>Import your {stock ? 'stock' : 'mutual fund'} holdings statement and each one will be listed here.</p>
      <div><a className="btn primary" href="#/import">Import statements</a></div></section>
  }

  const accounts = [...new Set(all.map(h => h.account))].sort()
  const picked = accounts.includes(account) ? account : ''
  const mine = all.filter(h => !picked || h.account === picked).map(h => toRow(p, h, localToday()))
  const totals = (rows: Row[]) => {
    const invested = sum(rows, r => r.invested), value = sum(rows, r => r.value)
    return { invested, value, gain: value - invested, ret: invested ? ((value - invested) / invested) * 100 : 0, today: known(rows, r => r.today), real: known(rows, r => r.real) }
  }
  const T = totals(mine)
  const rows = mine
    .filter(r => (show === 'all' || (show === 'up' ? r.gain > 0 : r.gain < 0)) && `${r.name} ${r.code ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => {
      const x = a[sort.key], y = b[sort.key]
      if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1 // unknown values always last
      const c = typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)
      return sort.down ? -c : c
    })
  const F = totals(rows)
  const dayBase = sum(mine.filter(r => r.today != null), r => r.value) - (T.today ?? 0)
  const columns: [Key, string][] = [['name', 'Name'], ['units', stock ? 'Quantity' : 'Units'], ['overYear', 'Held over 1 yr'], ['avg', 'Average cost'], ['price', stock ? 'Price now' : 'NAV now'], ['invested', 'Invested'], ['value', 'Worth now'], ['today', 'Today'], ['gain', 'Gain or loss'], ['ret', 'Return'], ['real', 'Already booked']]
  const chip = (label: string, on: boolean, pick: () => void) => <button key={label} className={`btn ${on ? 'primary' : ''}`} aria-pressed={on} onClick={pick}>{label}</button>

  return <div className="stack">
    <Summary label="Summary" items={[
      ['Amount invested', rupees(T.invested), `${mine.length} ${stock ? 'stock' : 'fund'}${mine.length === 1 ? '' : 's'}`],
      ['Worth now', rupees(T.value), 'At the price in your last upload'],
      ['Gain or loss', signed(T.gain), `${pct(T.ret)} overall`],
      ['Change on the day', gainText(T.today), T.today == null ? 'Not in your statement' : `${pct((T.today / dayBase) * 100, 2)} on the day of the file`],
      ['Already booked', gainText(T.real), T.real == null ? 'No past sales found' : 'From past sales'],
    ]} />
    <section className="card">
      <div className="tools">
        <input type="search" aria-label="Search by name" placeholder="Search by name" value={query} onChange={e => setQuery(e.target.value)} />
        {chip('All', show === 'all', () => setShow('all'))}{chip('In profit', show === 'up', () => setShow('up'))}{chip('At a loss', show === 'down', () => setShow('down'))}
      </div>
      {accounts.length > 1 && <div className="tools" role="group" aria-label="Account">{chip('All accounts', !picked, () => setAccount(''))}{accounts.map(a => chip(a, a === picked, () => setAccount(a)))}</div>}
      <div className="scroll"><table className="ledger">
        <thead><tr>{columns.map(([k, label]) => <th key={k} scope="col" aria-sort={sort.key === k ? (sort.down ? 'descending' : 'ascending') : 'none'}>
          <button onClick={() => setSort({ key: k, down: sort.key === k ? !sort.down : k !== 'name' })}>{label}{sort.key === k ? (sort.down ? ' ↓' : ' ↑') : ''}</button></th>)}</tr></thead>
        <tbody>{rows.map(r => <tr key={r.id}>
          <th scope="row"><a href={`#/${ROUTE[cls]}/${r.id}`}>{r.name}</a><span className="small">{[r.code, r.account, r.folios && `${r.folios.length} folios`].filter(Boolean).join(' · ')}</span></th>
          <td>{count(r.units)}</td><td>{count(r.overYear)}</td><td>{paise(r.avg)}</td>
          <td>{paise(r.price)}{r.day_change != null && <div className={`small ${tone(r.day_change)}`}>{pct(r.day_change, 2)}</div>}</td>
          <td>{rupees(r.invested)}</td><td className="name">{rupees(r.value)}{T.value > 0 && <span className="part" title={`${pct((r.value / T.value) * 100, 1, false)} of your ${stock ? 'stocks' : 'funds'}`}><i style={{ width: `${(r.value / T.value) * 100}%` }} /></span>}</td>
          <td className={tone(r.today)}>{gainText(r.today)}</td><td className={tone(r.gain)}>{signed(r.gain)}</td>
          <td className={`name ${tone(r.ret)}`}>{r.ret == null ? '—' : pct(r.ret)}</td><td className={tone(r.real)}>{gainText(r.real)}</td>
        </tr>)}</tbody>
        <tfoot><tr><th scope="row">Total, {rows.length} shown</th><td /><td /><td /><td /><td>{rupees(F.invested)}</td><td>{rupees(F.value)}</td><td>{gainText(F.today)}</td><td>{signed(F.gain)}</td><td>{pct(F.ret)}</td><td>{gainText(F.real)}</td></tr></tfoot>
      </table></div>
      {!rows.length && <p className="empty">Nothing matches.</p>}
      <p className="small" style={{ marginTop: 12 }}>Tap a name to see every purchase and sale. Tap a heading to sort. Prices are from your last upload, not live.{mine.some(r => r.folios) && ' A fund held in several folios is added up into one row. Tap it to see each folio.'}{mine.some(r => r.overYear == null) && ' Held over 1 yr needs purchase dates from your transaction report.'}</p>
    </section>
    <Gains rows={rows} stock={stock} />
  </div>
}

const heldFor = (from: string, to: string) => {
  const [y1, m1, d1] = from.split('-').map(Number), [y2, m2, d2] = to.split('-').map(Number)
  const m = Math.max(0, (y2 - y1) * 12 + m2 - m1 - (d2 < d1 ? 1 : 0))
  return m < 1 ? 'Under a month' : m < 12 ? `${m} mo` : `${Math.floor(m / 12)} yr${m % 12 ? ` ${m % 12} mo` : ''}`
}

/** Each purchase and sale at the price paid, against today's price. */
function PriceChart({ dots, avg, now, today, label }: { dots: { on: string; price: number; money: number; sale: boolean }[]; avg: number; now: number; today: string; label: string }) {
  const prices = [...dots.map(d => d.price), avg, now]
  const lo = Math.min(...prices), hi = Math.max(...prices), pad = (hi - lo) * 0.14 || 1
  const top = (v: number) => ((hi + pad - v) / (hi - lo + 2 * pad)) * 100
  const end = Date.parse(today), first = Date.parse(dots[0].on), start = first - Math.max((end - first) * 0.05, 864e5 * 10)
  const left = (on: string) => ((Date.parse(on) - start) / (end - start)) * 100
  const most = Math.max(...dots.map(d => d.money), 1)
  const years: number[] = []
  for (let y = +dots[0].on.slice(0, 4) + 1; y <= +today.slice(0, 4); y++) years.push(y)
  const every = Math.ceil(years.length / 6)
  // Labels sit apart when the two lines are close.
  const near = Math.abs(top(now) - top(avg)) < 17
  const line = (text: string, v: number, cls: string, above: boolean) => <div className={`level ${cls}`} style={{ top: `${top(v)}%` }}>
    <span style={{ top: near ? (above ? -36 : 3) : -17 }}>{text}<b>{paise(v)}</b></span></div>
  return <div className="prices" role="img" aria-label={label}>
    {line('Price now', now, 'now', now >= avg)}{line('Your average', avg, 'avg', now < avg)}
    {dots.map((d, i) => { const size = 12 + 18 * Math.sqrt(d.money / most); return <i key={i} title={`${fullDay(d.on)}, ${d.sale ? 'sold' : 'bought'} at ${paise(d.price)}`} className={d.sale ? 'sale' : d.price <= now ? 'under' : 'over'} style={{ left: `${left(d.on)}%`, top: `${top(d.price)}%`, width: size, height: size, margin: `${-size / 2}px 0 0 ${-size / 2}px` }} /> })}
    {years.filter((_, i) => i % every === 0).map(y => <em key={y} style={{ left: `${left(`${y}-01-01`)}%` }}>{y}</em>)}
  </div>
}

export function HoldingDetail({ p, h }: { p: Portfolio; h: Holding }) {
  const today = localToday()
  const stock = h.asset_class === 'stock'
  const r = toRow(p, h, today), x = historyOf(p, h, today)
  const route = ROUTE[h.asset_class as Cls]
  const list = p.holdings.filter(o => o.asset_class === h.asset_class).sort((a, b) => b.value - a.value)
  const at = list.findIndex(o => o.id === h.id)
  const near = (n: number) => `#/${route}/${list[(at + n + list.length) % list.length].id}`
  const now = r.price, below = now == null ? 0 : x.lots.filter(l => l.price <= now).length
  const verdict = now == null ? '' : `${below} of the ${x.lots.length} ${x.lots.length === 1 ? 'purchase' : 'purchases'} you still hold ${below === 1 ? 'was' : 'were'} at or below the latest price of ${paise(now)}.`
  const lotRow = (l: Lot, i: number) => {
    const worth = l.units * now!, cost = l.units * l.price
    return <tr key={i}><th scope="row">{fullDay(l.on)}</th><td>{heldFor(l.on, today)}</td><td>{count(l.units)}</td><td>{paise(l.price)}</td><td>{paise(now)}</td><td>{rupees(cost)}</td><td className="name">{rupees(worth)}</td>
      <td className={tone(worth - cost)}>{signed(worth - cost)}</td><td className={`name ${tone(worth - cost)}`}>{cost ? pct(((worth - cost) / cost) * 100) : '—'}</td><td>{heldOverAYear(l.on, today) ? 'Long term' : 'Short term'}</td></tr>
  }

  return <div className="stack">
    <div className="split"><a className="more" href={`#/${route}`}>← {stock ? 'All equity' : 'All mutual funds'}</a>
      {list.length > 1 && <span className="tabs"><a className="btn" href={near(-1)}>Previous</a><a className="btn" href={near(1)}>Next</a></span>}</div>
    <Summary label="Bought at compared with now" items={[
      ['Bought at, on average', paise(r.avg), `${rupees(h.invested)} invested`],
      [stock ? 'Price now' : 'NAV now', paise(now), h.day_change == null ? 'From your last upload' : `${pct(h.day_change, 2)} on the day of the file`],
      ['Worth now', rupees(h.value), `${signed(r.gain)} since you bought`],
      ['Return', r.ret == null ? '—' : pct(r.ret), x.perYear != null ? `${pct(x.perYear)} a year` : x.complete ? 'Held for under a year' : 'Per year needs every purchase'],
      ['Already booked', gainText(r.real), r.real == null ? 'No past sales found' : 'From past sales'],
    ]} />
    {x.trades.length > 0 && !x.complete && <div className="note warn"><span><b>Some history is missing.</b> Your transaction reports add up to {count(x.units)}, but your holdings statement shows {count(h.units)}. Upload reports for the earlier years. A share split or bonus can also cause this.</span></div>}
    {x.lots.length > 0 && now != null && r.avg != null && <>
      <section className="card"><h2>What you paid, and where the price is now</h2><p className="sub">{verdict}</p>
        <PriceChart dots={x.trades.map(t => ({ on: t.traded_on, price: t.price, money: t.units * t.price, sale: t.side === 'sell' }))} avg={r.avg} now={now} today={today} label={verdict} />
        <p className="small">Filled circle: a purchase, green if it was at or below the latest price. Bigger means more money. Hollow circle: a sale.</p></section>
      <section className="card"><h2>Purchases you still hold</h2>
        <div className="scroll"><table className="ledger"><thead><tr>{['Bought on', 'Held for', stock ? 'Quantity' : 'Units', 'Bought at', stock ? 'Price now' : 'NAV now', 'Invested', 'Worth now', 'Gain or loss', 'Return', 'Tax if sold today'].map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>
          <tbody>{[...x.lots].reverse().map(lotRow)}</tbody></table></div>
        <p className="small" style={{ marginTop: 12 }}>Sales are taken from your oldest purchases first, as tax rules do. Long term means held for over 12 months, which applies to shares and equity funds.</p></section>
    </>}
    {x.sold.length > 0 && <section className="card"><h2>Already sold</h2>
      <div className="scroll"><table className="ledger"><thead><tr>{['Sold on', 'Bought on', stock ? 'Quantity' : 'Units', 'Bought at', 'Sold at', 'Profit or loss', 'Type'].map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>{[...x.sold].reverse().map((s, i) => <tr key={i}><th scope="row">{fullDay(s.on)}</th><td>{s.bought ? fullDay(s.bought) : '—'}</td><td>{count(s.units)}</td><td>{paise(s.boughtAt)}</td><td>{paise(s.soldAt)}</td><td className={`name ${tone(s.gain)}`}>{signed(s.gain)}</td><td>{s.long ? 'Long term' : 'Short term'}</td></tr>)}</tbody></table></div>
      {h.booked != null && x.trades.length > 0 && Math.abs(h.booked - sum(x.sold, s => s.gain)) > 1 && <p className="small" style={{ marginTop: 12 }}>Your broker's booked profit of {signed(h.booked)} can differ from this list, because it includes charges and any sales not uploaded here.</p>}</section>}
    {h.folios && <section className="card"><h2>Your {h.folios.length} folios</h2>
      <p className="sub">{r.account} lists this fund once for each folio. The figures above add them up.</p>
      <div className="scroll"><table className="ledger"><thead><tr>{['Folio', 'Units', 'Average cost', 'Invested', 'Worth now', 'Gain or loss', 'Return'].map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>{h.folios.map((f, i) => { const gain = f.value - f.invested; return <tr key={f.id}><th scope="row">Folio {i + 1}</th><td>{count(f.units)}</td><td>{paise(f.units ? f.invested / f.units : null)}</td><td>{rupees(f.invested)}</td><td className="name">{rupees(f.value)}</td><td className={tone(gain)}>{signed(gain)}</td><td className={`name ${tone(gain)}`}>{f.invested ? pct((gain / f.invested) * 100) : '—'}</td></tr> })}</tbody>
        <tfoot><tr><th scope="row">Total</th><td>{count(h.units)}</td><td>{paise(r.avg)}</td><td>{rupees(h.invested)}</td><td>{rupees(h.value)}</td><td>{signed(r.gain)}</td><td>{r.ret == null ? '—' : pct(r.ret)}</td></tr></tfoot></table></div></section>}
    {!x.trades.length && <section className="card stack"><h2>No purchase dates yet</h2>
      <p style={{ maxWidth: '62ch' }}>Your holdings statement gives the average cost, but not when you bought. Upload your {h.account} transaction report, and every purchase and sale will be listed here.</p>
      <div><a className="btn primary" href="#/import">Upload transaction report</a></div></section>}
  </div>
}
