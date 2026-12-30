import { allInPlace, essentialsOf, ProtectFirst } from './protect'
import { profileOf } from './riskProfile'
import { useEffect, useRef, useState } from 'react'
import setup from '../supabase/migrations/20261228130000_cashflow.sql?raw'
import {
  ALL, booksOf, deleteFlows, EARN, importFlows, INVEST, moveFlows, NEEDS, ONCE, repeating, sheetOf, sortOf, sortRows, typeFlow, UNSORTED, WANTS, wording, type Books, type Flow, type Sheet,
} from './cash'
import { readStatement, type Statement } from './cashParse'
import { fullDay, localToday, rupees, short, sqlEditor, sum, type Portfolio } from './data'
import { NeedsPassword } from './policyPdf'
import { readSlip, replaces, saveSlip, slipsOf, type Slip, type SlipRead } from './slip'

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthName = (m: string, year = true) => `${MON[+m.slice(5) - 1]}${year ? ` ${m.slice(0, 4)}` : ''}`
const money = (v: number) => (v < 0 ? '−' : '') + rupees(Math.abs(Math.round(v)))
const pc = (a: number, b: number) => (b > 0 ? Math.round(a / b * 100) : 0)

// ---------- Reading a statement ----------

function StatementFile({ file, p, reload, onDone }: { file: File; p: Portfolio; reload: () => Promise<void>; onDone: (msg: string | null) => void }) {
  const [read, setRead] = useState<Statement | null>(null), [account, setAccount] = useState(''), [card, setCard] = useState(false)
  const [msg, setMsg] = useState('Reading…'), [error, setError] = useState(''), [locked, setLocked] = useState(false), [busy, setBusy] = useState(false)
  const live = useRef(true)
  async function open(password?: string) {
    setError(''); setMsg('Reading…'); setLocked(false)
    try {
      const r = await readStatement(file, password, { stopped: () => !live.current, onPage: (n, of) => live.current && setMsg(`Reading the scan, page ${n} of up to ${of}…`) })
      if (live.current) { setRead(r); setAccount(r.account); setCard(r.card) }
    } catch (e) { if (!live.current) return; if (e instanceof NeedsPassword) { setLocked(true); setError(e.wrong ? 'That password did not open it. Try again.' : '') } else setError((e as Error).message) }
  }
  useEffect(() => { live.current = true; void open(); return () => { live.current = false } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  async function save() {
    setBusy(true); setError('')
    try { const n = await importFlows(account.trim(), card ? 'card' : 'bank', file.name, sortRows(read!.rows, card ? 'card' : 'bank', p.flows)); await reload(); onDone(`Saved ${n} payments from ${account.trim()}.`) }
    catch (e) { setError((e as Error).message); setBusy(false) }
  }
  const days = read ? read.rows.map(r => r.on_date).sort() : [], total = (d: string) => sum(read!.rows.filter(r => r.direction === d), r => r.amount)
  const names = [...new Set(p.flows.filter(f => f.kind !== 'typed').map(f => f.account))]
  return <div className="stmt">
    <div className="split"><b style={{ overflowWrap: 'anywhere' }}>{file.name}</b><button className="textlink more" onClick={() => onDone(null)}>Remove</button></div>
    {locked && <form className="unlock" style={{ marginTop: 10 }} onSubmit={e => { e.preventDefault(); void open(String(new FormData(e.currentTarget).get('pdfpass'))) }}><p className="small" style={{ flex: '1 1 100%' }}>This PDF has a password. Your bank's email says what it is. It is used only on this device and is not saved.</p><input name="pdfpass" type="password" required autoComplete="off" aria-label="PDF password" /><button className="btn">Open</button></form>}
    {!read && !locked && !error && <p className="small" role="status">{msg}</p>}
    {read && <>
      <div className="pair form2"><label className="field">Name this account<input list="accounts" value={account} maxLength={60} placeholder="For example, SBI account 1234" onChange={e => setAccount(e.target.value)} /></label>
        <label className="field">What is it?<select value={card ? 'card' : 'bank'} onChange={e => setCard(e.target.value === 'card')}><option value="bank">Bank account</option><option value="card">Credit card</option></select></label></div>
      <datalist id="accounts">{names.map(n => <option key={n} value={n} />)}</datalist>
      <p className="small" style={{ margin: '12px 0' }}>{read.rows.length} payments, {fullDay(days[0])} to {fullDay(days.at(-1)!)}. {card ? 'Paid or refunded' : 'Money in'} {rupees(Math.round(total('in')))}, {card ? 'spent' : 'money out'} {rupees(Math.round(total('out')))}.{read.breaks === 0 && ' Every entry matches the bank\'s running balance.'}</p>
      {(read.breaks ?? 0) > 0 && <p className="error small">The running balance does not add up in {read.breaks} {read.breaks === 1 ? 'place' : 'places'}, so an entry may be missing or misread. Compare the totals with your statement.</p>}
      {read.skipped > 0 && <p className="error small">{read.skipped} {read.skipped === 1 ? 'row' : 'rows'} could not be read and will be left out.</p>}
      <button className="btn primary" disabled={busy || !account.trim()} onClick={() => void save()}>{busy ? 'Saving…' : 'Save to dashboard'}</button></>}
    {error && <p className="error" role="alert" style={{ marginTop: 10 }}>{error}</p>}
  </div>
}

/** One salary slip: what was read, for the owner to check and correct before it is saved. */
function SlipFile({ file, p, reload, onDone }: { file: File; p: Portfolio; reload: () => Promise<void>; onDone: (msg: string | null) => void }) {
  const [read, setRead] = useState<SlipRead | null>(null), [form, setForm] = useState({ month: '', employer: '', gross: '', tax: '', pf: '', net: '' })
  const [msg, setMsg] = useState('Reading…'), [error, setError] = useState(''), [locked, setLocked] = useState(false), [busy, setBusy] = useState(false)
  const live = useRef(true)
  const show = (v?: number) => (v ? v.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : ''), value = (s: string) => Number(s.replace(/[^\d.]/g, '')) || 0
  async function open(password?: string) {
    setError(''); setMsg('Reading…'); setLocked(false)
    try {
      const r = await readSlip(file, password, { stopped: () => !live.current, onPage: n => live.current && setMsg(`Reading the picture, page ${n}. This takes a few seconds…`) })
      if (!live.current) return
      // Most people have one employer, so a slip without a clear name follows the last one.
      setRead(r); setForm({ month: r.month ?? '', employer: r.employer ?? slipsOf(p.flows).at(-1)?.x.employer ?? '', gross: show(r.gross), tax: show(r.tax), pf: show(r.pf), net: show(r.net) })
    } catch (e) { if (!live.current) return; if (e instanceof NeedsPassword) { setLocked(true); setError(e.wrong ? 'That password did not open it. Try again.' : '') } else { setError((e as Error).message); setRead({ adds: null }) } }
  }
  useEffect(() => { live.current = true; void open(); return () => { live.current = false } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const net = value(form.net), gross = Math.max(value(form.gross), net), tax = value(form.tax), pf = value(form.pf), other = Math.round((gross - net - tax - pf) * 100) / 100
  const slip: Slip = { month: form.month, employer: form.employer.trim(), gross, tax, pf, other: Math.max(0, other), net }
  async function save() {
    if (!form.month) return setError('Choose the month this slip is for.')
    if (!net) return setError('Enter the take-home pay.')
    if (other < -2) return setError('Tax and provident fund are more than the difference between gross pay and take-home. Please check the figures.')
    setBusy(true); setError('')
    try { await saveSlip(p.flows, slip); await reload(); onDone(`Saved your ${monthName(form.month)} salary slip.`) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  const [y, m] = localToday().split('-').map(Number), months = Array.from({ length: 36 }, (_, i) => { const d = new Date(Date.UTC(y, m - 1 - i, 1)); return d.toISOString().slice(0, 7) })
  if (form.month && !months.includes(form.month)) months.push(form.month)
  const box = (k: 'gross' | 'tax' | 'pf' | 'net', label: string) => <label className="field">{label}<input inputMode="decimal" placeholder="0" value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} onBlur={() => setForm(f => ({ ...f, [k]: show(value(f[k])) }))} /></label>
  return <div className="stmt">
    <div className="split"><b style={{ overflowWrap: 'anywhere' }}>{file.name}</b><button className="textlink more" onClick={() => onDone(null)}>Remove</button></div>
    {locked && <form className="unlock" style={{ marginTop: 10 }} onSubmit={e => { e.preventDefault(); void open(String(new FormData(e.currentTarget).get('slippass'))) }}><p className="small" style={{ flex: '1 1 100%' }}>This slip has a password, often your PAN or date of birth. It is used only on this device and is not saved.</p><input name="slippass" type="password" required autoComplete="off" aria-label="Salary slip password" /><button className="btn">Open</button></form>}
    {!read && !locked && !error && <p className="small" role="status">{msg}</p>}
    {read && <>
      <p className={read.net == null ? 'error small' : 'small'} style={{ marginTop: 10 }}>{read.net == null ? 'The take-home pay could not be read. Please fill in the boxes.' : read.adds ? 'Read from your slip, and gross pay less deductions equals take-home. Check it and save.' : read.adds === false ? 'Gross pay less deductions does not equal take-home on this slip, so check each figure before you save.' : 'Read from your slip. Please check each figure before you save.'}</p>
      <div className="pair form2"><label className="field">Month<select value={form.month} onChange={e => setForm({ ...form, month: e.target.value })}><option value="">Choose</option>{months.map(v => <option key={v} value={v}>{monthName(v)}</option>)}</select></label>
        <label className="field">Employer<input value={form.employer} maxLength={60} onChange={e => setForm({ ...form, employer: e.target.value })} /></label>
        {box('gross', 'Gross pay (₹)')}{box('tax', 'Income tax (₹)')}{box('pf', 'Provident fund (₹)')}{box('net', 'Take-home pay (₹)')}</div>
      {other > 0 && <p className="small" style={{ marginTop: 10 }}>Other deductions: {rupees(other)}</p>}
      {form.month && replaces(p.flows, slip).length > 0 && <p className="small" style={{ marginTop: 6 }}>You already saved a slip for this month. Saving replaces it.</p>}
      <button className="btn primary" style={{ marginTop: 12 }} disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save salary'}</button></>}
    {error && <p className="error" role="alert" style={{ marginTop: 10 }}>{error}</p>}
  </div>
}

/** Every saved slip, and what tax and provident fund add up to this financial year. */
function Slips({ p, b, act, busy }: { p: Portfolio; b: Books; act: (work: () => Promise<void>, msg: string) => Promise<void>; busy: boolean }) {
  const all = slipsOf(p.flows).sort((x, y) => y.x.month.localeCompare(x.x.month))
  if (!all.length) return null
  const [y, m] = localToday().split('-').map(Number), start = `${m > 3 ? y : y - 1}-04`, year = all.filter(s => s.x.month >= start), t = (k: 'gross' | 'tax' | 'pf' | 'net') => sum(year, s => s.x[k])
  const covered = (v: string) => all.some(s => s.x.month === v) || sheetOf(b, [v]).earn.some(l => l.category === 'Salary'), missing = b.full.filter(v => !covered(v))
  const twice = all.filter(s => !b.slips.has(s.f.id) && p.flows.some(f => f.kind === 'bank' && f.direction === 'in' && f.category === 'Salary' && f.on_date.slice(0, 7) === s.x.month))
  return <section className="card"><h2>Your salary</h2><p className="sub">Your take-home pay counts as money in. Tax and provident fund are taken out before it reaches you, so they are shown here and not in your spending.</p>
    {year.length > 0 && <div className="flow"><div><span className="small">Gross pay this financial year</span><div className="big">{short(t('gross'))}</div></div><div><span className="small">Income tax paid</span><div className="big">{short(t('tax'))}</div></div><div><span className="small">Into provident fund</span><div className="big hot">{short(t('pf'))}</div></div><div><span className="small">Take-home</span><div className="big">{short(t('net'))}</div></div></div>}
    {missing.length > 0 && <p className="small" style={{ marginBottom: 10 }}>No salary found for {missing.map(v => monthName(v)).join(', ')}. Add those slips so your monthly average is right.</p>}
    {twice.length > 0 && <div className="note warn" style={{ marginBottom: 12 }}><b className="k">Check this</b><span>Your bank also shows a different salary in {twice.map(s => monthName(s.x.month)).join(', ')}. Both are counted. If they are the same salary, delete that slip.</span></div>}
    <div className="scroll years" tabIndex={0} role="region" aria-label="Salary slips"><table className="ledger"><thead><tr><th>Month</th><th>Gross pay</th><th>Income tax</th><th>Provident fund</th><th>Other</th><th>Take-home</th><th></th></tr></thead><tbody>{all.map(({ f, x }) => <tr key={f.id}><th>{monthName(x.month)}<div className="small">{x.employer || 'Salary'}{b.slips.has(f.id) && ' · found in your bank, counted once'}</div></th><td>{rupees(x.gross)}</td><td>{rupees(x.tax)}</td><td>{rupees(x.pf)}</td><td>{rupees(x.other)}</td><td>{rupees(x.net)}</td><td><button className="btn" disabled={busy} aria-label={`Delete the ${monthName(x.month)} slip`} onClick={() => void act(() => deleteFlows([f], false), `Deleted the ${monthName(x.month)} slip.`)}>✕</button></td></tr>)}</tbody></table></div>
    <p className="small" style={{ marginTop: 12 }}>Keep your total provident fund balance up to date in <a className="more" href="#/ppf">PPF and EPF</a>. It is not added there from the slips.</p></section>
}

function AddMoney({ p, reload }: { p: Portfolio; reload: () => Promise<void> }) {
  const [files, setFiles] = useState<{ key: number; file: File; slip: boolean }[]>([]), [ok, setOk] = useState(''), [error, setError] = useState('')
  const [way, setWay] = useState<'in' | 'out'>('out'), [busy, setBusy] = useState(false), next = useRef(1), form = useRef<HTMLFormElement>(null)
  const choose = (list: FileList | null, slip: boolean) => { const f = [...list ?? []].map(file => ({ key: next.current++, file, slip })); setOk(''); setFiles(all => [...all, ...f]) }
  const queue = (slip: boolean) => files.filter(f => f.slip === slip).map(f => { const props = { file: f.file, p, reload, onDone: (m: string | null) => { setFiles(all => all.filter(v => v.key !== f.key)); if (m) setOk(m) } }; return slip ? <SlipFile key={f.key} {...props} /> : <StatementFile key={f.key} {...props} /> })
  async function add(d: FormData) {
    const amount = Number(String(d.get('amount')).replace(/[^\d.]/g, '')), detail = String(d.get('detail')).trim(), monthly = d.get('often') === 'monthly', category = String(d.get('category'))
    setError(''); setOk('')
    if (!amount) return setError('Enter an amount.')
    setBusy(true)
    try { await typeFlow({ amount, detail: detail || category, monthly, category, direction: way, on_date: String(d.get('on')) || localToday() }); await reload(); form.current?.reset(); setOk('Saved.') } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  return <section className="card" id="add"><h2>Add your money in and out</h2>
    <div className="cols" style={{ marginTop: 16 }}>
      <div className="half"><h3>On a salary? Upload your salary slip</h3>
        <label className="drop"><input type="file" multiple accept=".pdf,application/pdf,image/*" aria-label="Salary slip" onChange={e => { choose(e.target.files, true); e.target.value = '' }} />
          <b style={{ color: 'var(--ink)' }}>Choose slips</b> (PDF or photo, one or several months)</label>
        {queue(true)}
        <p className="small" style={{ margin: '10px 0 26px' }}>It fills in your gross pay, tax, provident fund and take-home. If the same salary is in your bank statement, it is counted once.</p>
        <h3>Upload bank and card statements</h3>
        <label className="drop"><input type="file" multiple accept=".csv,.xlsx,.xls,.tsv,.txt,.pdf,application/pdf,image/*" aria-label="Bank or card statement" onChange={e => { choose(e.target.files, false); e.target.value = '' }} />
          <b style={{ color: 'var(--ink)' }}>Choose files</b> (Excel, CSV or PDF)</label>
        {queue(false)}
        <ol><li>In your bank's website or app, open Statements and choose the last 6 months.</li><li>Download Excel or CSV if you can. PDF works too.</li><li>Do the same for each credit card, so its spending is split into food, travel and so on.</li></ol>
        <p className="small" style={{ marginTop: 10 }}>Files are read on your device. Only the payments are saved, with long account and phone numbers shortened.</p></div>
      <form className="side" ref={form} onSubmit={e => { e.preventDefault(); void add(new FormData(e.currentTarget)) }}><h3>Or type it in</h3>
        <p className="small" style={{ margin: '8px 0 12px' }}>Good for cash, or for a quick start before you upload.</p>
        <div className="ranges">{([['out', 'Money out'], ['in', 'Money in']] as const).map(([v, l]) => <button type="button" key={v} aria-pressed={way === v} onClick={() => setWay(v)}>{l}</button>)}</div>
        <div className="pair form2"><label className="field">Amount (₹)<input name="amount" inputMode="decimal" required placeholder="0" /></label>
          <label className="field">Type<select name="category" key={way}>{(way === 'in' ? EARN : [...NEEDS, ...WANTS.filter(c => c !== UNSORTED), INVEST, ONCE]).map(c => <option key={c}>{c}</option>)}</select></label>
          <label className="field">How often<select name="often"><option value="monthly">Every month</option><option value="once">Once</option></select></label>
          <label className="field">Date<input name="on" type="date" defaultValue={localToday()} max={localToday()} /></label>
          <label className="field full">Note<input name="detail" maxLength={60} placeholder="Optional" /></label></div>
        <button className="btn primary" disabled={busy} style={{ marginTop: 14 }}>Add</button></form>
    </div>
    {ok && <p className="ok" role="status" style={{ marginTop: 14 }}>{ok}</p>}{error && <p className="error" role="alert" style={{ marginTop: 14 }}>{error}</p>}
  </section>
}

// ---------- The picture ----------

type Node = { name: string; v: number; color: string }
/** Income on the left, where it went on the right. Every band is as thick as its amount. */
function FlowPicture({ s, pick }: { s: Sheet; pick: (c: string) => void }) {
  const SPEND = 'var(--other)', IN = 'var(--past)'
  const good = s.spend.filter(l => l.amount > 0), back = -sum(s.spend.filter(l => l.amount < 0), l => l.amount), top = good.slice(0, good.length > 7 ? 6 : 7), rest = good.slice(top.length)
  const left: Node[] = [...s.earn.filter(l => l.amount > 0).map(l => ({ name: l.category, v: l.amount, color: IN })), { name: 'Refunds', v: back, color: IN }, { name: 'Taken from investments', v: -s.invested, color: 'var(--accent)' }, { name: 'From your savings', v: -s.left, color: 'var(--down)' }].filter(n => n.v >= 1)
  const right: Node[] = [...top.map(l => ({ name: l.category, v: l.amount, color: SPEND })), { name: `${rest.length} more`, v: sum(rest, l => l.amount), color: SPEND }, { name: 'Invested', v: s.invested, color: 'var(--accent)' }, { name: 'Left over', v: s.left, color: 'var(--extra)' }].filter(n => n.v >= 1)
  const total = Math.max(sum(left, n => n.v), sum(right, n => n.v))
  if (!total) return null
  const scale = 230 / total, place = (nodes: Node[]) => { let y = 0, run = 0; return { nodes: nodes.map(n => { const h = Math.max(1.5, n.v * scale), slot = Math.max(42, h + 10), o = { ...n, h, y: y + (slot - h) / 2, mid: y + slot / 2, at: run }; y += slot; run += n.v * scale; return o }), height: y } }
  const L = place(left), R = place(right), H = Math.max(L.height, R.height, 240), padL = (H - L.height) / 2, padR = (H - R.height) / 2, mid = (H - 230) / 2
  const band = (x0: number, y0: number, h0: number, x1: number, y1: number, h1: number) => { const c = (x0 + x1) / 2; return `M${x0},${y0}C${c},${y0} ${c},${y1} ${x1},${y1}V${y1 + h1}C${c},${y1 + h1} ${c},${y0 + h0} ${x0},${y0 + h0}Z` }
  return <div className="sankey" style={{ height: H }}>
    <div>{L.nodes.map(n => <div key={n.name} style={{ top: padL + n.mid }}><b>{short(n.v)}</b><span>{n.name}</span></div>)}</div>
    <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" role="img" aria-label={`Money in: ${left.map(n => `${n.name} ${short(n.v)}`).join(', ')}. Money out: ${right.map(n => `${n.name} ${short(n.v)}`).join(', ')}.`}>
      {L.nodes.map(n => <g key={n.name}><path d={band(1.5, padL + n.y, n.h, 47, mid + n.at, n.h)} fill={n.color} fillOpacity=".34" /><rect x="0" y={padL + n.y} width="1.5" height={n.h} fill={n.color} /></g>)}
      <rect x="47" y={mid} width="3" height="230" fill="var(--ink)" fillOpacity=".85" />
      {R.nodes.map(n => <g key={n.name}><path d={band(50, mid + n.at, n.h, 98.5, padR + n.y, n.h)} fill={n.color} fillOpacity=".4" /><rect x="98.5" y={padR + n.y} width="1.5" height={n.h} fill={n.color} /></g>)}
    </svg>
    <div>{R.nodes.map(n => <div key={n.name} style={{ top: padR + n.mid }}><b>{short(n.v)}</b>{top.some(l => l.category === n.name) ? <button className="textlink" onClick={() => pick(n.name)}>{n.name}</button> : <span>{n.name}</span>}</div>)}</div>
  </div>
}

/** Moves a payment to another type. "New type" asks for a name, so any type can be added. */
function TypePicker({ value, label, types, onPick }: { value: string; label: string; types: string[]; onPick: (c: string) => void }) {
  const [own, setOwn] = useState(false)
  if (own) return <input className="typebox" autoFocus maxLength={30} placeholder="Name it, then press Enter" aria-label={`New type for ${label}`} onKeyDown={e => { if (e.key === 'Escape') setOwn(false); if (e.key === 'Enter') e.currentTarget.blur() }} onBlur={e => { setOwn(false); const v = e.target.value.trim(); if (v) onPick(types.find(t => t.toLowerCase() === v.toLowerCase()) ?? v) }} />
  const extra = types.filter(t => !ALL.includes(t)), group = (l: string, list: string[]) => <optgroup label={l}>{list.map(c => <option key={c}>{c}</option>)}</optgroup>
  return <select className="typebox" value={value} aria-label={`Type for ${label}`} onChange={e => (e.target.value === '+' ? setOwn(true) : onPick(e.target.value))}>
    {group('Needs', NEEDS)}{group('Other spending', [...WANTS, ...extra, ONCE])}{group('Income', EARN)}{group('Not spending', [INVEST, 'Own transfers'])}<option value="+">New type…</option></select>
}

let cuts: Record<string, number> = {}
const savingOf = (avg: Sheet) => sum(avg.spend.filter(l => !NEEDS.includes(l.category) && l.category !== UNSORTED && l.category !== 'Credit card bill' && l.amount >= 500), l => l.amount * (cuts[l.category] ?? 0) / 100)

export function CashPage({ p, reload }: { p: Portfolio; reload: () => Promise<void> }) {
  const [view, setView] = useState('avg'), [open, setOpen] = useState(''), [cut, setCut] = useState<Record<string, number>>(cuts), [copied, setCopied] = useState(''), [note, setNote] = useState<{ t: 'ok' | 'error'; msg: string } | null>(null), [busy, setBusy] = useState(false)
  const list = useRef<HTMLElement>(null)
  if (!p.flowsReady) return <div className="stack"><section className="card"><h2>One quick setup, then this page is ready</h2><p className="sub">Your database needs a place to keep income and expenses. Nothing you already have changes.</p>
    <ol style={{ fontSize: 14 }}><li style={{ marginBottom: 12 }}><button className="btn primary" onClick={() => void navigator.clipboard.writeText(setup).then(() => setCopied('Copied.'), () => setCopied('Copying was blocked. Open "See the setup text" below and copy it by hand.'))}>Copy the setup text</button> <span role="status" className="small">{copied}</span></li>
      <li style={{ marginBottom: 12 }}><a className="btn" href={sqlEditor} target="_blank" rel="noreferrer">Open Supabase</a> <span className="small">Opens an empty box in your Alphas project.</span></li><li>Click in the box, paste, click once on an empty part so nothing is highlighted, and press Run. If it asks you to confirm, choose Run again. It should say "Success".</li><li>Come back here and <button className="textlink more" onClick={() => location.reload()}>refresh the page</button>.</li></ol>
    <details className="assume"><summary>See the setup text</summary><pre className="setup" tabIndex={0}>{setup}</pre></details></section></div>

  const b: Books = booksOf(p.flows), add = <AddMoney key="add" p={p} reload={reload} />
  if (!p.flows.length) return <div className="stack">{add}<section className="card"><h2>What you will see here</h2><div className="row" style={{ gap: 12, marginTop: 14 }}>{[['Where money comes from', 'Salary, business, rent, interest and dividends.'], ['Where it goes', 'Rent, food, petrol, travel, cards and bills, sorted for you.'], ['What you can save', 'Costs that rose, subscriptions, and what small cuts add up to.'], ['Where to invest the rest', 'Safety money first, then your goals, then the long term.']].map(([t, d], i) => <div className="step" key={t}><i>{i + 1}</i><p style={{ fontWeight: 600, marginTop: 10, color: 'var(--ink)' }}>{t}</p><p>{d}</p></div>)}</div></section></div>

  const avg = sheetOf(b, b.full), chosen = view !== 'avg' && b.months.includes(view), s = chosen ? sheetOf(b, [view]) : avg
  const types = [...new Set([...ALL, ...p.flows.map(f => f.category)])], per = chosen ? monthName(view) : b.full.length > 1 ? `monthly average, ${monthName(b.full[0], b.full[0].slice(0, 4) !== b.full.at(-1)!.slice(0, 4))} to ${monthName(b.full.at(-1)!)}` : `monthly, from ${monthName(b.full[0])}`
  async function act(work: () => Promise<void>, msg: string) { setBusy(true); setNote(null); try { await work(); await reload(); setNote({ t: 'ok', msg }) } catch (e) { setNote({ t: 'error', msg: `Not saved: ${(e as Error).message}` }) } setBusy(false) }
  /** A type is remembered for everyone paid under the same name. A one-time cost applies to that payment alone. */
  const move = (f: Flow, category: string) => { const same = category !== ONCE && f.payee ? p.flows.filter(v => v.payee === f.payee && v.direction === f.direction && v.category !== ONCE) : p.flows.filter(v => v.id === f.id); void act(() => moveFlows(same, category), `Moved ${same.length === 1 ? '1 payment' : `${same.length} payments`} for ${f.payee || 'this entry'} to ${category}.${category !== ONCE && f.payee ? ' New statements will follow this too.' : ''}`) }
  const pick = (c: string) => { setOpen(c); setTimeout(() => list.current?.scrollIntoView({ behavior: 'smooth' }), 0) }

  // Payments nobody has sorted yet, largest payees first.
  const groups = new Map<string, Flow[]>()
  for (const f of b.rows) if (f.category === UNSORTED || (f.category === 'Other income' && !f.chosen)) { const k = f.payee ? `${f.payee}|${f.direction}` : String(f.id); groups.set(k, [...(groups.get(k) ?? []), f]) }
  const unsorted = [...groups.values()].sort((x, y) => sum(y, f => f.amount) - sum(x, f => f.amount))

  const wants = avg.spend.filter(l => !NEEDS.includes(l.category) && l.category !== UNSORTED && l.category !== 'Credit card bill' && l.amount >= 500)
  const saving = sum(wants, l => l.amount * (cut[l.category] ?? 0) / 100), subs = repeating(b)
  const last = b.full.at(-1)!, others = b.full.slice(0, -1), rises = others.length < 2 ? [] : (() => { const now = sheetOf(b, [last]), was = sheetOf(b, others); return now.spend.flatMap(l => { const w = was.spend.find(v => v.category === l.category)?.amount ?? 0; return l.category !== UNSORTED && w > 0 && l.amount > w * 1.25 && l.amount - w > 1000 ? [{ c: l.category, now: l.amount, w }] : [] }).sort((x, y) => (y.now - y.w) - (x.now - x.w)).slice(0, 3) })()
  const fees = avg.spend.find(l => l.category === 'Bank charges')?.amount ?? 0
  const needs = sum(avg.spend.filter(l => NEEDS.includes(l.category)), l => l.amount)
  const grown = saving * 12 * (((1.08 ** 10) - 1) / 0.08)
  const kpi = (l: string, v: string, t: string, first = false, tone = '') => <div className={`kpi${first ? ' first' : ''}`}><div><div>{l}</div><div className={`big ${tone}`}>{v}</div><div>{t}</div></div></div>
  const guide = (l: string, v: number, g: string) => <div><span>{l}<span className="small"> · guide {g}</span></span><span className="track3"><i style={{ width: `${Math.max(0, Math.min(100, v))}%` }} /></span><b className="r">{v}%</b></div>

  return <div className="stack">
    <div className="split"><div className="ranges" role="group" aria-label="Period"><button aria-pressed={!chosen} onClick={() => setView('avg')}>Monthly average</button>{[...b.months].reverse().slice(0, 12).map(m => <button key={m} aria-pressed={view === m} onClick={() => setView(m)}>{monthName(m, m.slice(0, 4) !== localToday().slice(0, 4))}</button>)}</div><a className="btn" href="#/expenses" onClick={e => { e.preventDefault(); document.getElementById('add')?.scrollIntoView({ behavior: 'smooth' }) }}>+ Add statements or salary</a></div>
    {note && <p className={note.t} role="status">{note.msg}</p>}
    <div className="kpis">{kpi('Money in', money(s.earned), s.earn[0] ? `Mostly ${s.earn[0].category.toLowerCase()}` : 'No income found yet', true)}{kpi('Spent', money(s.spent), s.earned > 0 ? `${pc(s.spent, s.earned)}% of income` : 'No income to compare')}{kpi('Invested', money(s.invested), s.invested < 0 ? 'More taken out than put in' : s.earned > 0 ? `${pc(s.invested, s.earned)}% of income` : 'SIPs and other investments')}{kpi(s.left >= 0 ? 'Left over' : 'Taken from savings', money(Math.abs(s.left)), s.left >= 0 ? 'Not invested yet' : 'You used more than came in', false, s.left < 0 ? 'down' : '')}</div>

    <section className="card"><h2>Where your money comes from and goes</h2><p className="sub">{per[0].toUpperCase() + per.slice(1)}. Money for your SIPs is what is left of your income after spending.</p>
      <FlowPicture s={s} pick={pick} />
      {avg.once > 0 && !chosen && <p className="small">Large one-time costs are left out of the average.</p>}
      {b.skippedBills.length > 0 && <p className="small">{b.skippedBills.length} credit card {b.skippedBills.length === 1 ? 'bill is' : 'bills are'} not counted, because the purchases on the card are counted one by one. If you have more than one card, upload a statement for each.</p>}
      {b.paired.length > 0 && <p className="small">{b.paired.length / 2} {b.paired.length === 2 ? 'transfer' : 'transfers'} between your own accounts not counted.</p>}</section>

    {unsorted.length > 0 && <section className="card"><h2>Help sort these</h2><p className="sub">Banks don't always say what a payment was for. Choose once, and the same name is sorted by itself from then on.</p>
      <div className="scroll"><table className="sortlist"><tbody>{unsorted.slice(0, 8).map(g => <tr key={g[0].id}><td><div className="name">{g[0].payee || g[0].detail}</div><div className="small">{g.length === 1 ? fullDay(g[0].on_date) : `${g.length} payments`} · {g[0].direction === 'in' ? 'money in' : 'money out'}</div></td><td className="r">{rupees(Math.round(sum(g, f => f.amount)))}</td><td><fieldset disabled={busy}><TypePicker value={g[0].category} label={g[0].payee || g[0].detail} types={types} onPick={c => move(g[0], c)} /></fieldset></td></tr>)}</tbody></table></div>
      {unsorted.length > 8 && <p className="small">{unsorted.length - 8} smaller ones follow as you sort these.</p>}</section>}

    <Slips p={p} b={b} act={act} busy={busy} />

    <section className="card" ref={list}><h2>What you spend on</h2><p className="sub">{per[0].toUpperCase() + per.slice(1)}. Open a type to see each payment or move it.</p>
      {!s.spend.length && <p className="empty">No spending found.</p>}
      {s.spend.map(l => { const w = avg.spend.find(v => v.category === l.category)?.amount ?? 0, most = Math.max(...s.spend.map(v => v.amount), 1); return <details className="spend" key={l.category} open={open === l.category} onToggle={e => { const on = e.currentTarget.open; setOpen(o => (on ? l.category : o === l.category ? '' : o)) }}>
        <summary><span>{l.category}</span><span className="track3"><i style={{ width: `${Math.max(0, l.amount / most * 100)}%`, background: 'var(--other)' }} /></span><b className="r">{money(l.amount)}</b><span className="small r">{chosen && w > 0 && Math.abs(l.amount - w) > 500 ? `${rupees(Math.round(Math.abs(l.amount - w)))} ${l.amount > w ? 'above' : 'below'} usual` : `${pc(l.amount, s.spent)}%`}</span></summary>
        {open === l.category && <div className="scroll"><table className="sortlist"><tbody>{[...l.rows].sort((x, y) => y.on_date.localeCompare(x.on_date)).slice(0, 60).map(f => <tr key={f.id}><td><div className="name">{f.payee || f.detail}</div><div className="small" title={wording(f)}>{f.monthly ? 'Every month' : fullDay(f.on_date)} · {f.account}{f.direction === 'in' && ' · refund'}</div></td><td className="r">{f.direction === 'in' ? '−' : ''}{rupees(f.amount)}</td><td><fieldset disabled={busy}><TypePicker value={f.category} label={f.payee || f.detail} types={types} onPick={c => move(f, c)} /></fieldset></td><td className="r">{f.kind === 'typed' && <button className="btn" disabled={busy} aria-label={`Delete ${f.payee || f.detail}`} onClick={() => void act(() => deleteFlows([f], false), 'Deleted.')}>✕</button>}</td></tr>)}</tbody></table>{l.rows.length > 60 && <p className="small">Showing the latest 60. Choose a month above to see the rest.</p>}</div>}</details> })}
      {s.monthlyRows.some(f => ['earn', 'invest', 'once'].includes(sortOf(f.category))) && <details className="spend" open={open === '+in'} onToggle={e => { const on = e.currentTarget.open; setOpen(o => (on ? '+in' : o === '+in' ? '' : o)) }}><summary className="plain"><span>Income, investments and one-time costs</span></summary>
        {open === '+in' && <div className="scroll"><table className="sortlist"><tbody>{s.monthlyRows.filter(f => ['earn', 'invest', 'once'].includes(sortOf(f.category))).sort((x, y) => y.on_date.localeCompare(x.on_date)).slice(0, 100).map(f => <tr key={f.id}><td><div className="name">{f.payee || f.detail}</div><div className="small" title={wording(f)}>{f.monthly ? 'Every month' : fullDay(f.on_date)} · {f.account}</div></td><td className="r">{f.direction === 'in' ? '+' : '−'}{rupees(f.amount)}</td><td><fieldset disabled={busy}><TypePicker value={f.category} label={f.payee || f.detail} types={types} onPick={c => move(f, c)} /></fieldset></td><td className="r">{f.kind === 'typed' && <button className="btn" disabled={busy} aria-label={`Delete ${f.payee || f.detail}`} onClick={() => void act(() => deleteFlows([f], false), 'Deleted.')}>✕</button>}</td></tr>)}</tbody></table></div>}</details>}
    </section>

    <div className="cols">
      <section className="card half"><h2>What you can save</h2><p className="sub">Try small cuts. The plan below updates as you choose.</p>
        {wants.length ? <div className="cuts">{wants.slice(0, 6).map(l => <div key={l.category}><span>{l.category}<span className="small"> · {rupees(Math.round(l.amount))} a month</span></span><select className="typebox" aria-label={`Cut ${l.category}`} value={cut[l.category] ?? 0} onChange={e => setCut(cuts = { ...cut, [l.category]: +e.target.value })}>{[0, 10, 20, 30, 50].map(v => <option key={v} value={v}>{v ? `Cut ${v}%, save ${rupees(Math.round(l.amount * v / 100))}` : 'No cut'}</option>)}</select></div>)}</div> : <p className="empty">Nothing stands out yet. Sort your payments, and flexible costs such as shopping and eating out appear here.</p>}
        {saving > 0 && <div className="flow"><div><span className="small">Extra each month</span><div className="big hot">{rupees(Math.round(saving))}</div></div><div><span className="small">Invested for 10 years at 8%</span><div className="big">{short(grown)}</div></div></div>}
        {rises.length + (fees >= 50 ? 1 : 0) + subs.length > 0 && <div className="lines" style={{ marginTop: 16 }}>
          {rises.map(v => <div key={v.c}><span>{v.c} went up in {monthName(last, false)}<span className="small">{rupees(Math.round(v.now))}, usually {rupees(Math.round(v.w))}</span></span><b>+{rupees(Math.round(v.now - v.w))}</b></div>)}
          {fees >= 50 && <div><span>Bank charges and card interest<span className="small">Often avoidable. Pay cards in full, and ask your bank</span></span><b>{rupees(Math.round(fees))} a month</b></div>}
          {subs.slice(0, 5).map(v => <div key={v.payee + v.amount}><span>{v.payee} repeats every month<span className="small">{v.category}. {rupees(Math.round(v.amount * 12))} a year</span></span><b>{rupees(Math.round(v.amount))}</b></div>)}</div>}</section>
      <section className="card side"><h2>Is it balanced?</h2><p className="sub">Share of your income, against a common 50, 30, 20 guide</p>
        {avg.earned > 0 ? <div className="gains two">{guide('Needs', pc(needs, avg.earned), 'up to 50%')}{guide('Everything else', pc(avg.spent - needs, avg.earned), 'up to 30%')}{guide('Saved or invested', Math.round((avg.earned - avg.spent) / avg.earned * 100), 'at least 20%')}</div> : <p className="empty">Add your income to see this.</p>}
        <p className="small" style={{ marginTop: 14 }}>Needs are rent, EMIs, groceries, petrol, bills, health, insurance, education and taxes. If you earn more, aim to save well above 20%.</p></section>
    </div>

    <div><a className="btn primary" href="#/invest">See where to invest what is left</a></div>

    {b.months.length > 1 && <section className="card"><h2>Month by month</h2><div className="scroll years" tabIndex={0} role="region" aria-label="Month by month"><table className="ledger"><thead><tr><th>Month</th><th>Money in</th><th>Spent</th><th>Invested</th><th>Left over</th><th>Saved</th></tr></thead><tbody>{[...b.months].reverse().map(m => { const v = sheetOf(b, [m]); return <tr key={m}><th>{monthName(m)}{!b.full.includes(m) && b.months.indexOf(m) >= b.months.indexOf(b.full[0]) && <div className="small">Part of the month</div>}</th><td>{money(v.earned)}</td><td>{money(v.spent)}</td><td>{money(v.invested)}</td><td className={v.left < 0 ? 'down' : ''}>{money(v.left)}</td><td>{v.earned > 0 ? `${Math.round((v.earned - v.spent) / v.earned * 100)}%` : '—'}</td></tr> })}</tbody></table></div></section>}
    {add}
  </div>
}

export function InvestPage({ p, reload }: { p: Portfolio; reload: () => Promise<void> }) {
  const b: Books = booksOf(p.flows), avg = sheetOf(b, b.full), saving = savingOf(avg), { route: r, items } = essentialsOf(p, avg, saving)
  const profile = profileOf(p.profile.risk)
  const [tab, setTab] = useState<'protect' | 'plan'>(allInPlace(items) ? 'plan' : 'protect')
  return <div className="stack">
    <div className="ranges" role="group" aria-label="View">{([['protect', '1. Protect first'], ['plan', '2. Investment plan']] as const).map(([v, l]) => <button key={v} aria-pressed={tab === v} onClick={() => setTab(v)}>{l}</button>)}</div>
    {tab === 'protect' ? <ProtectFirst p={p} avg={avg} extra={saving} reload={reload} /> : <>
      <p className="sub">{profile ? `Follows your ${profile.name} profile: up to ${profile.equity}% in equity.` : 'No risk profile saved yet.'} <a className="more" href="#/risk">{profile ? 'Change' : 'Set it'}</a></p>
    <section className="card"><h2>Where to invest what is left</h2>
      {avg.earned <= 0 ? <p className="empty">Add your income first. Then this shows how much you can invest each month and where.</p> : r.free <= 0 ? <p className="empty">You spend {rupees(Math.round(avg.spent - avg.earned))} a month more than comes in, so any SIP is being paid from your savings. Start with the cuts above, then come back to this plan.</p> : <>
        <p className="sub">You can invest about {rupees(r.free)} a month{saving > 0 ? ', with your cuts' : ''}. You invest {rupees(Math.max(0, Math.round(avg.invested)))} now{avg.invested > r.free * 1.02 ? ', which is more than your income leaves, so part of it comes from savings.' : r.free - avg.invested > 500 ? `, so ${rupees(Math.round(r.free - Math.max(0, avg.invested)))} more could be put to work.` : '. That is about right.'}</p>
        <ol className="route">{r.stops.map(v => <li key={v.key} className={v.done ? 'done' : v.amount ? '' : 'none'}><div className="split"><b>{v.title}</b><b>{v.done ? 'Done' : v.amount ? `${rupees(v.amount)} a month` : '₹0'}</b></div><span className="part"><i style={{ width: `${v.done ? 0 : v.amount / r.free * 100}%` }} /></span><p className="small">{v.why} {v.amount > 0 && v.key.startsWith('g') || v.key === 'long' ? <>Put {rupees(v.equity)} in equity mutual funds and {rupees(v.amount - v.equity)} in PPF, FDs or debt funds. </> : null}{v.href && <a className="more" href={v.href}>Open goals</a>}</p></li>)}</ol>
        <div className="flow"><div><span className="small">Equity mutual funds</span><div className="big hot">{rupees(r.equity)}</div></div><div><span className="small">Safer places and loans</span><div className="big">{rupees(r.safe)}</div></div><div><span className="small">Total each month</span><div className="big">{rupees(r.equity + r.safe)}</div></div></div></>}
      {r.spare > 100000 && avg.spent > 0 && <div className="note" style={{ marginTop: 10 }}><b className="k">Idle money</b><span>You have about {short(r.spare)} in the bank and FDs beyond a full year of spending. It could work harder if you link it to a goal.</span></div>}
      {!r.health && <div className="note warn" style={{ marginTop: 10 }}><b className="k">Check first</b><span>No health cover is saved here. One hospital stay can undo years of investing. <a className="more" href="#/insurance">Open insurance</a></span></div>}
      <p className="small" style={{ marginTop: 14 }}>A planning tool, not professional advice. It suggests a type of investment, not which fund or share to buy.</p></section>
    </>}
  </div>
}
