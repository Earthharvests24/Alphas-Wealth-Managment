import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Buttons, Field, Message, Money, read, useEditor, type Props } from './accounts'
import { fullDay, localToday, month, pct, rupees, short, sum, type Holding } from './data'
import { DeleteButton } from './manage'
import { asPdf } from './ocr'
import { convertArea, extractPaper, guessKind, PAPERS, readPaper, type FieldKey, type Reading } from './paperPdf'
import { NeedsPassword } from './policyPdf'
import { deleteProperties, paperLink, propertiesOf, propertyName, propertyOf, PROPERTY_TYPES, removePapers, savePaper, saveProperty, UNITS, worthOf, type Paper, type Property } from './propertyData'
import { num } from './statements'

const plus = (n: number) => (n > 0 ? '+' : '') + short(n)
const tone = (n: number) => (n < 0 ? 'down' : 'up')
const area = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const rate = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const per = (unit: string) => (unit === 'acre' ? 'an acre' : `a ${unit}`)
const MAX_FILE = 50 * 1024 * 1024
const ACCEPT = '.pdf,application/pdf,image/*'
const AUTO = 'Work it out for me'

const Hero = ({ label, items }: { label: string; items: [string, string, string][] }) => <section className="hero" aria-label={label}>
  {items.map(([k, v, s]) => <div key={k}><div>{k}</div><div className="big">{v}</div><div>{s}</div></div>)}</section>
const Lines = ({ rows }: { rows: [string, string, string?, boolean?][] }) => <div className="lines">
  {rows.map(([k, v, note, total]) => <div key={k} className={total ? 'total' : ''}><span>{k}{note && <span className="small">{note}</span>}</span><span>{v}</span></div>)}</div>

// ---------- Reading a paper ----------

type Opened = { file: File; kind: string; state: 'reading' | 'locked' | 'ready' | 'error'; msg?: string; text: string; scanned: boolean; got: Reading | null }
function usePaper() {
  const [paper, setPaper] = useState<Opened | null>(null)
  const run = useRef(0) // a later upload, or closing the page, stops the one before
  useEffect(() => () => { run.current++ }, [])
  /** With kind AUTO, the type of paper is worked out from its text. */
  async function open(files: File[], kind: string, password?: string): Promise<Opened | null> {
    const mine = ++run.current, live = () => run.current === mine
    let base: Opened = { file: files[0], kind, state: 'reading', text: '', scanned: false, got: null }
    const show = (o: Partial<Opened>) => { base = { ...base, ...o }; if (live()) setPaper(base); return live() ? base : null }
    show({ msg: 'Reading…' })
    try {
      const file = await asPdf(files)
      show({ file })
      if (file.size > MAX_FILE) { show({ state: 'error', msg: 'This file is over 50 MB. Save a smaller copy and try again.' }); return null }
      const auto = kind === AUTO
      const { text, scanned } = await readPaper(file, auto ? null : kind, localToday(), password, { stopped: () => !live(), onPage: (n, of) => show({ msg: `Reading the scan, page ${n}${of > 1 ? ` of up to ${of}` : ''}. This takes a few seconds a page.` }) })
      const is = auto ? guessKind(text) ?? 'Other paper' : kind
      return show({ state: 'ready', msg: undefined, kind: is, text, scanned, got: text.length < 40 ? null : extractPaper(text, is, localToday()) })
    } catch (e) {
      show({ state: e instanceof NeedsPassword ? 'locked' : 'error', msg: (e as Error).message })
      return null
    }
  }
  /** Reads the same text again as another type of paper. */
  const setKind = (kind: string) => setPaper(o => o && { ...o, kind, got: o.state === 'ready' && o.text.length >= 40 ? extractPaper(o.text, kind, localToday()) : null })
  return { paper, open, setKind, clear: () => { run.current++; setPaper(null) } }
}
const CLEARER = 'Try a straight, well-lit photo of the page that shows the amounts. The paper can still be kept, and any figure can be typed.'
const UNREADABLE = `The text could not be made out. ${CLEARER}`
const Unlock = ({ msg, onOpen }: { msg?: string; onOpen: (password: string) => void }) => <form className="unlock" onSubmit={e => { e.preventDefault(); onOpen(String(new FormData(e.currentTarget).get('pdfpass'))) }}>
  <p>{msg} It is only used to read the file and is not saved.</p><input name="pdfpass" type="password" required autoComplete="off" aria-label="PDF password" /><button className="btn">Open</button></form>

/** Saves the figures even if the file cannot be stored, and says so. */
async function storePaper(id: number, x: Property, kind: string, readText: string, file: File) {
  const added = localToday()
  const replaced = kind === 'Other paper' ? [] : x.papers.filter(q => q.kind === kind)
  const rest = x.papers.filter(q => !replaced.includes(q))
  let stored: string
  try { stored = await savePaper(id, kind, file) } catch (e) {
    await saveProperty(id, x)
    return { t: 'error' as const, msg: `The figures are saved, but the paper is not: ${(e as Error).message}` }
  }
  await saveProperty(id, { ...x, papers: [...rest, { kind, read: readText, added, file: stored }] })
  await removePapers(replaced).catch(() => {}) // an unused old copy does no harm
}

