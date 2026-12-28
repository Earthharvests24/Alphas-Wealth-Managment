import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  advanceText, advanceYears, coverText, guessAdvance, deleteHoldings, deletePolicies, documentLink, DUE_WORDS, fullDay, healthCover, lifeCover, listDocuments, localToday, month, parseDue, pct, policyValue, rupees, saveDocument, savePolicy, savePpf, short, sum,
  type Advance, type Holding, type Policy, type PolicyKind, type Portfolio,
} from './data'
import { DeleteButton } from './manage'
import { asPdf } from './ocr'
import { NeedsPassword, readPolicyPdf, type Found } from './policyPdf'
import { num } from './statements'

export type Props = { p: Portfolio; reload: () => Promise<void> }
type Status = { t: 'error' | 'ok'; msg: string } | null

export const Field = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) =>
  <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>

/** Echoes the amount in lakh or crore, so an extra zero is easy to spot. */
export function Money({ label, name, initial, required, hint, onValue }: { label: string; name: string; initial?: number | null; required?: boolean; hint?: string; onValue?: (n: number | null) => void }) {
  const [v, setV] = useState(initial == null ? '' : String(initial))
  const n = num(v)
  const echo = v.trim() === '' ? hint : n == null || n < 0 ? 'Enter a number, such as 150000' : `${rupees(n)}${n >= 1e5 ? ` (${short(n)})` : ''}`
  return <Field label={label} hint={echo}><input name={name} inputMode="decimal" autoComplete="off" required={required} value={v} onChange={e => { setV(e.target.value); onValue?.(num(e.target.value)) }} /></Field>
}

export function read(form: FormData) {
  const str = (k: string) => String(form.get(k) ?? '').trim()
  const amount = (k: string, label: string) => {
    if (!str(k)) return null
    const n = num(str(k))
    if (n == null || n < 0) throw new Error(`${label} must be a number, such as 150000.`)
    return n
  }
  return { str, amount }
}

/** Shared add, edit and delete behaviour for both pages. */
export function useEditor<T extends { id: number }>(reload: () => Promise<void>) {
  const [editing, setEditing] = useState<T | null>(null)
  const [version, setVersion] = useState(0) // remounts the form so it starts clean
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>(null)
  const formRef = useRef<HTMLElement>(null)

  async function run(work: () => Promise<Status | void>, done: string) {
    setBusy(true); setStatus(null)
    try {
      const said = await work()
      setStatus(said ?? { t: 'ok', msg: done }); setEditing(null); setVersion(v => v + 1)
      await reload()
    } catch (e) { setStatus({ t: 'error', msg: (e as Error).message }) }
    setBusy(false)
  }
  const open = (row: T | null) => {
    setEditing(row); setStatus(null); setVersion(v => v + 1)
    if (row) formRef.current?.scrollIntoView({ behavior: 'smooth' })
  }
  const refill = () => { setStatus(null); setVersion(v => v + 1) }
  return { editing, open, refill, version, busy, status, run, formRef }
}

export const Buttons = ({ busy, editing, add, cancel }: { busy: boolean; editing: boolean; add: string; cancel: () => void }) => <div className="tabs">
  <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : add}</button>
  {editing && <button type="button" className="btn" disabled={busy} onClick={cancel}>Cancel</button>}
</div>
export const Message = ({ s }: { s: Status }) => s && <p className={s.t} role={s.t === 'error' ? 'alert' : 'status'}>{s.msg}</p>

// ---------- PPF and EPF ----------

