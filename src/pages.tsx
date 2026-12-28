import { useState, type ReactNode } from 'react'
import {
  accountLabel, asOf, cashInfo, cashParts, isStale, capitalGains, comingUp, dueDay, advanceText, coverText, day, fullDay, fyLabel, fyOf, healthCover, isPolicyValue, isProperty, lifeCover, LTCG_EXEMPTION, month, pct, policyValue, recordNoSales, rupees, short, signed, sum, supabase,
  type AssetClass, type Portfolio,
} from './data'
import { propertiesOf } from './propertyData'
import { parseHoldings, parseSales, parseTrades, type Covers } from './statements'

const CLASSES: Record<AssetClass, { label: string; one: string; color: string }> = {
  mutual_fund: { label: 'Mutual funds', one: 'Mutual fund', color: '#1F4D43' },
  stock: { label: 'Stocks', one: 'Stock', color: '#7FB08F' },
  ppf_epf: { label: 'PPF and EPF', one: 'Government scheme', color: '#F4A98B' },
  gold: { label: 'Gold', one: 'Gold', color: '#E4B85C' },
  cash: { label: 'Cash and FDs', one: 'Cash', color: '#6F8FA8' },
  other: { label: 'Insurance and other', one: 'Other', color: '#D5D0C2' },
}
const tone = (n: number) => (n > 0 ? 'up' : n < 0 ? 'down' : '')
type Tone = 'good' | 'warn' | 'bad'
const Note = ({ t = 'good', k, children }: { t?: Tone; k?: string; children: ReactNode }) =>
  <div className={`note ${t}`}>{k && <b className="k">{k}</b>}<span>{children}</span></div>
const Bar = ({ share }: { share: number }) => <div className="bar"><div style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }} /></div>

// ---------- Overview ----------

const RANGES = [['1W', 7], ['1M', 30], ['3M', 91], ['1Y', 365], ['ALL', Infinity]] as const

function NetWorth({ p, total, choice, only }: { p: Portfolio; total: number; choice?: ReactNode; only: boolean }) {
  const [range, setRange] = useState<string>('1M')
  const days = RANGES.find(r => r[0] === range)![1]
  const last = Date.parse(asOf(p))
  const pts = p.points.filter(x => last - Date.parse(x.on_date) <= days * 864e5)
  const change = pts.length > 1 ? pts.at(-1)!.value - pts[0].value : null

  const values = pts.map(x => x.value)
  const min = Math.min(...values), max = Math.max(...values)
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].map(n => n * 1000).find(s => s * 3 >= (max - min) * 1.25) ?? (max - min) / 2
  const bottom = Math.max(0, Math.floor((min - step * 0.1) / step) * step)
  const top = bottom + step * Math.max(3, Math.ceil((max - bottom) / step))
  const y = (v: number) => 180 - ((v - bottom) / (top - bottom)) * 180
  const t0 = Date.parse(pts[0]?.on_date ?? ''), span = last - t0 || 1
  const line = pts.map((x, i) => `${i ? 'L' : 'M'}${((Date.parse(x.on_date) - t0) / span) * 600},${y(x.value)}`).join('')
  const ticks = Math.round((top - bottom) / step)
  const labels = [...new Set([0, 1, 2, 3, 4].map(i => pts[Math.round((i * (pts.length - 1)) / 4)]?.on_date))]

  return (
    <section className="card worth">
      <div className="split">
        <div className="label">YOUR NET WORTH</div>
        <div className="ranges">{RANGES.map(([r]) => <button key={r} aria-pressed={r === range} onClick={() => setRange(r)}>{r}</button>)}</div>
      </div>
      <div className="total">{rupees(total)}</div>
      {choice}
      {only ? <p className="sub" style={{ margin: '12px 0 0' }}>Only money you could use fairly quickly. Property is left out, so the chart is hidden.</p>
        : change == null
        ? <p className="empty">Import statements again later to see how this changes over time.</p>
        : <>
            <div className="change">
              <span className={`pill ${change < 0 ? 'bad' : 'good'}`}>{pct((change / pts[0].value) * 100)}</span>
              <b>{signed(change)}</b><span>since {day(pts[0].on_date)}</span>
            </div>
            <div className="chart">
              <div className="plot">
                <svg viewBox="0 0 600 180" preserveAspectRatio="none" width="100%" height="180" role="img" aria-label={`Net worth went from ${short(pts[0].value)} to ${short(pts.at(-1)!.value)}`}>
                  {Array.from({ length: ticks - 1 }, (_, i) => <path key={i} d={`M0,${((i + 1) * 180) / ticks}H600`} stroke="#D3E2D5" vectorEffect="non-scaling-stroke" />)}
                  <path d={`${line}L600,180L0,180Z`} fill="var(--accent)" fillOpacity=".14" />
                  <path d={line} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                </svg>
                <div className="dot" style={{ top: y(pts.at(-1)!.value) }} />
              </div>
              <div className="yaxis">{Array.from({ length: ticks + 1 }, (_, i) => <span key={i}>{short(top - i * step)}</span>)}</div>
            </div>
            <div className="xaxis">{labels.map(d => <span key={d}>{day(d)}</span>)}</div>
          </>}
    </section>
  )
}

