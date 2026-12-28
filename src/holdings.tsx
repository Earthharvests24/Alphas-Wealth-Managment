import { useState } from 'react'
import { pct, rupees, signed, sum, type Holding, type Portfolio } from './data'

type Row = Holding & { gain: number; ret: number | null; share: number; avg: number | null; price: number | null }
type Key = 'name' | 'units' | 'avg' | 'price' | 'invested' | 'value' | 'gain' | 'ret' | 'share'

const tone = (n: number | null) => (n == null || n === 0 ? '' : n > 0 ? 'up' : 'down')
const amount = (n: number | null) => (n == null ? '—' : `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const COLUMNS: [Key, string][] = [['name', 'Name'], ['units', 'Quantity'], ['avg', 'Average cost'], ['price', 'Current price'], ['invested', 'Invested'], ['value', 'Value'], ['gain', 'Gain or loss'], ['ret', 'Return'], ['share', 'Share']]

function Movers({ title, rows, none }: { title: string; rows: Row[]; none: string }) {
  return <section className="card" style={{ flex: '1 1 300px' }}>
    <h2>{title}</h2>
    {rows.length ? <table style={{ marginTop: 10 }}><tbody>{rows.map(r => <tr key={r.id}>
      <td className="name">{r.name}</td><td className={`r ${tone(r.gain)}`}>{signed(r.gain)}</td><td className={`r name ${tone(r.ret)}`}>{pct(r.ret!)}</td>
    </tr>)}</tbody></table> : <p className="empty">{none}</p>}
  </section>
}

export function HoldingsPage({ p, cls }: { p: Portfolio; cls: 'stock' | 'mutual_fund' }) {
  const [sort, setSort] = useState<{ key: Key; down: boolean }>({ key: 'ret', down: true })
  const [account, setAccount] = useState('')
  const all = p.holdings.filter(h => h.asset_class === cls)
  const accounts = [...new Set(all.map(h => h.account))].sort()
  const picked = accounts.includes(account) ? account : ''
  const mine = all.filter(h => !picked || h.account === picked)
  const value = sum(mine, h => h.value), invested = sum(mine, h => h.invested), gain = value - invested
  const noun = cls === 'stock' ? 'stock' : 'mutual fund'

  if (!all.length) {
    return <section className="card stack"><h2>No {noun}s yet</h2><p>Import your {noun} holdings statement and each one will be listed here.</p>
      <div><a className="btn primary" href="#/import">Import statements</a></div></section>
  }

  const rows: Row[] = mine.map(h => ({
    ...h, gain: h.value - h.invested, ret: h.invested > 0 ? ((h.value - h.invested) / h.invested) * 100 : null,
    share: value ? (h.value / value) * 100 : 0, avg: h.units ? h.invested / h.units : null, price: h.units ? h.value / h.units : null,
  }))
  const sorted = [...rows].sort((a, b) => {
    const x = a[sort.key], y = b[sort.key]
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1 // unknown values always last
    const c = typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)
    return sort.down ? -c : c
  })
  const ranked = rows.filter(r => r.ret != null).sort((a, b) => b.ret! - a.ret!)
  const up = ranked.filter(r => r.gain > 0), down = ranked.filter(r => r.gain < 0)

  return <div className="stack">
    <div className="row">
      <div className="tile"><div className="t">Current value</div><div className="big">{rupees(value)}</div>{mine.length} {mine.length === 1 ? 'holding' : 'holdings'}</div>
      <div className="tile peach"><div className="t">Invested</div><div className="big">{rupees(invested)}</div>What you paid for what you still hold</div>
      <div className="tile"><div className="t">Gain or loss</div><div className={`big ${tone(gain)}`}>{signed(gain)}</div>{invested > 0 ? `${pct((gain / invested) * 100)} since you bought` : ''}</div>
      <div className="tile peach"><div className="t">In profit</div><div className="big">{up.length} of {mine.length}</div>{down.length} at a loss</div>
    </div>
    <div className="row">
      <Movers title="Doing best" rows={up.slice(0, 5)} none="Nothing is in profit right now." />
      <Movers title="Doing worst" rows={down.reverse().slice(0, 5)} none="Nothing is at a loss right now." />
    </div>
    <section className="card">
      <div className="split" style={{ marginBottom: 14 }}>
        <h2>Every {noun}</h2>
        {accounts.length > 1 && <div className="tabs" role="group" aria-label="Account">{['', ...accounts].map(a =>
          <button key={a} className={`btn ${a === picked ? 'primary' : ''}`} aria-pressed={a === picked} onClick={() => setAccount(a)}>{a || 'All accounts'}</button>)}</div>}
      </div>
      <div className="scroll"><table className="sortable">
        <thead><tr>{COLUMNS.map(([k, label]) => <th key={k} className={k === 'name' ? '' : 'r'} aria-sort={sort.key === k ? (sort.down ? 'descending' : 'ascending') : 'none'}>
          <button onClick={() => setSort({ key: k, down: sort.key === k ? !sort.down : k !== 'name' })}>{label}{sort.key === k ? (sort.down ? ' ↓' : ' ↑') : ''}</button></th>)}</tr></thead>
        <tbody>{sorted.map(r => <tr key={r.id}>
          <td><span className="name">{r.name}</span><br /><span className="small">{r.account}</span></td>
          <td className="r">{r.units == null ? '—' : r.units.toLocaleString('en-IN', { maximumFractionDigits: 3 })}</td>
          <td className="r">{amount(r.avg)}</td><td className="r">{amount(r.price)}</td>
          <td className="r">{rupees(r.invested)}</td><td className="r name">{rupees(r.value)}</td>
          <td className={`r ${tone(r.gain)}`}>{signed(r.gain)}</td><td className={`r name ${tone(r.ret)}`}>{r.ret == null ? '—' : pct(r.ret)}</td>
          <td className="r">{pct(r.share, 1, false)}</td>
        </tr>)}</tbody>
      </table></div>
      <p className="small" style={{ marginTop: 12 }}>Click a heading to sort. Return is the total since you bought, not per year. Prices are from your last upload, not live.{cls === 'stock' && ' Gold and silver ETFs are listed here because they come in your stock statement.'}</p>
    </section>
  </div>
}