export function PpfPage({ p, reload }: Props) {
  const ed = useEditor<Holding>(reload)
  const rows = p.holdings.filter(h => h.asset_class === 'ppf_epf')
  const e = ed.editing
  const [type, setType] = useState('PPF')
  const holder = e?.name.replace(/^(PPF|EPF), /, '')
  const edit = (h: Holding | null) => { setType(h?.name.startsWith('EPF') ? 'EPF' : 'PPF'); ed.open(h) }

  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const { str, amount } = read(new FormData(ev.currentTarget))
    const name = `${type}, ${str('holder')}`
    void ed.run(async () => {
      const value = amount('value', 'Current balance')!
      const deposited = type === 'PPF' ? amount('deposited', 'Deposited this year') : null
      if (deposited != null && deposited > 150000) throw new Error('PPF deposits are limited to ₹1,50,000 a year. Check the amount deposited this year.')
      const rate = num(str('rate'))
      if (str('rate') && (rate == null || rate < 0 || rate > 20)) throw new Error('Interest rate should be a percentage, such as 7.1.')
      await savePpf(e?.id ?? null, {
        name, account: str('account'), value, invested: amount('invested', 'Total you have deposited') ?? value,
        deposited_this_fy: deposited, one_year_return: rate, matures_on: str('matures') || null,
      })
    }, e ? `Updated ${name}.` : `Added ${name}. It now counts in your overview.`)
  }

  return <div className="cols">
    <div className="wide">
      <div className="row">
        <div className="tile"><div className="t">Total balance</div><div className="big">{rupees(sum(rows, h => h.value))}</div>{rows.length} {rows.length === 1 ? 'account' : 'accounts'}</div>
        <div className="tile peach"><div className="t">Interest earned so far</div><div className="big">{rupees(sum(rows, h => h.value - h.invested))}</div>Balance minus your deposits, where entered</div>
      </div>
      <section className="card">
        <h2>Your accounts</h2>
        {!rows.length && <p className="empty">Nothing added yet. Use the form to add your first account.</p>}
        {rows.map(h => <div className="dataset" key={h.id}>
          <div className="split" style={{ alignItems: 'center' }}>
            <div><div className="name">{h.name} · {rupees(h.value)}</div><div className="small">
              {[h.account, h.one_year_return != null && `${pct(h.one_year_return, 2, false).replace(/0%$/, '%')} interest`, h.deposited_this_fy != null && `${rupees(h.deposited_this_fy)} deposited this year`, h.matures_on && `matures ${month(h.matures_on)}`].filter(Boolean).join(' · ')}</div></div>
            {h.is_sample ? <span className="pill">Sample</span> : <span className="tabs"><button className="btn" disabled={ed.busy} aria-label={`Edit: ${h.name}`} onClick={() => edit(h)}>Edit</button>
              <DeleteButton label="Delete" what={h.name} busy={ed.busy} onDelete={() => void ed.run(() => deleteHoldings([h], false), `Deleted ${h.name}.`)} /></span>}
          </div>
        </div>)}
      </section>
    </div>
    <aside><section className="card" ref={ed.formRef}>
      <h2>{e ? 'Update account' : 'Add an account'}</h2>
      <form className="form" key={ed.version} onSubmit={submit}>
        <Field label="Type"><select name="type" value={type} onChange={x => setType(x.target.value)}><option>PPF</option><option>EPF</option></select></Field>
        <Field label="Whose account"><input name="holder" required placeholder="Self, spouse, daughter" defaultValue={holder} /></Field>
        <Field label={type === 'PPF' ? 'Bank or post office' : 'Employer'}><input name="account" required placeholder={type === 'PPF' ? 'SBI' : 'Company name'} defaultValue={e?.account} /></Field>
        <Money label="Current balance" name="value" required initial={e?.value} hint="The latest balance in your passbook" />
        <Money label="Total you have deposited (optional)" name="invested" initial={e && e.invested !== e.value ? e.invested : null} hint="Leave empty if unsure. Interest earned will then show as zero." />
        {type === 'PPF' && <Money label="Deposited this year (optional)" name="deposited" initial={e?.deposited_this_fy} hint="April to March, up to ₹1,50,000" />}
        <Field label="Interest rate, % a year (optional)"><input name="rate" inputMode="decimal" defaultValue={e?.one_year_return ?? ''} /></Field>
        <Field label="Matures on (optional)"><input name="matures" type="date" defaultValue={e?.matures_on ?? ''} /></Field>
        <Message s={ed.status} />
        <Buttons busy={ed.busy} editing={!!e} add="Add account" cancel={() => edit(null)} />
      </form>
    </section></aside>
  </div>
}