export function Overview({ p }: { p: Portfolio }) {
  const [without, setWithout] = useState(false)
  const owned = propertiesOf(p)
  const everything = sum(p.holdings, h => h.value)
  const total = without ? everything - sum(owned, o => o.h.value) : everything
  // Money sitting in a bank or in hand is not an investment, so it is left out of the gain.
  const cash = cashParts(p)
  const idle = [...cash.bank, ...cash.hand]
  const invested = sum(p.holdings, h => h.invested) - sum(idle, h => h.invested)
  // A property is held at its value after the loan, but its gain is on the whole price.
  const gain = everything - sum(idle, h => h.value) - invested + sum(owned, o => o.c.worth - o.h.value)
  const upside = sum(owned, o => o.c.gain), loans = sum(owned, o => o.c.loan)
  const old = idle.filter(h => { const c = cashInfo(h); return c && isStale(c.date) }).length
  const byValue = [...p.holdings].sort((a, b) => b.value - a.value)
  const named = byValue.filter(h => !(h.is_sample && h.name.startsWith('Other ')) && h.asset_class !== 'cash' && !(without && isProperty(h)))
  const top = named.slice(0, 7)
  const rest = p.holdings.filter(h => !top.includes(h) && !(without && isProperty(h)))
  const ppf = p.holdings.filter(h => h.asset_class === 'ppf_epf')
  const onTrack = p.goals.filter(g => g.on_track).length
  const tax = capitalGains(p.sales, fyOf(asOf(p)))
  const topStock = named.find(h => h.asset_class === 'stock')
  const stockShare = topStock ? (topStock.value / total) * 100 : 0
  const health = p.policies.filter(x => healthCover(x) > 0)
  const cover = sum(health, healthCover)
  const upcoming = comingUp(p)

  const classes = (Object.keys(CLASSES) as AssetClass[])
    .map(c => ({ ...CLASSES[c], value: sum(p.holdings.filter(h => h.asset_class === c && !isProperty(h)), h => h.value) }))
    .concat(without ? [] : [{ label: 'Property', one: 'Property', color: '#8A5A44', value: sum(owned, o => o.h.value) }])
    .map(c => ({ ...c, share: total ? (c.value / total) * 100 : 0 }))
    .filter(c => c.share > 0)
  let offset = 0

  return (
    <div className="cols">
      <div className="wide">
        <NetWorth p={p} total={total} only={without} choice={owned.length > 0 && <div className="tabs" role="group" aria-label="Net worth view" style={{ marginTop: 12 }}>
          {[false, true].map(w => <button key={String(w)} className={`btn ${without === w ? 'primary' : ''}`} aria-pressed={without === w} onClick={() => setWithout(w)}>{w ? 'Without property' : 'With property'}</button>)}</div>} />

        <section className="row">
          <div className="tile peach">
            <div className="t">Total gain</div><div className="big">{signed(gain)}</div>
            {invested > 0 && <><span className="pill white">{pct((gain / invested) * 100)}</span> on {short(invested)} invested</>}
          </div>
          <div className="tile">
            <div className="t">XIRR, all accounts</div>
            <div className="big">{p.stats?.xirr != null ? pct(p.stats.xirr, 1, false) : '—'}</div>
            {p.stats?.xirr != null && p.stats.benchmark_xirr != null
              ? <><span className="pill white">{pct(p.stats.xirr - p.stats.benchmark_xirr).replace('%', ' pts')}</span> vs Nifty 50 TRI</>
              : 'Needs your full transaction history'}
          </div>
          <div className="tile peach">
            <div className="t">Goals progress</div>
            <div className="big">{p.goals.length ? `${onTrack} of ${p.goals.length} on track` : 'No goals yet'}</div>
            {p.goals.length > 0 && <><Bar share={onTrack / p.goals.length} />{p.goals.filter(g => g.note).map(g => <div key={g.id}>{g.note}</div>)}</>}
          </div>
        </section>

        <section id="assets" className="card">
          <div className="split" style={{ marginBottom: 12 }}><h2>Your assets</h2><span className="tabs"><a className="more" href="#/equity">All equity</a><a className="more" href="#/mutual-funds">All mutual funds</a></span></div>
          <div className="scroll"><table style={{ minWidth: 540 }}>
            <thead><tr><th>Asset</th><th>Account</th><th className="r">1Y return</th><th className="r">Value</th></tr></thead>
            <tbody>
              {top.map(h => <tr key={h.id}>
                <td><span className="name">{h.name}</span><br /><span className="small">{isPolicyValue(h) ? 'Policy value' : isProperty(h) ? 'Your share, after any loan' : CLASSES[h.asset_class].one}</span></td>
                <td>{accountLabel(h)}</td>
                <td className={`r ${h.asset_class === 'ppf_epf' ? '' : tone(h.one_year_return ?? 0)}`}>{h.one_year_return == null ? '—' : pct(h.one_year_return, 1, h.asset_class !== 'ppf_epf')}</td>
                <td className="r name">{short(h.value)}</td>
              </tr>)}
              {rest.length > 0 && <tr>
                <td><span className="name">Other holdings</span><br /><span className="small">Everything else</span></td>
                <td>Various</td><td className="r">—</td><td className="r name">{short(sum(rest, h => h.value))}</td>
              </tr>}
            </tbody>
          </table></div>
        </section>

        <section className="card">
          <h2>Health checks</h2>
          <div className="notes">
            {topStock && (stockShare > 10
              ? <Note t="warn" k="Concentration">{topStock.name} is {pct(stockShare, 0, false)} of your net worth. Consider a cap of 8 to 10% for any one stock.</Note>
              : <Note k="Concentration">No single stock is above 10% of your net worth.</Note>)}
            {!health.length
              ? <Note t="warn" k="Cover gap">No health policy is recorded here yet. <a className="more" href="#/insurance">Add one</a></Note>
              : cover < 5e6 && <Note t="bad" k="Cover gap">Health cover of {short(cover)} looks light for a metro family. Compare ₹50 L plans.</Note>}
            {tax.exemptionLeft > 0
              ? <Note k="Tax">Equity long-term gains this year are under the ₹1.25 L exemption. Room to book {rupees(tax.exemptionLeft)} more.</Note>
              : <Note t="warn" k="Tax">You have used this year's ₹1.25 L long-term exemption. Further long-term gains are taxed at 12.5%.</Note>}
          </div>
        </section>
      </div>

      <aside>
        <section className="card">
          <h2 style={{ marginBottom: 16 }}>Asset allocation</h2>
          <div className="row" style={{ gap: 20, alignItems: 'center', justifyContent: 'center' }}>
            <div className="donut">
              <svg viewBox="0 0 160 160" width="170" height="170" role="img" aria-label={'Allocation: ' + classes.map(c => `${c.label} ${c.share.toFixed(0)} percent`).join(', ')}>
                {classes.map(c => {
                  const dash = Math.max(0.3, c.share - (classes.length > 1 ? 0.6 : 0))
                  const el = <circle key={c.label} cx="80" cy="80" r="60" fill="none" stroke={c.color} strokeWidth="22" pathLength="100" strokeDasharray={`${dash} ${100 - dash}`} strokeDashoffset={-offset} />
                  offset += c.share
                  return el
                })}
              </svg>
              <div><span style={{ fontFamily: 'Fraunces,Georgia,serif', fontSize: 22 }}>{short(total)}</span><span className="small">Net worth</span></div>
            </div>
            <div style={{ flex: '1 1 170px', display: 'grid', gap: 10 }}>
              {classes.map(c => <div className="key" key={c.label}><i style={{ background: c.color }} /><span>{c.label}</span><span className="r">{c.share.toFixed(0)}%</span></div>)}
            </div>
          </div>
        </section>

        <section id="ppf" className="card">
          <div className="split" style={{ marginBottom: 14 }}><h2>PPF and EPF accounts</h2><a className="more" href="#/ppf">Add or update</a></div>
          {ppf.length ? <>
            <div className="split"><div className="big">{short(sum(ppf, h => h.value))}</div><span className="small">{ppf.length} {ppf.length === 1 ? 'account' : 'accounts'}</span></div>
            {ppf.filter(h => h.deposited_this_fy != null).map(h => <div key={h.id} style={{ marginTop: 16, fontSize: 13 }}>
              <div className="split"><span>Deposited this year, {h.name}</span><span className="small">{short(h.deposited_this_fy!)} of ₹1.5 L</span></div>
              <Bar share={h.deposited_this_fy! / 150000} />
              {h.matures_on && <p className="small" style={{ marginTop: 8 }}>Matures {month(h.matures_on)}.</p>}
            </div>)}
            <p className="small" style={{ marginTop: 8 }}>Deposit by the 5th of a month to earn that month's interest.</p>
          </> : <p className="empty">No PPF or EPF accounts recorded.</p>}
        </section>

        <section id="property" className="card">
          <div className="split" style={{ marginBottom: 14 }}><h2>Property</h2><a className="more" href="#/property">Add or update</a></div>
          {owned.length ? <><div className="big">{short(sum(owned, o => o.h.value))}</div>
            <table style={{ marginTop: 8 }}><tbody>
              <tr><td>Worth now</td><td className="r name">{short(sum(owned, o => o.c.worth))}</td></tr>
              <tr><td>Loans left</td><td className="r name">{loans ? short(-loans) : '₹0'}</td></tr>
              <tr><td>Upside so far</td><td className={`r name ${tone(upside)}`}>{upside > 0 ? '+' : ''}{short(upside)}</td></tr>
            </tbody></table>
            {owned.some(o => o.c.old) && <p className="small down" style={{ marginTop: 8 }}>A rate is over 6 months old. Check it.</p>}</> : <p className="empty">No property recorded.</p>}
        </section>

        <section id="cash" className="card">
          <div className="split" style={{ marginBottom: 14 }}><h2>Bank and FDs</h2><a className="more" href="#/bank">Add or update</a></div>
          {idle.length + cash.fd.length > 0 ? <>
            <div className="big">{rupees(sum([...idle, ...cash.fd], h => h.value))}</div>
            <table style={{ marginTop: 8 }}><tbody>
              <tr><td>Cash in bank</td><td className="r name">{rupees(sum(cash.bank, h => h.value))}</td></tr>
              <tr><td>Cash in hand</td><td className="r name">{rupees(sum(cash.hand, h => h.value))}</td></tr>
              <tr><td><a className="more" href="#/fixed-deposits">Fixed deposits</a></td><td className="r name">{rupees(sum(cash.fd, h => h.value))}</td></tr>
            </tbody></table>
            {old > 0 && <p className="small down" style={{ marginTop: 8 }}>{old} {old === 1 ? 'balance is' : 'balances are'} over 30 days old.</p>}
          </> : <p className="empty">No bank accounts or FDs recorded.</p>}
        </section>

        <section id="insurance" className="card">
          <div className="split"><h2>Insurance</h2>{p.policies.length > 0 && <span className="small">{rupees(sum(p.policies, x => x.annual_premium))} premium a year</span>}</div>
          {p.policies.length > 0 && <p className="sub">Life cover {short(sum(p.policies, lifeCover))} · Health cover {short(cover)}</p>}
          {p.policies.length ? <table style={{ marginTop: 10 }}><tbody>{p.policies.map(x => <tr key={x.id}>
            <td><span className="name">{x.name}</span><br /><span className="small">{x.advance && <>{advanceText(x.advance)}{x.due_note && <br />}</>}{x.due_note}{policyValue(p, x.id) && <>{(x.due_note || x.advance) && <br />}Worth {short(policyValue(p, x.id)!.value)} today</>}</span></td>
            <td className="r"><span className="name">{coverText(x)}</span><br /><span className="small">{rupees(x.annual_premium)} a year</span></td>
          </tr>)}</tbody></table> : <p className="empty">No policies recorded.</p>}
          <a className="more" style={{ display: 'inline-block', marginTop: 12 }} href="#/insurance">Add or update</a>
        </section>

        {upcoming.length > 0 && <section className="card">
          <h2 style={{ marginBottom: 6 }}>Coming up</h2>
          <table><tbody>{upcoming.map(r => <tr key={r.key}><td style={{ width: 72 }}><b>{dueDay(r.due_on)}</b></td><td>{r.body}</td></tr>)}</tbody></table>
        </section>}
      </aside>
    </div>
  )
}

// ---------- Capital gains ----------

export function CapitalGains({ p }: { p: Portfolio }) {
  const fy = fyOf(asOf(p))
  const g = capitalGains(p.sales, fy)
  const taxed = p.holdings.filter(h => h.asset_class !== 'ppf_epf' && !isPolicyValue(h) && !isProperty(h))
  const unrealised = sum(taxed, h => h.value - h.invested)
  const knowsTerm = taxed.every(h => h.short_term_gain != null)
  const shortPart = sum(taxed, h => h.short_term_gain ?? 0)
  const months = Array.from({ length: 12 }, (_, i) => {
    const m = String(((i + 3) % 12) + 1).padStart(2, '0')
    const rows = g.rows.filter(s => s.sold_on.slice(5, 7) === m)
    const of = (t: string) => sum(rows.filter(s => s.term === t), s => s.gain)
    return { label: new Date(2000, (i + 3) % 12).toLocaleDateString('en-US', { month: 'short' }), s: of('short'), l: of('long') }
  })
  const peak = Math.max(1, ...months.flatMap(m => [Math.abs(m.s), Math.abs(m.l)]))
  const losers = taxed.filter(h => (h.asset_class === 'stock' || h.asset_class === 'mutual_fund') && h.value < h.invested).sort((a, b) => (a.value - a.invested) - (b.value - b.invested))
  const loser = losers[0]
  const loss = loser ? loser.invested - loser.value : 0

  return (
    <div className="cols">
      <div className="wide">
        <div className="row">
          <div className="tile peach"><div className="t">Short-term gains</div><div className="big">{rupees(g.short)}</div>Taxed at 20%: {rupees(Math.max(0, g.short) * 0.2)}</div>
          <div className="tile"><div className="t">Long-term gains</div><div className="big">{rupees(g.long)}</div>{g.exemptionLeft > 0 ? 'Under' : 'Above'} the ₹1.25 L yearly exemption</div>
          <div className="tile peach"><div className="t">Estimated tax so far</div><div className="big">{rupees(g.tax)}</div>Includes 4% cess. Excludes surcharge and earlier years' losses</div>
          <div className="tile"><div className="t">Unrealised gains</div><div className="big">{short(unrealised)}</div>{knowsTerm ? `${short(unrealised - shortPart)} long term, ${short(shortPart)} short term` : 'Excludes PPF, EPF and insurance'}</div>
        </div>

        <section className="card">
          <h2>Gains booked this year</h2>
          <div className="row" style={{ margin: '8px 0 14px' }}>
            <span className="key"><i style={{ background: '#F4A98B' }} />Short term</span><span className="key"><i style={{ background: 'var(--accent)' }} />Long term</span>
          </div>
          <div className="scroll"><div style={{ minWidth: 480 }}>
            <div className="months">{months.map(m => <div key={m.label}>
              {(m.s !== 0 || m.l !== 0) && <span style={{ marginBottom: 3 }}>{short(m.s + m.l)}</span>}
              <div className="col">{([[m.s, '#F4A98B'], [m.l, 'var(--accent)']] as const).filter(([v]) => v).map(([v, c]) =>
                <div key={c} style={{ height: Math.max(3, (Math.abs(v) / peak) * 120), background: c, opacity: v < 0 ? 0.35 : 1 }} title={signed(v)} />)}</div>
            </div>)}</div>
            <div className="months" style={{ border: 0 }}>{months.map(m => <div key={m.label} style={{ height: 24, fontSize: 12 }}>{m.label}</div>)}</div>
          </div></div>
          {months.some(m => m.s < 0 || m.l < 0) && <p className="small">Faded bars are losses.</p>}
        </section>

        <section className="card">
          <h2>Sales this year</h2><p className="sub">From your Groww and ICICI Direct statements</p>
          {g.rows.length ? <div className="scroll"><table style={{ minWidth: 600 }}>
            <thead><tr><th>Asset</th><th>Account</th><th>Bought</th><th>Sold</th><th className="r">Gain</th><th>Type</th></tr></thead>
            <tbody>{g.rows.map(s => <tr key={s.id}>
              <td className="name">{s.asset}</td><td>{s.account}</td><td>{s.bought_on ? month(s.bought_on) : '—'}</td><td>{month(s.sold_on)}</td>
              <td className={`r name ${tone(s.gain)}`}>{signed(s.gain)}</td>
              <td><span className={`pill ${s.term === 'long' ? 'good' : 'bad'}`}>{s.term === 'long' ? 'Long term' : 'Short term'}</span></td>
            </tr>)}</tbody>
          </table></div> : <p className="empty">No sales imported for this financial year.</p>}
        </section>
      </div>

      <aside>
        <section className="card">
          <h2>Tax-free room</h2>
          <div className="split" style={{ marginTop: 14, fontSize: 13 }}><span>Long-term exemption used</span><span className="small">{rupees(g.exemptionUsed)} of {rupees(LTCG_EXEMPTION)}</span></div>
          <Bar share={g.exemptionUsed / LTCG_EXEMPTION} />
          <p className="sub">{g.exemptionLeft > 0 ? `You can book about ${rupees(g.exemptionLeft)} more long-term gains before March 31 without paying tax.` : 'This year\'s exemption is used up.'}</p>
        </section>
        <section className="card">
          <h2>Ideas to lower tax</h2>
          <div className="notes" style={{ fontSize: 13 }}>
            {g.exemptionLeft > 0 && <Note><b>Use the exemption.</b> Sell units worth about {rupees(g.exemptionLeft)} of long-term gain and rebuy, so your cost base resets higher.</Note>}
            {loser && g.short > 0 && <Note t="warn"><b>Offset with a loss.</b> {loser.name} is down {rupees(loss)}. Selling it could cut tax on your short-term gains by about {rupees(Math.min(loss, g.short) * 0.208)}, if that loss is short term.</Note>}
            <Note t="bad"><b>Wait for 12 months.</b> Equity held over a year is taxed at 12.5% instead of 20%. Check the buy date before you sell.</Note>
          </div>
        </section>
        <section className="card">
          <h2>Rates used</h2>
          <table style={{ marginTop: 10 }}><tbody>
            <tr><td>Listed equity and equity funds, held 12 months or less</td><td className="r name">20%</td></tr>
            <tr><td>Same, held over 12 months, above ₹1.25 L</td><td className="r name">12.5%</td></tr>
          </tbody></table>
          <p className="small">Plus 4% cess. Covers equity only: debt fund and intraday sales are left out. Confirm with your tax adviser before filing.</p>
        </section>
      </aside>
    </div>
  )
}

// ---------- Reports ----------

export function Reports({ p }: { p: Portfolio }) {
  const months = p.periods.filter(x => x.kind === 'month')
  const quarters = p.periods.filter(x => x.kind === 'quarter')
  const years = p.periods.filter(x => x.kind === 'year')
  const beat = (rows: typeof months) => rows.filter(x => (x.return_pct ?? 0) > (x.benchmark_pct ?? 0)).length
  if (!p.periods.length) {
    return <section className="card"><h2>No reports yet</h2><p className="empty">Period returns need your deposits and the Nifty 50 for each month. Holdings and capital gains statements do not include those, so this page stays empty for imported data for now.</p></section>
  }
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })
  return (
    <div className="stack">
      <div className="tabs">{([['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['annual', 'Annual']]).map(([id, l]) => <button key={id} className="btn" onClick={() => jump(id)}>{l}</button>)}</div>
      <section id="monthly" className="card">
        <h2>Month by month</h2><p className="sub">Return excludes new money you added, so it compares fairly with the Nifty 50.</p>
        <div className="scroll"><table style={{ minWidth: 560 }}>
          <thead><tr><th>Month</th><th className="r">New money</th><th className="r">Month-end value</th><th className="r">Your return</th><th className="r">Nifty 50</th><th className="r">Result</th></tr></thead>
          <tbody>{months.map(m => <tr key={m.id}>
            <td className="name">{m.label}</td><td className="r">{rupees(m.new_money ?? 0)}</td><td className="r">{short(m.end_value ?? 0)}</td>
            <td className={`r name ${tone(m.return_pct ?? 0)}`}>{pct(m.return_pct ?? 0, 2)}</td><td className={`r ${tone(m.benchmark_pct ?? 0)}`}>{pct(m.benchmark_pct ?? 0, 2)}</td>
            <td className="r">{beat([m]) ? <span className="pill good">Ahead</span> : <span className="pill bad">Behind</span>}</td>
          </tr>)}</tbody>
        </table></div>
      </section>
      <section id="quarterly" className="card">
        <h2>Quarter by quarter</h2>
        <div className="row" style={{ marginTop: 14 }}>{quarters.map((q, i) => <div key={q.id} className={`tile ${i % 2 ? 'peach' : ''}`}>
          {q.label}<div className="big">{pct(q.return_pct ?? 0)}</div>Nifty 50: {pct(q.benchmark_pct ?? 0)}<br />New money: {short(q.new_money ?? 0)}
        </div>)}</div>
      </section>
      <section id="annual" className="card">
        <h2>Year by year</h2><p className="sub">Calendar years. Gain is value minus everything you have put in.</p>
        <div className="scroll"><table style={{ minWidth: 480 }}>
          <thead><tr><th>Year</th><th className="r">Invested to date</th><th className="r">Year-end value</th><th className="r">Total gain</th></tr></thead>
          <tbody>{years.map(y => { const gain = (y.end_value ?? 0) - (y.invested ?? 0); return <tr key={y.id}>
            <td className="name">{y.label}</td><td className="r">{short(y.invested ?? 0)}</td><td className="r">{short(y.end_value ?? 0)}</td><td className={`r name ${tone(gain)}`}>{short(gain)}</td>
          </tr> })}</tbody>
        </table></div>
      </section>
      <section className="card">
        <h2>What the reports say</h2>
        <div className="notes"><Note>You beat the Nifty 50 in {beat(months)} of the last {months.length} months and in {beat(quarters)} of {quarters.length} quarters.</Note>
          <Note>You added {short(sum(months, m => m.new_money ?? 0))} of new money over the months shown.</Note></div>
      </section>
    </div>
  )
}

// ---------- Opportunities ----------

const IDEAS: [string, Tone, string, string, string, string, string, string][] = [
  ['REITs and InvITs', 'good', 'Open now', 'Listed trusts that own offices, malls or infrastructure and pay out rental income.', 'One unit, bought like a share. About ₹10,000 to ₹15,000.', 'Daily on the exchange', 'Medium', 'Gains taxed like equity. Payouts taxed separately.'],
  ['Gold funds and bonds', 'good', 'Open now', 'Gold ETFs, or existing Sovereign Gold Bonds bought on the exchange, as a hedge against falling markets.', 'One unit, small amounts.', 'Daily on the exchange', 'Medium', 'Differs by instrument. Check before selling.'],
  ['Government bonds', 'good', 'Open now', 'Government securities and target-maturity funds for steady, predictable income.', 'Small amounts through your broker or RBI Retail Direct.', 'High, with price swings before maturity', 'Low', 'Interest taxed at your slab rate.'],
  ['Specialised investment funds', 'warn', 'Needs ₹10 L', 'A step between mutual funds and PMS. Can run long-short and other flexible strategies.', '₹10 L across one fund house, counted by PAN.', 'Depends on the fund', 'Medium to high', 'Depends on the strategy.'],
  ['Small and medium REITs', 'warn', 'Needs ₹10 L', 'Fractional ownership of a single rent-yielding property, such as a leased office.', '₹10 L per unit.', 'Low at first. Few buyers on the exchange.', 'Medium to high', 'Rental payouts taxed on receipt.'],
  ['PMS and AIFs', 'bad', 'Needs ₹50 L to ₹1 Cr', 'Private pools for experienced investors: PMS, and AIF categories I, II and III from venture to hedge funds.', 'PMS ₹50 L. AIF ₹1 Cr unless you are an accredited investor.', 'Often locked in for years', 'High', 'Depends on the fund and category.'],
  ['Private equity', 'bad', 'Needs ₹1 Cr', 'Stakes in unlisted companies, usually through a Category II AIF.', '₹1 Cr in most funds.', 'Very low. Several years before exit.', 'Very high', 'Depends on the fund structure.'],
  ['Digital assets', 'bad', 'Open now, very risky', 'Bitcoin, Ether and other crypto. Prices swing sharply and rules can change.', 'Any amount on a registered exchange.', 'Daily, but prices can gap', 'Very high', 'Flat 30% on gains, no loss set-off, 1% TDS on sales.'],
]

export function Opportunities({ p }: { p: Portfolio }) {
  const total = sum(p.holdings, h => h.value)
  return (
    <div className="stack">
      <section className="card">
        <h2>An example way to split new money</h2><p className="sub">A common framework, not advice for you. Keep most money in the core and treat the rest as small bets.</p>
        <div style={{ display: 'flex', height: 22, gap: 3, borderRadius: 6, overflow: 'hidden' }} role="img" aria-label="Example split: 70 percent core, 20 percent satellite, 10 percent high risk">
          <div style={{ flex: 70, background: 'var(--accent)' }} /><div style={{ flex: 20, background: '#7FB08F' }} /><div style={{ flex: 10, background: '#F4A98B' }} />
        </div>
        <div className="row" style={{ marginTop: 14, fontSize: 13, lineHeight: 1.5 }}>
          {[['Core, about 70%', 'Index funds, flexi-cap funds, PPF, EPF'], ['Satellite, about 20%', 'REITs, gold, government bonds, specialised funds'], ['High risk, up to 10%', 'AIFs, private equity, SM REITs, digital assets']].map(([a, b]) => <div key={a} style={{ flex: '1 1 220px' }}><b>{a}</b><br />{b}</div>)}
        </div>
      </section>
      {total > 0 && <Note t="warn"><b>Where you stand today.</b> Your net worth of {short(total)} is {total < 1e7 ? 'below' : 'above'} the ₹1 Cr AIF minimum ticket. {total < 1e7
        ? 'A PMS or AIF would take most or all of it, so those are out of reach in practice. REITs, gold and bonds are open to you now.'
        : 'Even so, a single PMS or AIF ticket would be a large share of it.'}</Note>}
      <div className="row">{IDEAS.map(([name, t, tag, about, ...facts]) => <section key={name} className="card" style={{ flex: '1 1 300px', padding: 22 }}>
        <div className="split" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}><h3>{name}</h3><span className={`pill ${t}`}>{tag}</span></div>
        <p style={{ margin: '10px 0 12px', lineHeight: 1.5, color: 'var(--soft)' }}>{about}</p>
        {['Entry', 'Liquidity', 'Risk', 'Tax'].map((k, i) => <div className="fact" key={k}><span>{k}</span><span>{facts[i]}</span></div>)}
      </section>)}</div>
      <p className="small">Ideas to research, not recommendations. Entry amounts and tax rules were checked in December 2026 and can change. Speak to a SEBI-registered adviser before you invest.</p>
    </div>
  )
}

// ---------- Import ----------

type Slot = { account: string; kind: 'holdings' | 'sales' | 'trades'; cls: 'stock' | 'mutual_fund'; title: string; steps: string[]; reads: string }
const SETUP = 'Transaction history is not set up in your database yet. Run the setup in Supabase first.'
const READS_H = 'Name, quantity, average cost or invested amount, and current value.'
const READS_S = 'Name, buy and sell dates, gain or loss, short or long term.'
const READS_T = 'Name, date, buy or sell, quantity and price of every transaction.'
const SLOTS: Slot[] = [
  { account: 'ICICI Direct', kind: 'holdings', cls: 'stock', title: 'Stock holdings', reads: READS_H, steps: ['Log in and open Portfolio, then Stocks.', 'Choose Download and pick the Summary report.', 'Upload the .xls file as it is.'] },
  { account: 'ICICI Direct', kind: 'sales', cls: 'stock', title: 'Capital gains, stocks', reads: READS_S, steps: ['Open Portfolio and Statements, then Capital Gain.', 'Choose Equity and pick the financial year.', 'View trade wise, and download.'] },
  { account: 'Groww', kind: 'holdings', cls: 'stock', title: 'Stock holdings', reads: READS_H, steps: ['Open your profile, then Reports.', 'Under Holdings, choose the Stocks holding statement and Download.'] },
  { account: 'Groww', kind: 'holdings', cls: 'mutual_fund', title: 'Mutual fund holdings', reads: READS_H, steps: ['Open your profile, then Reports.', 'Download your mutual fund holdings.'] },
  { account: 'Groww', kind: 'sales', cls: 'stock', title: 'Capital gains, stocks', reads: READS_S, steps: ['Open your profile, then Reports.', 'Under Tax Filing, pick Capital Gains for Stocks and the financial year.'] },
  { account: 'Groww', kind: 'sales', cls: 'mutual_fund', title: 'Capital gains, mutual funds', reads: READS_S, steps: ['Open your profile, then Reports.', 'Under Tax Filing, pick Capital Gains for Mutual Funds and the financial year.'] },
  { account: 'ICICI Direct', kind: 'trades', cls: 'stock', title: 'Transaction report, stocks', reads: READS_T, steps: ['Open Portfolio, then Stocks, and choose Download.', 'Pick the version that lists every transaction with its date, not the Summary.', 'If it covers one period at a time, upload each one.'] },
  { account: 'Groww', kind: 'trades', cls: 'stock', title: 'Transaction report, stocks', reads: READS_T, steps: ['Open your profile, then Reports.', 'Choose the order history for Stocks, from your first purchase to today.'] },
  { account: 'Groww', kind: 'trades', cls: 'mutual_fund', title: 'Transaction report, mutual funds', reads: READS_T, steps: ['Open your profile, then Reports.', 'Choose the order history for Mutual Funds, from your first purchase to today.'] },
]

function ImportCard({ slot, reload }: { slot: Slot; reload: () => Promise<void> }) {
  type Preview = { file: string; rows: object[]; skipped: number; total: number; otherTax: number; emptyFy: number | null }
  const [preview, setPreview] = useState<Preview | null>(null)
  const [state, setState] = useState<{ t: 'error' | 'ok'; msg: string } | null>(null)
  const [busy, setBusy] = useState(false)

  async function pick(file: File | undefined) {
    if (!file) return
    setPreview(null); setState(null)
    try {
      const guard = (covers: Covers) => {
        if (covers && covers !== slot.cls) {
          throw new Error(covers === 'mutual_fund' ? 'This is a mutual fund statement. Upload it in a mutual fund box instead.' : 'This is a stock statement. Upload it in a stock box instead.')
        }
      }
      if (slot.kind === 'holdings') {
        const r = await parseHoldings(file)
        guard(r.covers)
        setPreview({ file: file.name, rows: r.rows, skipped: r.skipped, total: sum(r.rows, x => x.value), otherTax: 0, emptyFy: null })
      } else if (slot.kind === 'trades') {
        const r = await parseTrades(file)
        guard(r.covers)
        setPreview({ file: file.name, rows: r.rows, skipped: r.skipped, total: sum(r.rows, x => (x.side === 'buy' ? x.units * x.price : 0)), otherTax: 0, emptyFy: null })
      } else {
        const r = await parseSales(file)
        guard(r.covers)
        setPreview({ file: file.name, rows: r.rows, skipped: r.skipped, total: sum(r.rows, x => x.gain), otherTax: r.otherTax, emptyFy: r.emptyFy })
      }
    } catch (e) { setState({ t: 'error', msg: (e as Error).message }) }
  }

  async function save() {
    setBusy(true)
    const { file, rows, emptyFy } = preview!
    try {
      if (emptyFy != null) {
        await recordNoSales(slot.account, slot.cls, emptyFy, file)
        setState({ t: 'ok', msg: `Saved. No sales in ${fyLabel(emptyFy)}.` })
      } else {
        const { data, error } = await supabase!.rpc(`import_${slot.kind}`,
          { p_account: slot.account, p_asset_class: slot.cls, p_file_name: file, p_rows: rows })
        if (error) throw new Error(error.code === 'PGRST202' ? SETUP : error.message)
        setState({ t: 'ok', msg: `Saved ${data} rows.` })
      }
      setPreview(null)
      await reload()
    } catch (e) { setState({ t: 'error', msg: (e as Error).message }) }
    setBusy(false)
  }

  return (
    <section className="card" style={{ flex: '1 1 320px', padding: 22 }}>
      <div className="small" style={{ fontWeight: 600, letterSpacing: 1.5 }}>{slot.account.toUpperCase()}</div>
      <h3>{slot.title}</h3>
      <label className="drop"><input type="file" accept=".csv,.xlsx,.xls,.tsv,.txt" aria-label={`${slot.account} ${slot.title}`} onChange={e => { void pick(e.target.files?.[0]); e.target.value = '' }} />
        <b style={{ color: 'var(--ink)' }}>Choose a file</b> (.xls, .xlsx or .csv)</label>
      {preview && <div className="notes"><Note t={preview.skipped || preview.otherTax ? 'warn' : 'good'}>
        {preview.emptyFy != null
          ? `This statement is valid and shows no sales in ${fyLabel(preview.emptyFy)}. Saving records that, and clears any sales saved for that year from this account.`
          : `Read ${preview.rows.length} ${preview.rows.length === 1 ? 'row' : 'rows'} from ${preview.file}. Total ${slot.kind === 'holdings' ? 'value' : slot.kind === 'trades' ? 'bought' : 'gain'}: ${rupees(preview.total)}. Check this against your statement before saving.`}
        {preview.skipped > 0 && ` Rows that could not be read and will be left out: ${preview.skipped}.`}
        {preview.otherTax > 0 && ` Debt fund or intraday sales left out, because they are taxed differently: ${preview.otherTax}.`}</Note>
        <div className="tabs"><button className="btn primary" disabled={busy} onClick={() => void save()}>Save to dashboard</button><button className="btn" disabled={busy} onClick={() => setPreview(null)}>Cancel</button></div></div>}
      {state && <p className={state.t} role="status" style={{ marginTop: 12 }}>{state.msg}</p>}
      <p style={{ fontSize: 13, fontWeight: 600, marginTop: 16 }}>Where to find it</p>
      <ol>{slot.steps.map(s => <li key={s}>{s}</li>)}</ol>
      <p style={{ fontSize: 13, fontWeight: 600, margin: '12px 0 6px' }}>What gets read</p><p className="small">{slot.reads}</p>
    </section>
  )
}

export function ImportPage({ p, reload }: { p: Portfolio; reload: () => Promise<void> }) {
  const mine = p.imports.filter(i => !i.is_sample)
  return (
    <div className="stack">
      {!p.tradesReady && <Note t="warn"><b>One step left for transaction reports.</b> {SETUP} Everything else works as before.</Note>}
      <div className="row">{SLOTS.map(s => <ImportCard key={s.account + s.title} slot={s} reload={reload} />)}</div>
      {mine.length > 0 && <section className="card"><div className="split"><h2>Past imports</h2><a className="btn" href="#/manage">Delete uploaded data</a></div><table style={{ marginTop: 10 }}><tbody>
        {mine.map(i => <tr key={i.id}><td className="name">{i.source}</td><td>{fullDay(i.imported_on)}</td><td className="r">{i.row_count} rows</td></tr>)}</tbody></table></section>}
      <section className="card">
        <h2>How the import works</h2>
        <div className="row" style={{ gap: 12, marginTop: 14 }}>{[
          ['Download', 'Get the files above from ICICI Direct and Groww.'],
          ['Tidy up', 'Use the Excel or CSV version, not PDF. Remove any password first.'],
          ['Choose the file', 'It is read in your browser. Only the rows are saved, not the file.'],
          ['Check the preview', 'Compare the row count and total with your statement.'],
          ['Save', 'New holdings replace that account\'s old ones. Repeat monthly, or after you sell.'],
        ].map(([t, d], i) => <div className="step" key={t}><i>{i + 1}</i><p style={{ fontWeight: 600, marginTop: 10, color: 'var(--ink)' }}>{t}</p><p>{d}</p></div>)}</div>
      </section>
      <section className="card"><h2>Before you upload</h2><div className="notes">
        <Note t="warn"><b>Cover every year.</b> For capital gains, download each financial year you have sold in, not just this one.</Note>
        <Note t="bad"><b>Keep it private.</b> Never include passwords, OTPs or login details. Statements only.</Note>
      </div></section>
    </div>
  )
}
