import { deleteFlows } from './cash'
import { useState } from 'react'
import { deleteProperties, propertiesOf } from './propertyData'
import { isProperty, accountLabel, cashInfo, coverText, deleteHoldings, deletePoint, deletePolicies, deleteSales, deleteTrades, fullDay, fyLabel, fyOf, isPolicyValue, rupees, signed, sum, type AssetClass, type Portfolio } from './data'

const KIND: Record<AssetClass, string> = { mutual_fund: 'Mutual funds', stock: 'Stocks', ppf_epf: 'PPF and EPF', gold: 'Gold', cash: 'Bank and FDs', other: 'Other' }

type Row = { key: string; name: string; amount: string; remove: () => Promise<void> }
type Group = { key: string; title: string; detail: string; rows: Row[]; remove?: () => Promise<void> }

function groupBy<T>(rows: T[], key: (r: T) => string) {
  const map = new Map<string, T[]>()
  for (const r of rows) map.set(key(r), [...(map.get(key(r)) ?? []), r])
  return [...map]
}
const count = (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'}`

/** Deleting cannot be undone, so every delete button asks once more in place. */
export function DeleteButton({ label, what, busy, onDelete }: { label: string; what: string; busy: boolean; onDelete: () => void }) {
  const [asking, setAsking] = useState(false)
  if (!asking) return <button className="btn danger" disabled={busy} aria-label={`${label}: ${what}`} onClick={() => setAsking(true)}>{label}</button>
  return <span className="tabs" role="group" aria-label={`Delete ${what}?`}>
    <button className="btn danger solid" disabled={busy} onClick={onDelete}>{busy ? 'Deleting…' : 'Yes, delete'}</button>
    <button className="btn" disabled={busy} onClick={() => setAsking(false)}>Keep</button>
  </span>
}

export function ManagePage({ p, reload }: { p: Portfolio; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [state, setState] = useState<{ t: 'error' | 'ok'; msg: string } | null>(null)

  async function run(what: string, remove: () => Promise<void>) {
    setBusy(true); setState(null)
    try { await remove(); setState({ t: 'ok', msg: `Deleted ${what}.` }) }
    catch (e) { setState({ t: 'error', msg: `Could not finish deleting ${what}: ${(e as Error).message}` }) }
    await reload()
    setBusy(false)
  }

  const holdings: Group[] = groupBy(p.holdings.filter(h => !isPolicyValue(h) && !isProperty(h)), h => `${accountLabel(h)} · ${KIND[h.asset_class]}`).map(([title, rows]) => ({
    key: 'h' + title, title, detail: `${count(rows.length)}, worth ${rupees(sum(rows, r => r.value))}`,
    remove: () => deleteHoldings(rows, !rows.some(cashInfo)), // cash rows differ in account text
    rows: rows.map(r => ({ key: String(r.id), name: r.name, amount: rupees(r.value), remove: () => deleteHoldings([r], false) })),
  }))
  const sales: Group[] = groupBy(p.sales, s => `${s.account} · ${KIND[s.asset_class]} · ${fyLabel(fyOf(s.sold_on))}`).map(([title, rows]) => ({
    key: 's' + title, title, detail: `${count(rows.length)}, gain ${signed(sum(rows, r => r.gain))}`,
    remove: () => deleteSales(rows, true),
    rows: rows.map(r => ({ key: String(r.id), name: `${r.asset}, sold ${fullDay(r.sold_on)}`, amount: signed(r.gain), remove: () => deleteSales([r], false) })),
  }))
  const trades: Group[] = groupBy(p.trades, t => `${t.account} · ${KIND[t.asset_class]}`).map(([title, rows]) => ({
    key: 't' + title, title, detail: count(rows.length), remove: () => deleteTrades(rows, true),
    rows: [...rows].sort((a, b) => b.traded_on.localeCompare(a.traded_on)).map(r => ({ key: String(r.id), name: `${r.name}, ${r.side === 'buy' ? 'bought' : 'sold'} ${fullDay(r.traded_on)}`, amount: rupees(r.units * r.price), remove: () => deleteTrades([r], false) })),
  }))
  const policies: Group[] = p.policies.length ? [{
    key: 'p', title: 'Insurance policies', detail: count(p.policies.length), remove: () => deletePolicies(p.policies),
    rows: p.policies.map(x => ({ key: String(x.id), name: x.name, amount: coverText(x), remove: () => deletePolicies([x]) })),
  }] : []
  const owned = propertiesOf(p)
  const property: Group[] = owned.length ? [{
    key: 'r', title: 'Properties', detail: count(owned.length), remove: () => deleteProperties(owned),
    rows: owned.map(o => ({ key: String(o.h.id), name: o.h.name, amount: rupees(o.c.worth), remove: () => deleteProperties([o]) })),
  }] : []
  const history: Group[] = p.points.length ? [{
    key: 'n', title: 'Net worth chart', detail: `${p.points.length} ${p.points.length === 1 ? 'day' : 'days'} recorded`,
    rows: [...p.points].reverse().map(x => ({ key: x.on_date, name: fullDay(x.on_date), amount: rupees(x.value), remove: () => deletePoint(x.on_date) })),
  }] : []

  const flows: Group[] = groupBy(p.flows, f => f.account).map(([title, rows]) => ({
    key: 'f' + title, title, detail: `${count(rows.length)}, from ${fullDay(rows.reduce((d, r) => (r.on_date < d ? r.on_date : d), '9999'))}`, remove: () => deleteFlows(rows, true),
    rows: [...rows].sort((a, b) => b.on_date.localeCompare(a.on_date)).map(r => ({ key: String(r.id), name: `${r.payee || r.detail}, ${fullDay(r.on_date)}`, amount: `${r.direction === 'in' ? '+' : '−'}${rupees(r.amount)}`, remove: () => deleteFlows([r], false) })),
  }))

  const section = (title: string, sub: string, groups: Group[]) => <section className="card">
    <h2>{title}</h2><p className="sub">{sub}</p>
    {!groups.length && <p className="empty">Nothing here.</p>}
    {groups.map(g => <div className="dataset" key={g.key}>
      <div className="split" style={{ alignItems: 'center' }}>
        <div><div className="name">{g.title}</div><div className="small">{g.detail}</div></div>
        {g.remove && <DeleteButton label="Delete all" what={g.title} busy={busy} onDelete={() => void run(g.title, g.remove!)} />}
      </div>
      <details><summary>Show entries</summary>
        <div className="scroll"><table><tbody>{g.rows.map(r => <tr key={r.key}>
          <td>{r.name}</td><td className="r">{r.amount}</td>
          <td className="r"><DeleteButton label="Delete" what={r.name} busy={busy} onDelete={() => void run(r.name, r.remove)} /></td>
        </tr>)}</tbody></table></div>
      </details>
    </div>)}
  </section>

  return <div className="stack">
    <div className="note warn"><span><b>Deleting cannot be undone here.</b> You can upload a statement or enter details again.</span></div>
    {state && <p className={state.t} role="status">{state.msg}</p>}
    {section('Holdings', 'Grouped by account. If a statement went into the wrong box, delete that group and upload it in the right one.', holdings)}
    {section('Capital gains', 'Grouped by account and financial year.', sales)}
    {trades.length > 0 && section('Transaction history', 'Purchases and sales behind each stock and fund.', trades)}
    {flows.length > 0 && section('Income and expenses', 'Grouped by bank account or card.', flows)}
    {property.length > 0 && section('Property', 'Deleting a property also deletes its papers.', property)}
    {section('Insurance', 'Policies you entered, with any current value.', policies)}
    {section('Net worth history', 'Deleting holdings corrects today. Remove an earlier day here if it was recorded with wrong data.', history)}
  </div>
}