// ---------- Insurance ----------

const KINDS = [['life', 'Life insurance, term'], ['endowment', 'Life insurance, endowment or ULIP'], ['health', 'Health insurance'], ['both', 'Both life and health'], ['other', 'Other']] as const

type Pdf = { file: File; state: 'reading' | 'locked' | 'error' | 'ready'; msg?: string; found?: Found | null }

function PdfBox({ pdf, replacing, busy, onRead, onClear }: { pdf: Pdf | null; replacing: boolean; busy: boolean; onRead: (files: File[], password?: string) => Promise<void>; onClear: () => void }) {
  const found = pdf?.found
  const missing = found && [[found.kind, 'type'], [found.name, 'name'], [found.cover, 'cover'], [found.premium, 'premium'], [found.due, 'next date']].filter(x => x[0] == null).map(x => x[1])
  return <div className="pdf">
    <label className="drop"><input type="file" multiple accept=".pdf,application/pdf,image/*" aria-label="Policy PDF" disabled={busy || pdf?.state === 'reading'} onChange={e => { const files = [...e.target.files ?? []]; e.target.value = ''; if (files.length) void onRead(files) }} />
      <b style={{ color: 'var(--ink)' }}>{replacing ? 'Replace the policy PDF' : 'Upload the policy PDF'}</b><br />PDF, scan or photos. It fills in the form below</label>
    {pdf && <div className={`note ${pdf.state === 'error' || pdf.state === 'locked' || (pdf.state === 'ready' && !found) ? 'warn' : 'good'}`} role="status"><div>
      <b>{pdf.file.name}</b>
      {pdf.state === 'reading' && <p>{pdf.msg ?? 'Reading…'}</p>}
      {pdf.state === 'error' && <p>{pdf.msg}</p>}
      {pdf.state === 'locked' && <form className="unlock" onSubmit={e => { e.preventDefault(); void onRead([pdf.file], String(new FormData(e.currentTarget).get('pdfpass'))) }}>
        <p>{pdf.msg} Insurers often use your date of birth or PAN. It is only used to read the file and is not saved.</p>
        <input name="pdfpass" type="password" required autoComplete="off" aria-label="PDF password" /><button className="btn">Open</button></form>}
      {pdf.state === 'ready' && !found && <p>The text could not be made out. Try a straight, well-lit photo of the page that lists the cover and premium. The PDF can still be kept, and the details typed below.</p>}
      {pdf.state === 'ready' && found && <>
        <p>{found.sources.length ? 'Check these against the policy, then save.' : 'No policy details were recognised.'}</p>
        <ul>{found.sources.map(s => <li key={s.field}><b>{s.field}</b> from “{s.text}”</li>)}</ul>
        {!!missing?.length && <p>Not found, please fill in: {missing.join(', ')}.</p>}
      </>}
      <button type="button" className="textlink" disabled={busy} onClick={onClear}>Remove this PDF</button>
    </div></div>}
  </div>
}