// ---------- Add and edit ----------

function PropertyForm({ reload, id, x, onDone }: { reload: () => Promise<void>; id: number | null; x: Property | null; onDone?: () => void }) {
  const ed = useEditor<Holding>(reload)
  const deed = usePaper()
  const blank = { type: x?.type ?? PROPERTY_TYPES[0], place: x?.place ?? '', area: x ? String(x.area) : '', unit: x?.unit ?? 'sq ft', r0: x ? String(Math.round(x.rates[0][1] * 100) / 100) : '', r1: '', on: x?.rates[0][0] ?? '', share: String(x?.share ?? 100), stamp: x?.stamp ? String(x.stamp) : '', reg: x?.reg ? String(x.reg) : '', other: x?.other ? String(x.other) : '', rent: x?.rent ? String(x.rent) : '', buy: 'own', taken: '', loan: '' }
  const [f, setF] = useState(blank)
  const [more, setMore] = useState(!!x)
  const [deedPrice, setDeedPrice] = useState<number | null>(null)
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => { const v = e.target.value; setF(o => ({ ...o, [k]: v })) }
  const n = (s: string) => num(s) ?? 0

  const now = useRef(f)
  now.current = f // reading takes a while, and the form can be typed in meanwhile
  const filled = useRef<Partial<typeof blank>>({})
  const undo = (o: typeof blank) => ({ ...o, ...Object.fromEntries(Object.entries(filled.current).flatMap(([k, v]) => (o[k as keyof typeof o] === v ? [[k, blank[k as keyof typeof blank]]] : []))) })
  async function readDeed(files: File[], password?: string) {
    const got = (await deed.open(files, 'Sale deed', password))?.got
    if (!got) { if (Object.keys(filled.current).length) { setF(undo(now.current)); filled.current = {}; setDeedPrice(null) } return }
    const { price, on, area: a, stamp, reg } = got.fields
    const size = a ? n(a.value) : n(now.current.area)
    setDeedPrice(price ? n(price.value) : null)
    if (stamp || reg) setMore(true)
    // Whatever an earlier deed filled in goes first, so two papers are never mixed.
    const o = undo(now.current)
    const next = { ...o, type: got.type ?? o.type, place: o.place || (got.place ?? ''), stamp: stamp?.value ?? o.stamp, reg: reg?.value ?? o.reg, area: a ? String(size) : o.area, unit: a && got.unit ? got.unit : o.unit, on: on?.value ?? o.on, r0: price && size > 0 ? String(Math.round((n(price.value) / size) * 100) / 100) : o.r0 }
    filled.current = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== o[k as keyof typeof o]))
    setF(next)
  }

  /** Null until the area and rates are filled in. */
  function build(): Property | null {
    const size = n(f.area), r0 = n(f.r0), share = f.share.trim() ? n(f.share) : 100
    if (size <= 0 || r0 <= 0 || (!x && n(f.r1) <= 0) || share <= 0 || share > 100) return null
    // The rate is shown rounded, so go back to the exact price in the deed while it still agrees.
    const exact = deedPrice && Math.abs(deedPrice / size - r0) < 0.01 ? deedPrice / size : x && Math.abs(x.rates[0][1] - r0) < 0.01 && x.area === size ? x.rates[0][1] : r0
    const from = { ...x?.from }
    if (deedPrice && exact !== r0) from.price = 'Sale deed'; else if (deedPrice && deedPrice === r0 * size) from.price = 'Sale deed'
    else if (x && (exact !== x.rates[0][1] || size !== x.area)) delete from.price
    const deedGot = deed.paper?.got?.fields
    if (deedGot?.stamp && f.stamp === deedGot.stamp.value) from.stamp = 'Sale deed'
    if (deedGot?.reg && f.reg === deedGot.reg.value) from.reg = 'Sale deed'
    if (x && n(f.stamp) !== x.stamp) delete from.stamp
    if (x && n(f.reg) !== x.reg) delete from.reg
    const base = x ?? { hasLoan: f.buy === 'loan', lender: '', taken: n(f.taken), irate: 0, loan: n(f.loan), papers: [] as Paper[], rates: [] as [string, number][] }
    return { ...base, type: f.type, place: f.place.trim(), area: size, unit: f.unit, share, stamp: n(f.stamp), reg: n(f.reg), other: n(f.other), rent: n(f.rent), from,
      rates: [[f.on || localToday(), exact], ...(x ? x.rates.slice(1) : [[localToday(), n(f.r1)] as [string, number]])] }
  }
  const draft = build(), c = draft && worthOf(draft)

  function submit(ev: FormEvent) {
    ev.preventDefault()
    const file = deed.paper && deed.paper.state !== 'error' && deed.paper.state !== 'reading' ? deed.paper.file : null
    void ed.run(async () => {
      if (deed.paper?.state === 'reading') throw new Error('The deed is still being read. Wait a moment, or tap “Stop reading”.')
      for (const [k, label] of [['area', 'Area'], ['r0', 'The rate you bought at'], ['r1', 'The rate now'], ['share', 'Your share'], ['stamp', 'Stamp duty'], ['reg', 'Registration fee'], ['other', 'Other costs'], ['rent', 'Rent'], ['taken', 'Loan taken'], ['loan', 'Loan left']] as const) {
        const v = f[k].trim()
        if (v && (num(v) == null || num(v)! < 0)) throw new Error(`${label} must be a number, such as 1150.`)
      }
      if (!draft) throw new Error(n(f.share) > 100 ? 'Your share cannot be more than 100%.' : 'Enter the area and the rates as numbers above zero.')
      if (f.on > localToday()) throw new Error('The purchase date cannot be in the future.')
      if (x && x.rates[1] && f.on > x.rates[1][0]) throw new Error(`The purchase date must be before the first rate update, ${fullDay(x.rates[1][0])}.`)
      const saved = await saveProperty(id, draft)
      setF(blank); filled.current = {}; setMore(false); setDeedPrice(null); deed.clear()
      if (file) return storePaper(saved, draft, 'Sale deed', deedPrice ? `Purchase price ${rupees(deedPrice)}` : 'Kept with the property', file)
      onDone?.()
    }, x ? 'Saved.' : `Added ${draft ? propertyName(draft) : 'the property'}. Tap it to add its papers and loan.`)
  }

  const paper = deed.paper
  return <>
    {!x && <div className="pdf"><label className="drop"><input type="file" multiple accept={ACCEPT} aria-label="Sale deed" disabled={ed.busy || paper?.state === 'reading'} onChange={e => { const files = [...e.target.files ?? []]; e.target.value = ''; if (files.length) void readDeed(files) }} />
      <b style={{ color: 'var(--ink)' }}>Upload the sale deed</b><br />PDF, scan or photos. It fills in the form below</label>
      {paper && <div className={`note ${paper.state === 'ready' && paper.got && Object.keys(paper.got.fields).length ? 'good' : 'warn'}`} role="status"><div><b>{paper.file.name}</b>
        {paper.state === 'reading' && <p>{paper.msg}</p>}
        {paper.state === 'error' && <p>{paper.msg}</p>}
        {paper.state === 'locked' && <Unlock msg={paper.msg} onOpen={pw => void readDeed([paper.file], pw)} />}
        {paper.state === 'ready' && !paper.got && <p>{UNREADABLE}</p>}
        {paper.state === 'ready' && paper.got && (Object.keys(paper.got.fields).length ? <><p>{paper.scanned ? 'Read from a scan, so check each figure against the deed.' : 'Check these against the deed.'}</p>
          <ul>{(['price', 'on', 'area', 'stamp', 'reg'] as const).flatMap(k => { const g = paper.got!.fields[k]; return g ? [<li key={k}><b>{k === 'price' ? 'Price' : k === 'on' ? 'Date' : k === 'area' ? 'Area' : k === 'stamp' ? 'Stamp duty' : 'Registration fee'}</b> from “{g.from}”</li>] : [] })}</ul></>
          : <p>No figures were found in the text. {CLEARER}</p>)}
        <button type="button" className="textlink" onClick={() => { deed.clear(); setDeedPrice(null); setF(undo(f)); filled.current = {} }}>{paper.state === 'reading' ? 'Stop reading' : 'Remove this paper'}</button></div></div>}</div>}
    <form className="form" onSubmit={submit}>
      <div className="pair">
        <div className="full"><Field label="Property type"><select value={f.type} name="type" onChange={set('type')}>{PROPERTY_TYPES.map(t => <option key={t}>{t}</option>)}</select></Field></div>
        <div className="full"><Field label="Locality"><input name="place" required placeholder="Area and city" value={f.place} onChange={set('place')} /></Field></div>
        <Field label="Area"><input name="area" inputMode="decimal" required placeholder="1150" value={f.area} onChange={set('area')} /></Field>
        <Field label="Measured in"><select name="unit" value={f.unit} disabled={!!x} onChange={set('unit')}>{Object.keys(UNITS).map(u => <option key={u}>{u}</option>)}</select></Field>
        <Field label={`Bought at, ₹ ${per(f.unit)}`}><input name="r0" inputMode="decimal" required placeholder="6200" value={f.r0} onChange={set('r0')} /></Field>
        {!x && <Field label={`Rate now, ₹ ${per(f.unit)}`}><input name="r1" inputMode="decimal" required placeholder="9800" value={f.r1} onChange={set('r1')} /></Field>}
        <div className="full"><Field label="Bought on"><input name="on" type="date" required max={localToday()} value={f.on} onChange={set('on')} /></Field></div>
        {!x && <div className="full"><Field label="How did you buy it?"><select name="buy" value={f.buy} onChange={set('buy')}><option value="own">Bought outright, no loan</option><option value="loan">With a loan</option></select></Field></div>}
        {!x && f.buy === 'loan' && <><Field label="Loan taken, ₹"><input name="taken" inputMode="decimal" required value={f.taken} onChange={set('taken')} /></Field>
          <Field label="Loan left today, ₹"><input name="loan" inputMode="decimal" required value={f.loan} onChange={set('loan')} /></Field></>}
        {!x && <button type="button" className="textlink full" style={{ textAlign: 'left', minHeight: 36 }} aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Hide share, costs and rent' : 'Add share, costs and rent (optional)'}</button>}
        {more && <>
          <Field label="Your share, %"><input name="share" inputMode="decimal" value={f.share} onChange={set('share')} /></Field>
          <Field label="Rent a month, ₹"><input name="rent" inputMode="decimal" placeholder="0" value={f.rent} onChange={set('rent')} /></Field>
          <Field label="Stamp duty, ₹"><input name="stamp" inputMode="decimal" placeholder="0" value={f.stamp} onChange={set('stamp')} /></Field>
          <Field label="Registration fee, ₹"><input name="reg" inputMode="decimal" placeholder="0" value={f.reg} onChange={set('reg')} /></Field>
          <div className="full"><Field label="Other costs, ₹" hint="Brokerage, legal fees, interiors"><input name="other" inputMode="decimal" placeholder="0" value={f.other} onChange={set('other')} /></Field></div></>}
      </div>
      <div className="note good" role="status"><div>{c ? <><b>Worth {short(c.worth)} now</b><p>{plus(c.gain)} ({pct(c.ret)}) against the {short(c.paid)} you paid</p></> : <><b>Worth now shows here</b><p>Enter the area and both rates.</p></>}</div></div>
      <Message s={ed.status} />
      <Buttons busy={ed.busy} editing={!!x} add="Add property" cancel={() => onDone?.()} />
    </form>
  </>
}