export function InsurancePage({ p, reload }: Props) {
  const ed = useEditor<Policy>(reload)
  const e = ed.editing
  const [kind, setKind] = useState<PolicyKind>('life')
  const thisYear = +localToday().slice(0, 4)
  const [years, setYears] = useState(1) // how many years one payment covers
  const [from, setFrom] = useState(thisYear)
  const [typed, setTyped] = useState<number | null>(null)
  const paidAhead = p.policies.reduce((s, x) => s + (x.advance ? x.annual_premium * advanceYears(x.advance).filter(y => y > thisYear).length : 0), 0)
  const worth = e && policyValue(p, e.id)
  const values = p.policies.flatMap(x => policyValue(p, x.id) ?? [])
  const edit = (x: Policy | null) => { reading.current++; setKind(x?.kind ?? 'life'); startPremium(x); setPdf(null); ed.open(x) }
  function startPremium(x: Policy | null) { setYears(x?.advance?.years ?? 1); setFrom(x?.advance?.from ?? thisYear); setTyped(x ? x.advance?.total ?? x.annual_premium : null) }
  const [pdf, setPdf] = useState<Pdf | null>(null)
  const got = pdf?.found
  const [docs, setDocs] = useState<Set<number>>(new Set())
  const [docError, setDocError] = useState('')
  useEffect(() => { let live = true; listDocuments().then(d => { if (live) setDocs(d) }, () => {}); return () => { live = false } }, [p])

  const due = got?.due ?? parseDue(e?.due_note ?? null)
  const [next, setNext] = useState({ word: 'Renews', date: '' })
  useEffect(() => { setNext({ word: due?.word ?? 'Renews', date: due?.date ?? '' }) }, [ed.version]) // the form was refilled
  const guess = years === 1 ? guessAdvance(next.word, next.date, typed ?? 0) : null

  const split = (x: Policy, a: Advance) => void ed.run(async () => {
    const w = policyValue(p, x.id)
    await savePolicy(x.id, { name: x.name, kind: x.kind, cover: x.cover, health_cover: x.health_cover, annual_premium: a.total / a.years, advance: a, due_note: x.due_note }, w ? { value: w.value, invested: w.invested } : null)
  }, `${x.name} now counts ${rupees(a.total / a.years)} a year for ${advanceYears(a).join(', ')}.`)

  const reading = useRef(0) // removing the file, or picking another, stops the one before
  useEffect(() => () => { reading.current++ }, [])
  async function readPdf(files: File[], password?: string) {
    const mine = ++reading.current, live = () => reading.current === mine
    const show = (x: Pdf) => { if (live()) setPdf(x) }
    let file = files[0]
    show({ file, state: 'reading' })
    try { file = await asPdf(files) } catch (err) { show({ file, state: 'error', msg: (err as Error).message }); return }
    if (file.size > 15 * 1024 * 1024) { show({ file, state: 'error', msg: 'This PDF is over 15 MB. Save a smaller copy and try again.' }); return }
    show({ file, state: 'reading' })
    try {
      const found = await readPolicyPdf(file, localToday(), password, { stopped: () => !live(), onPage: (n, of) => show({ file, state: 'reading', msg: `Reading the scan, page ${n}${of > 1 ? ` of up to ${of}` : ''}. This takes a few seconds a page.` }) })
      show({ file, state: 'ready', found })
      if (found && live()) { if (found.kind) setKind(found.kind); if (found.premium != null) setTyped(found.premium); ed.refill() }
    } catch (err) {
      show(err instanceof NeedsPassword ? { file, state: 'locked', msg: err.message } : { file, state: 'error', msg: (err as Error).message })
    }
  }

  async function view(id: number) {
    setDocError('')
    const tab = window.open('', '_blank') // opened before waiting, so the browser does not block it
    try {
      const link = await documentLink(id)
      if (tab) { tab.opener = null; tab.location.href = link } else window.location.href = link
    } catch (err) { tab?.close(); setDocError(`Could not open the PDF: ${(err as Error).message}`) }
  }
  const saves = kind === 'endowment' || kind === 'both' // policies that can build up a value of their own

  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const { str, amount } = read(new FormData(ev.currentTarget))
    void ed.run(async () => {
      if (pdf?.state === 'reading') throw new Error('The policy is still being read. Wait a moment, or tap “Remove this PDF”.')
      const value = saves ? amount('worth', 'Current value') : null
      const paid = saves ? amount('paid', 'Premiums paid so far') : null
      if (paid != null && value == null) throw new Error('Enter the current value as well, so the gain can be worked out.')
      const premium = amount('premium', 'Premium')!
      const advance = years > 1 ? { total: premium, years, from } : null
      if (advance && !premium) throw new Error('Enter the total premium you paid for all the years.')
      if (advance && str('word') !== 'Matures' && str('date') && +str('date').slice(0, 4) < from + years - 1) throw new Error(`You have paid up to ${from + years - 1}, so the next date should be later, usually in ${from + years}.`)
      const id = await savePolicy(e?.id ?? null, {
        name: str('name'), kind, cover: amount('cover', 'Cover')!, health_cover: kind === 'both' ? amount('health', 'Health cover')! : 0, annual_premium: premium / years, advance,
        due_note: str('date') ? `${str('word')} ${fullDay(str('date'))}` : null,
      }, value == null ? null : { value, invested: paid ?? value })
      const file = pdf && (pdf.state === 'ready' || pdf.state === 'locked') ? pdf.file : null
      setKind('life'); startPremium(null); setPdf(null)
      if (file) {
        // The policy is already saved, so a failed upload must not invite saving it a second time.
        try { await saveDocument(id, file) } catch (err) { return { t: 'error', msg: `${str('name')} is saved, but its PDF is not: ${(err as Error).message}` } }
      }
    }, e ? `Updated ${str('name')}.` : `Added ${str('name')}. It now shows in your overview.`)
  }

  return <div className="cols">
    <div className="wide">
      <div className="row">
        <div className="tile"><div className="t">Life cover</div><div className="big">{short(sum(p.policies, lifeCover))}</div>Paid to your family</div>
        <div className="tile peach"><div className="t">Health cover</div><div className="big">{short(sum(p.policies, healthCover))}</div>For hospital bills</div>
        <div className="tile"><div className="t">Premiums a year</div><div className="big">{rupees(sum(p.policies, x => x.annual_premium))}</div>{p.policies.length} {p.policies.length === 1 ? 'policy' : 'policies'}</div>
        {paidAhead > 0 && <div className="tile"><div className="t">Paid in advance</div><div className="big">{rupees(paidAhead)}</div>For the years after {thisYear}</div>}
        {values.length > 0 && <div className="tile peach"><div className="t">Current value</div><div className="big">{rupees(sum(values, h => h.value))}</div>Counted in your net worth</div>}
      </div>
      <section className="card">
        <h2>Your policies</h2>
        {docError && <p className="error" role="alert">{docError}</p>}
        {!p.policies.length && <p className="empty">Nothing added yet. Use the form to add your first policy.</p>}
        {p.policies.map(x => {
          const d = parseDue(x.due_note)
          const g = d && !x.advance && !x.is_sample ? guessAdvance(d.word, d.date, x.annual_premium) : null
          return <div className="dataset" key={x.id}>
            <div className="split" style={{ alignItems: 'center' }}>
              <div><div className="name">{x.name} · {coverText(x)} cover</div>
                <div className="small">{[KINDS.find(k => k[0] === x.kind)?.[1], `${rupees(x.annual_premium)} a year`, policyValue(p, x.id) && `worth ${rupees(policyValue(p, x.id)!.value)} today`, x.due_note].filter(Boolean).join(' · ')}</div>
                {x.advance && <div className="small">{advanceText(x.advance)}: {advanceYears(x.advance).map(y => `${y} ${rupees(x.annual_premium)}`).join(' · ')}</div>}
                {d && d.date < localToday() && <div className="small down">This date has passed. Edit the policy to set the next one.</div>}</div>
              {x.is_sample ? <span className="pill">Sample</span> : <span className="tabs">{docs.has(x.id) && <button className="btn" aria-label={`View PDF: ${x.name}`} onClick={() => void view(x.id)}>PDF</button>}<button className="btn" disabled={ed.busy} aria-label={`Edit: ${x.name}`} onClick={() => edit(x)}>Edit</button>
                <DeleteButton label="Delete" what={x.name} busy={ed.busy} onDelete={() => void ed.run(() => deletePolicies([x]), `Deleted ${x.name}.`)} /></span>}
            </div>
            {g && <div className="note warn" style={{ marginTop: 12 }}><div><b>Did {rupees(g.total)} pay for {g.years} years?</b>
              <p>The next payment is only due {fullDay(d!.date)}, but {rupees(g.total)} is being counted every year. Split equally, it is {rupees(g.total / g.years)} a year for {advanceYears(g).join(', ')}.</p>
              <button className="btn primary" style={{ marginTop: 10 }} disabled={ed.busy} onClick={() => split(x, g)}>Yes, split over {g.years} years</button></div></div>}
          </div>
        })}
      </section>
    </div>
    <aside><section className="card" ref={ed.formRef}>
      <h2>{e ? 'Update policy' : 'Add a policy'}</h2>
      <PdfBox pdf={pdf} replacing={!!e && docs.has(e.id)} busy={ed.busy} onRead={readPdf} onClear={() => { reading.current++; setPdf(null) }} />
      <form className="form" key={ed.version} onSubmit={submit}>
        <Field label="Type"><select name="kind" value={kind} onChange={x => setKind(x.target.value as PolicyKind)}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Policy name" hint="Leave out the policy number. It is not needed."><input name="name" required placeholder="LIC Jeevan Anand, self" defaultValue={got?.name ?? e?.name} /></Field>
        <Money label={kind === 'both' ? 'Life cover' : kind === 'health' ? 'Health cover' : 'Cover (sum assured)'} name="cover" required initial={got?.cover ?? e?.cover} hint={kind === 'health' ? 'The most it pays for treatment in a year' : 'The amount paid out on death'} />
        {kind === 'both' && <Money label="Health cover" name="health" required initial={got?.health ?? (e?.health_cover || null)} hint="The most it pays for treatment in a year" />}
        <Field label="One payment covers"><select name="years" value={years} onChange={x => setYears(+x.target.value)}>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n === 1 ? '1 year or less' : `${n} years, paid in advance`}</option>)}</select></Field>
        <Money label={years > 1 ? `Total premium paid for ${years} years` : 'Premium for the full year'} name="premium" required initial={got?.premium ?? e?.advance?.total ?? e?.annual_premium} hint={years > 1 ? 'The whole amount you paid at once' : 'If you pay monthly, multiply by 12. Enter 0 if fully paid.'} onValue={setTyped} />
        {years > 1 && <>
          <Field label="First year covered"><select name="from" value={from} onChange={x => setFrom(+x.target.value)}>{[...new Set([from, ...Array.from({ length: 7 }, (_, i) => thisYear - 5 + i)])].sort().map(y => <option key={y}>{y}</option>)}</select></Field>
          {!!typed && typed > 0 && <div className="note good" role="status"><div><b>{rupees(typed / years)} for each year</b><p>Counted in {advanceYears({ total: typed, years, from }).join(', ')}. The next payment is usually due in {from + years}.</p></div></div>}
        </>}
        {saves && <>
          <Money label="Current value (optional)" name="worth" initial={got?.worth ?? worth?.value} hint="Surrender value or ULIP fund value today. Counts in your net worth." />
          <Money label="Premiums paid so far (optional)" name="paid" initial={got?.paid ?? (worth && worth.invested !== worth.value ? worth.invested : null)} hint="Used to work out your gain. Leave empty if unsure." />
        </>}
        <Field label="Next date is when it"><select name="word" value={next.word} onChange={x => { const word = x.target.value; setNext(n => ({ ...n, word })) }}>{DUE_WORDS.map(w => <option key={w} value={w}>{w === 'Premium due' ? 'Has a premium due' : w}</option>)}</select></Field>
        <Field label="Next date (optional)" hint={years > 1 ? `The date of the next payment, usually in ${from + years}` : 'Shows under Coming up on the overview'}><input name="date" type="date" value={next.date} onChange={x => { const date = x.target.value; setNext(n => ({ ...n, date })) }} /></Field>
        {guess && <div className="note warn"><div><b>Did {rupees(guess.total)} pay for {guess.years} years?</b><p>The next payment is more than a year away. Split equally, it is {rupees(guess.total / guess.years)} a year for {advanceYears(guess).join(', ')}.</p>
          <button type="button" className="btn" style={{ marginTop: 10 }} onClick={() => { setYears(guess.years); setFrom(guess.from) }}>Split over {guess.years} years</button></div></div>}
        <Message s={ed.status} />
        <Buttons busy={ed.busy} editing={!!e} add="Add policy" cancel={() => edit(null)} />
      </form>
      <p className="small" style={{ marginTop: 14 }}>Current value counts in your net worth. Cover does not, because it is only paid on a claim.</p>
    </section></aside>
  </div>
}