// ---------- List ----------

export function PropertyPage({ p, reload }: Props) {
  const all = propertiesOf(p).sort((a, b) => b.c.worth - a.c.worth)
  const t = (pick: (o: (typeof all)[number]) => number) => sum(all, pick)
  const paid = t(o => o.c.paid), worth = t(o => o.c.worth), loans = t(o => o.c.loan)
  return <div className="stack">
    <Hero label="Summary" items={[
      ['You paid', short(paid), `${all.length} ${all.length === 1 ? 'property' : 'properties'}, with costs`], ['Worth now', short(worth), 'Your share, at the latest rate'],
      ['Upside', plus(worth - paid), paid ? `${pct((worth / paid - 1) * 100)} overall` : 'Add a property to see it'], ['Loans left', short(loans), 'Taken off your net worth'], ['Rent', rupees(t(o => o.x.rent)), 'a month']]} />
    <div className="cols"><div className="wide"><section className="card">
      <h2>Your properties</h2>
      {!all.length ? <p className="empty">Nothing added yet. Use the form to add your first property.</p> : <>
        <div className="scroll"><table className="ledger">
          <thead><tr>{['Property', 'Area', 'Bought at', 'Rate now', 'You paid', 'Worth now', 'Upside'].map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>{all.map(({ h, x, c }) => <tr key={h.id}>
            <th scope="row"><a href={`#/property/${h.id}`}>{x.type}</a><span className="small" style={{ whiteSpace: 'normal' }}>{[x.place, x.hasLoan ? 'loan' : 'no loan', x.share < 100 && `${x.share}% yours`, x.papers.length > 0 && `${x.papers.length} ${x.papers.length === 1 ? 'paper' : 'papers'}`].filter(Boolean).join(' · ')}</span></th>
            <td>{area(x.area)}<div className="small">{x.unit}</div></td><td>{rate(c.r0)}</td>
            <td><span className="name">{rate(c.r1)}</span><div className={`small ${c.old ? 'down' : ''}`}>{c.old ? 'Check the rate' : month(c.on)}</div></td>
            <td>{short(c.paid)}</td><td className="name">{short(c.worth)}</td><td className={tone(c.gain)}><span className="name">{plus(c.gain)}</span><div className="small" style={{ color: 'inherit' }}>{c.perYear == null ? pct(c.ret) : `${pct(c.perYear)} a year`}</div></td>
          </tr>)}</tbody>
          <tfoot><tr><th scope="row">Total</th><td /><td /><td /><td>{short(paid)}</td><td>{short(worth)}</td><td>{plus(worth - paid)}</td></tr></tfoot>
        </table></div>
        <p className="small" style={{ marginTop: 12 }}>Tap a property to update its rate, and to add its loan and papers. “You paid” includes stamp duty, registration and other costs.</p></>}
    </section></div>
    <aside><section className="card"><h2>Add a property</h2><PropertyForm reload={reload} id={null} x={null} /></section></aside></div>
  </div>
}

// ---------- One property ----------

export const propertyLine = (x: Property) => {
  const c = worthOf(x)
  return [x.place, `${area(x.area)} ${x.unit}`, `bought ${month(x.rates[0][0])}`, !x.hasLoan ? 'bought outright' : x.taken && x.taken <= c.price ? `${Math.round((x.taken / c.price) * 100)}% on loan` : 'with a loan', x.share < 100 && `${x.share}% yours`].filter(Boolean).join(' · ')
}

function Chart({ x }: { x: Property }) {
  const v = x.rates.map(r => r[1]), lo = Math.min(...v), hi = Math.max(...v), pad = (hi - lo) * 0.25 || 1
  const t0 = Date.parse(x.rates[0][0]), span = Date.parse(x.rates.at(-1)![0]) - t0
  const pts = x.rates.map(([on, r]) => ({ on, r, left: span ? ((Date.parse(on) - t0) / span) * 100 : 50, top: ((hi + pad - r) / (hi - lo + 2 * pad)) * 100 }))
  const { r0, r1 } = worthOf(x), change = (r1 / r0 - 1) * 100
  const says = Math.abs(change) < 0.05 ? `The rate is the same as when you bought, ${rate(r1)} ${per(x.unit)}.` : `The rate is ${change < 0 ? 'down' : 'up'} ${pct(Math.abs(change), 0, false)} since you bought, from ${rate(r0)} to ${rate(r1)} ${per(x.unit)}.`
  // Labels are dropped where they would run into the next one; the first and last always stay.
  let last = Infinity
  const label = [...pts].reverse().map((q, i) => { const ok = i === 0 || (last - q.left > 14 && (q === pts[0] || q.left > 14)); if (ok) last = q.left; return ok }).reverse()
  return <><p className="sub" style={{ marginBottom: 0 }}>{says}</p><div className="prices rates" role="img" aria-label={says}>
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={pts.map((q, i) => `${i ? 'L' : 'M'}${q.left} ${q.top}`).join('')} fill="none" stroke="var(--accent)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" /></svg>
    {pts.map((q, i) => <span key={q.on + i}><i className={i ? '' : 'first'} style={{ left: `${q.left}%`, top: `${q.top}%` }} title={`${fullDay(q.on)}: ${rate(q.r)}`} />{label[i] && <><b style={{ left: `${q.left}%`, top: `${q.top}%` }}>{rate(q.r)}</b><em style={{ left: `${q.left}%` }}>{month(q.on)}</em></>}</span>)}
  </div></>
}

export function PropertyDetail({ p, h, reload }: Props & { h: Holding }) {
  const x = propertyOf(h)!, c = worthOf(x)
  const [tab, setTab] = useState<'value' | 'loan' | 'papers' | 'edit'>('value')
  const [rise, setRise] = useState(5)
  const ed = useEditor<Holding>(reload)
  const pill = (label: string, on: boolean, pick: () => void) => <button key={label} type="button" className={`btn ${on ? 'primary' : ''}`} style={{ minHeight: 44 }} aria-pressed={on} onClick={pick}>{label}</button>
  const future = c.worth * (1 + rise / 100) ** 5
  const remove = () => void ed.run(async () => { await deleteProperties([{ h, x, c }]); location.hash = '#/property' }, 'Deleted.')

  function update(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const { amount } = read(new FormData(ev.currentTarget))
    void ed.run(async () => {
      const r = amount('rate', 'The rate')
      if (!r) throw new Error('Enter the latest rate, above zero.')
      await saveProperty(h.id, { ...x, rates: [...x.rates.filter(([on], i) => !i || on !== localToday()), [localToday(), r]] })
    }, 'Rate updated.')
  }

  return <div className="stack">
    <div className="split" style={{ alignItems: 'center' }}><a className="more" href="#/property">← All property</a>
      <span className="tabs"><button className="btn" onClick={() => setTab('edit')}>Edit details</button><DeleteButton label="Delete" what={h.name} busy={ed.busy} onDelete={remove} /></span></div>
    <Hero label="Bought at compared with now" items={[
      ['Bought at', rate(c.r0), per(x.unit)], ['Rate now', rate(c.r1), c.old ? `Check it, last set ${month(c.on)}` : `Checked ${month(c.on)}`], ['Worth now', short(c.worth), `${short(c.paid)} paid`],
      ['Upside', plus(c.gain), pct(c.ret) + (c.perYear == null ? '' : `, or ${pct(c.perYear)} a year`)], ['Rent', x.rent ? rupees(x.rent) : '—', x.rent ? `${pct((x.rent * 1200) / c.worth, 1, false)} of its value a year` : 'Not rented']]} />
    <div className="tabs" role="group" aria-label="Property view">{pill('Value', tab === 'value', () => setTab('value'))}{pill('Loan', tab === 'loan', () => setTab('loan'))}{pill(`Papers (${x.papers.length})`, tab === 'papers', () => setTab('papers'))}</div>
    {tab === 'edit' && <section className="card" style={{ maxWidth: 560 }}><h2>Edit details</h2><PropertyForm reload={reload} id={h.id} x={x} onDone={() => setTab('value')} /></section>}
    {tab === 'loan' && <LoanTab id={h.id} x={x} reload={reload} />}
    {tab === 'papers' && <PapersTab p={p} id={h.id} x={x} reload={reload} />}
    {tab === 'value' && <>
      <div className="cols" style={{ alignItems: 'stretch' }}>
        <section className="card half"><h2>How the rate has moved</h2><Chart x={x} />
          <form className="tools" key={ed.version} style={{ alignItems: 'flex-end', margin: 0, borderTop: '1px solid var(--line)', paddingTop: 16 }} onSubmit={update}>
            <div style={{ flex: '0 1 220px' }}><Money label={`Rate today, ₹ ${per(x.unit)}`} name="rate" required /></div><button className="btn primary" disabled={ed.busy}>Update rate</button>
            <span className="small" style={{ flex: '1 1 180px' }}>Each update is kept, so you can see the trend. Checking twice a year is enough.</span></form><Message s={ed.status} /></section>
        <section className="card side"><h2>How it adds up</h2><Lines rows={[['Purchase price', rupees(c.price)], ['Stamp duty and other costs', rupees(c.costs)], ['You paid', rupees(c.paid), undefined, true], ['Worth now', rupees(c.worth)], ['Loan left', c.loan ? rupees(-c.loan) : '₹0'], ['Counts in net worth', rupees(Math.max(0, c.net)), c.net < 0 ? 'The loan is more than the property is worth' : undefined, true]]} /></section>
      </div>
      <section className="card"><div className="split" style={{ alignItems: 'center', gap: 20 }}>
        <div style={{ flex: '1 1 300px' }}><h2>What if rates keep rising?</h2><p className="sub">Pick a yearly rise to see the value in 5 years. This is only arithmetic, not a forecast.</p><div className="tabs">{[0, 3, 5, 8].map(g => pill(g ? `${g}% a year` : 'No rise', rise === g, () => setRise(g)))}</div></div>
        <div><div className="small">Worth in 5 years</div><div className="big">{short(future)}</div><div className="small">{plus(future - c.worth)} from today</div></div></div></section>
    </>}
  </div>
}

function LoanTab({ id, x, reload }: { id: number; x: Property; reload: () => Promise<void> }) {
  const ed = useEditor<Holding>(reload)
  const [has, setHas] = useState(x.hasLoan)
  const c = worthOf(x), taken = x.hasLoan ? x.taken : 0
  const share = c.price ? Math.min(100, Math.round((taken / c.price) * 100)) : 0
  const back = Math.max(0, taken - x.loan)
  const says = !x.hasLoan ? `You paid the full price of ${short(c.price)} yourself.` : taken > c.price ? `The loan is more than the ${short(c.price)} price. Check the amounts.` : taken ? `The loan covered ${share}% of the ${short(c.price)} price.` : 'Enter the loan taken to see its share of the price.'

  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const { str, amount } = read(new FormData(ev.currentTarget))
    void ed.run(async () => {
      if (!has) { await saveProperty(id, { ...x, hasLoan: false }); return }
      const irate = amount('irate', 'Interest rate') ?? 0
      if (irate > 30) throw new Error('Interest rate should be a percentage, such as 8.6.')
      const next = { taken: amount('taken', 'Loan taken')!, loan: amount('loan', 'Loan left')!, irate }
      const from = { ...x.from }
      if (next.taken !== x.taken || next.loan !== x.loan || next.irate !== x.irate) delete from.loan
      await saveProperty(id, { ...x, hasLoan: true, lender: str('lender'), ...next, from })
    }, 'Saved.')
  }
  return <div className="cols" style={{ alignItems: 'stretch' }}>
    <section className="card half"><h2>How did you buy it?</h2>
      <form className="form" onSubmit={submit}>
        <div className="tabs" role="group" aria-label="How did you buy it?">{([['With a loan', true], ['Bought outright', false]] as const).map(([l, v]) => <button type="button" key={l} className={`btn ${has === v ? 'primary' : ''}`} style={{ minHeight: 44 }} aria-pressed={has === v} onClick={() => setHas(v)}>{l}</button>)}</div>
        {has ? <div className="pair">
          <Field label="Lender (optional)"><input name="lender" placeholder="SBI home loan" defaultValue={x.lender} /></Field>
          <Money label="Loan taken, ₹" name="taken" required initial={x.taken || null} />
          <Field label="Interest rate, % a year (optional)"><input name="irate" inputMode="decimal" placeholder="8.6" defaultValue={x.irate || ''} /></Field>
          <Money label="Loan left today, ₹" name="loan" required initial={x.hasLoan ? x.loan : null} />
        </div> : <div className="note good"><div><b>Bought outright, no loan</b><p>All of today's value counts in your net worth.</p></div></div>}
        <Message s={ed.status} />
        <div><button className="btn primary" disabled={ed.busy}>{ed.busy ? 'Saving…' : 'Save'}</button></div>
        {has && <p className="small">{x.from.loan ? 'These figures came from your loan papers. ' : ''}Update “Loan left today” from your bank's loan statement. Uploading loan papers in the Papers tab can also fill these in.</p>}
      </form></section>
    <section className="card side"><h2>Loan and your own money</h2><p className="sub">{says}</p>
      <div className="sharebar" role="img" aria-label={says}><div style={{ width: `${share}%` }} /></div>
      <div className="split small" style={{ marginBottom: 8 }}><span className="key"><i style={{ background: 'var(--other)' }} />Loan {share}%</span><span className="key"><i style={{ background: 'var(--accent)' }} />Your own money {100 - share}%</span></div>
      <Lines rows={[['Purchase price', rupees(c.price)], ...(x.hasLoan ? [['Loan taken', rupees(taken), [x.lender, x.irate && `${x.irate}% a year`].filter(Boolean).join(', ') || undefined], ['Loan repaid so far', rupees(back) + (taken ? ` (${Math.round((back / taken) * 100)}%)` : '')], ['Loan left today', rupees(x.loan), undefined, true]] : [['Loan', 'None']]) as [string, string, string?, boolean?][], ['Worth now', rupees(c.worth)], [x.hasLoan ? 'Yours after the loan' : 'All yours', rupees(c.net), undefined, true]]} /></section>
  </div>
}

const LABELS: Record<FieldKey, string> = { price: 'Purchase price, ₹', on: 'Date of the deed', area: 'Area', stamp: 'Stamp duty paid, ₹', reg: 'Registration fee, ₹', taken: 'Loan taken, ₹', irate: 'Interest rate, % a year', loan: 'Loan left, ₹' }

function PapersTab({ id, x, reload }: Props & { id: number; x: Property }) {
  const ed = useEditor<Holding>(reload)
  const { paper, open, setKind: reread, clear } = usePaper()
  const [chosen, setChosen] = useState(AUTO)
  const [error, setError] = useState('')
  const kind = paper?.state === 'ready' ? paper.kind : chosen
  const c = worthOf(x), got = paper?.got, about = PAPERS[kind] ?? PAPERS['Other paper']
  const keys = [...about.keys, ...about.also.filter(k => got?.fields[k])]
  const initial = (k: FieldKey) => { const g = got?.fields[k]; return !g ? '' : k === 'area' && got?.unit ? area(convertArea(num(g.value) ?? 0, got.unit, x.unit)) : g.value }

  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const { str, amount } = read(new FormData(ev.currentTarget))
    void ed.run(async () => {
      const v = Object.fromEntries(keys.filter(k => k !== 'on').map(k => [k, amount(k, LABELS[k].replace(', ₹', ''))])) as Partial<Record<FieldKey, number | null>>
      const next: Property = { ...x, from: { ...x.from } }, used: string[] = []
      if (kind === 'Sale deed') {
        const on = str('on') || x.rates[0][0]
        if (on > localToday()) throw new Error('The date of the deed cannot be in the future.')
        if (x.rates[1] && on > x.rates[1][0]) throw new Error(`The date of the deed must be before the first rate update, ${fullDay(x.rates[1][0])}.`)
        if (v.area) next.area = v.area
        // An unchanged price keeps the total the same even when the area is corrected.
        const price = v.price || x.rates[0][1] * x.area
        next.rates = [[on, price / next.area], ...x.rates.slice(1)]
        if (v.price) { next.from.price = kind; used.push(`Purchase price ${rupees(v.price)}`) }
      }
      if (v.stamp) { next.stamp = v.stamp; next.from.stamp = kind; used.push(`Stamp duty ${rupees(v.stamp)}`) }
      if (v.reg) { next.reg = v.reg; next.from.reg = kind; used.push(`Registration fee ${rupees(v.reg)}`) }
      if (kind === 'Loan papers' && (v.taken || v.loan)) {
        if (v.irate && v.irate > 30) throw new Error('Interest rate should be a percentage, such as 8.6.')
        Object.assign(next, { hasLoan: true, taken: v.taken ?? x.taken, irate: v.irate ?? x.irate, loan: v.loan ?? (x.hasLoan ? x.loan : v.taken!) })
        next.from.loan = kind; used.push(v.loan != null ? `Loan left ${rupees(v.loan)}` : `Loan taken ${rupees(v.taken!)}`)
      }
      const said = await storePaper(id, next, kind, used.join(', ') || 'Kept, no figures used', paper!.file)
      clear()
      return said
    }, `Saved the ${kind.toLowerCase()}.`)
  }
  async function view(q: Paper) {
    setError('')
    const tab = window.open('', '_blank') // opened before waiting, so the browser does not block it
    try { const link = await paperLink(q.file!); if (tab) { tab.opener = null; tab.location.href = link } else location.href = link } catch (e) { tab?.close(); setError(`Could not open the paper: ${(e as Error).message}`) }
  }
  const drop = (q: Paper) => void ed.run(async () => { await removePapers([q]); await saveProperty(id, { ...x, papers: x.papers.filter(o => o !== q), from: Object.fromEntries(Object.entries(x.from).filter(([, k]) => k !== q.kind)) }) }, `Deleted the ${q.kind.toLowerCase()}. The figures stay.`)
  const missing = ['Sale deed', 'Stamp duty receipt', 'Registration receipt', 'Property tax receipt'].filter(k => !x.papers.some(q => q.kind === k))
  const src = (k: 'price' | 'stamp' | 'reg') => (k !== 'price' && !x[k] ? 'Not entered' : x.from[k] ? `From the ${x.from[k]!.toLowerCase()}` : 'Typed by you')

  return <><div className="cols" style={{ alignItems: 'stretch' }}>
    <section className="card half"><h2>Upload a paper</h2><p className="sub">Add a PDF, a scan or photos in English, Hindi or Marathi. The figures are filled in for you to check before anything is saved.</p>
      <Field label="Which paper is it?"><select name="paperkind" value={kind} disabled={ed.busy || paper?.state === 'reading'} onChange={e => { setChosen(e.target.value); if (paper?.state === 'ready' && e.target.value !== AUTO) reread(e.target.value); else clear() }}>{[AUTO, ...Object.keys(PAPERS)].map(k => <option key={k}>{k}</option>)}</select></Field>
      <div className="pdf"><label className="drop"><input type="file" multiple accept={ACCEPT} aria-label="Property paper" disabled={ed.busy || paper?.state === 'reading'} onChange={e => { const files = [...e.target.files ?? []]; e.target.value = ''; if (files.length) void open(files, chosen) }} /><b style={{ color: 'var(--ink)' }}>{chosen === AUTO ? 'Choose a paper' : `Choose the ${chosen.toLowerCase()}`}</b><br />PDF, scan or photos. Select several photos together if they are pages of one paper</label>
        {paper && <div className={`note ${paper.state === 'ready' ? 'good' : 'warn'}`} role="status"><div style={{ flex: 1, minWidth: 0 }}><b>{paper.file.name}</b>
          {paper.state === 'reading' && <p>{paper.msg}</p>}
          {paper.state === 'error' && <p>{paper.msg}</p>}
          {paper.state === 'locked' && <Unlock msg={paper.msg} onOpen={pw => void open([paper.file], chosen, pw)} />}
          {paper.state === 'ready' && <form className="form" key={kind} style={{ marginTop: 8 }} onSubmit={submit}>
            <p>{chosen === AUTO && got && <>This looks like: <b>{kind.toLowerCase()}</b>. If not, change it above. </>}{!got && (keys.length || chosen === AUTO) ? UNREADABLE : !keys.length ? 'There are no figures to fill in. It will be kept with the property.' : keys.some(k => got!.fields[k]) ? (paper.scanned ? 'Read from a scan, so check each figure against the paper.' : 'Check what was read, and correct anything that is wrong.') : `No figures were found in the text. ${CLEARER}`}</p>
            {keys.map(k => <Field key={k} label={k === 'area' ? `Area, ${x.unit}` : LABELS[k]} hint={got?.fields[k] && `Read from “${got.fields[k]!.from}”`}><input name={k} type={k === 'on' ? 'date' : 'text'} inputMode={k === 'on' ? undefined : 'decimal'} defaultValue={initial(k)} /></Field>)}
            <div className="tabs"><button className="btn primary" disabled={ed.busy}>{ed.busy ? 'Saving…' : keys.length ? 'Save and use these figures' : 'Save this paper'}</button><button type="button" className="btn" disabled={ed.busy} onClick={clear}>Remove this paper</button></div>
          </form>}
          {paper.state !== 'ready' && <button type="button" className="textlink" onClick={clear}>{paper.state === 'reading' ? 'Stop reading' : 'Remove this paper'}</button>}
        </div></div>}</div>
      <div style={{ marginTop: 12 }}><Message s={ed.status} /></div>
      <p className="small" style={{ marginTop: 12 }}>Papers are read on your own device and are private to your login. Aadhaar, PAN and the names on the paper are not picked out or listed.</p></section>
    <section className="card side"><h2>What you paid</h2><Lines rows={[['Purchase price', rupees(c.price), src('price')], ['Stamp duty', rupees(x.stamp), src('stamp')], ['Registration fee', rupees(x.reg), src('reg')], ['Other costs', rupees(x.other), x.other ? 'Typed by you' : 'Not entered'], ['You paid', rupees(c.paid), 'Used to work out the upside', true]]} /></section></div>
    <section className="card"><h2>Saved papers</h2>{error && <p className="error" role="alert">{error}</p>}
      {x.papers.map((q, i) => <div className="dataset" key={q.kind + i}><div className="split" style={{ alignItems: 'center' }}><div><div className="name">{q.kind}</div><div className="small">{q.read} · added {fullDay(q.added)}</div></div>
        <span className="tabs"><button className="btn" aria-label={`View: ${q.kind}`} onClick={() => void view(q)}>View</button><DeleteButton label="Delete" what={q.kind} busy={ed.busy} onDelete={() => drop(q)} /></span></div></div>)}
      <p className="small" style={{ marginTop: 12 }}>{missing.length ? `Not uploaded yet: ${missing.join(', ').toLowerCase()}.` : 'The main papers are all here.'}</p></section></>
}
