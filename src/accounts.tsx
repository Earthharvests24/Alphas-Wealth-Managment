import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  coverText, deleteHoldings, deletePolicies, DUE_WORDS, fullDay, healthCover, lifeCover, localToday, month, parseDue, pct, policyValue, rupees, savePolicy, savePpf, short, sum,
  type Holding, type Policy, type PolicyKind, type Portfolio,
} from './data'
import { DeleteButton } from './manage'
import { num } from './statements'

type Props = { p: Portfolio; reload: () => Promise<void> }
type Status = { t: 'error' | 'ok'; msg: string } | null

const Field = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) =>
  <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>

/** Echoes the amount in lakh or crore, so an extra zero is easy to spot. */
function Money({ label, name, initial, required, hint }: { label: string; name: string; initial?: number | null; required?: boolean; hint?: string }) {
  const [v, setV] = useState(initial == null ? '' : String(initial))
  const n = num(v)
  const echo = v.trim() === '' ? hint : n == null || n < 0 ? 'Enter a number, such as 150000' : `${rupees(n)}${n >= 1e5 ? ` (${short(n)})` : ''}`
  return <Field label={label} hint={echo}><input name={name} inputMode="decimal" autoComplete="off" required={required} value={v} onChange={e => setV(e.target.value)} /></Field>
}

function read(form: FormData) {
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
function useEditor<T extends { id: number }>(reload: () => Promise<void>) {
  const [editing, setEditing] = useState<T | null>(null)
  const [version, setVersion] = useState(0) // remounts the form so it starts clean
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status>(null)
  const formRef = useRef<HTMLElement>(null)

  async function run(work: () => Promise<void>, done: string) {
    setBusy(true); setStatus(null)
    try {
      await work()
      setStatus({ t: 'ok', msg: done }); setEditing(null); setVersion(v => v + 1)
      await reload()
    } catch (e) { setStatus({ t: 'error', msg: (e as Error).message }) }
    setBusy(false)
  }
  const open = (row: T | null) => {
    setEditing(row); setStatus(null); setVersion(v => v + 1)
    if (row) formRef.current?.scrollIntoView({ behavior: 'smooth' })
  }
  return { editing, open, version, busy, status, run, formRef }
}

const Buttons = ({ busy, editing, add, cancel }: { busy: boolean; editing: boolean; add: string; cancel: () => void }) => <div className="tabs">
  <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : add}</button>
  {editing && <button type="button" className="btn" disabled={busy} onClick={cancel}>Cancel</button>}
</div>
const Message = ({ s }: { s: Status }) => s && <p className={s.t} role={s.t === 'error' ? 'alert' : 'status'}>{s.msg}</p>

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

export function InsurancePage({ p, reload }: Props) {
  const ed = useEditor<Policy>(reload)
  const e = ed.editing
  const due = parseDue(e?.due_note ?? null)
  const [kind, setKind] = useState<PolicyKind>('life')
  const worth = e && policyValue(p, e.id)
  const values = p.policies.flatMap(x => policyValue(p, x.id) ?? [])
  const edit = (x: Policy | null) => { setKind(x?.kind ?? 'life'); ed.open(x) }
  const saves = kind === 'endowment' || kind === 'both' // policies that can build up a value of their own

  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const { str, amount } = read(new FormData(ev.currentTarget))
    void ed.run(async () => {
      const value = saves ? amount('worth', 'Current value') : null
      const paid = saves ? amount('paid', 'Premiums paid so far') : null
      if (paid != null && value == null) throw new Error('Enter the current value as well, so the gain can be worked out.')
      await savePolicy(e?.id ?? null, {
        name: str('name'), kind, cover: amount('cover', 'Cover')!, health_cover: kind === 'both' ? amount('health', 'Health cover')! : 0, annual_premium: amount('premium', 'Premium')!,
        due_note: str('date') ? `${str('word')} ${fullDay(str('date'))}` : null,
      }, value == null ? null : { value, invested: paid ?? value })
      setKind('life')
    }, e ? `Updated ${str('name')}.` : `Added ${str('name')}. It now shows in your overview.`)
  }

  return <div className="cols">
    <div className="wide">
      <div className="row">
        <div className="tile"><div className="t">Life cover</div><div className="big">{short(sum(p.policies, lifeCover))}</div>Paid to your family</div>
        <div className="tile peach"><div className="t">Health cover</div><div className="big">{short(sum(p.policies, healthCover))}</div>For hospital bills</div>
        <div className="tile"><div className="t">Premiums a year</div><div className="big">{rupees(sum(p.policies, x => x.annual_premium))}</div>{p.policies.length} {p.policies.length === 1 ? 'policy' : 'policies'}</div>
        {values.length > 0 && <div className="tile peach"><div className="t">Current value</div><div className="big">{rupees(sum(values, h => h.value))}</div>Counted in your net worth</div>}
      </div>
      <section className="card">
        <h2>Your policies</h2>
        {!p.policies.length && <p className="empty">Nothing added yet. Use the form to add your first policy.</p>}
        {p.policies.map(x => {
          const d = parseDue(x.due_note)
          return <div className="dataset" key={x.id}>
            <div className="split" style={{ alignItems: 'center' }}>
              <div><div className="name">{x.name} · {coverText(x)} cover</div>
                <div className="small">{[KINDS.find(k => k[0] === x.kind)?.[1], `${rupees(x.annual_premium)} a year`, policyValue(p, x.id) && `worth ${rupees(policyValue(p, x.id)!.value)} today`, x.due_note].filter(Boolean).join(' · ')}</div>
                {d && d.date < localToday() && <div className="small down">This date has passed. Edit the policy to set the next one.</div>}</div>
              {x.is_sample ? <span className="pill">Sample</span> : <span className="tabs"><button className="btn" disabled={ed.busy} aria-label={`Edit: ${x.name}`} onClick={() => edit(x)}>Edit</button>
                <DeleteButton label="Delete" what={x.name} busy={ed.busy} onDelete={() => void ed.run(() => deletePolicies([x]), `Deleted ${x.name}.`)} /></span>}
            </div>
          </div>
        })}
      </section>
    </div>
    <aside><section className="card" ref={ed.formRef}>
      <h2>{e ? 'Update policy' : 'Add a policy'}</h2>
      <form className="form" key={ed.version} onSubmit={submit}>
        <Field label="Type"><select name="kind" value={kind} onChange={x => setKind(x.target.value as PolicyKind)}>{KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Policy name" hint="Leave out the policy number. It is not needed."><input name="name" required placeholder="LIC Jeevan Anand, self" defaultValue={e?.name} /></Field>
        <Money label={kind === 'both' ? 'Life cover' : kind === 'health' ? 'Health cover' : 'Cover (sum assured)'} name="cover" required initial={e?.cover} hint={kind === 'health' ? 'The most it pays for treatment in a year' : 'The amount paid out on death'} />
        {kind === 'both' && <Money label="Health cover" name="health" required initial={e?.health_cover || null} hint="The most it pays for treatment in a year" />}
        <Money label="Premium for the full year" name="premium" required initial={e?.annual_premium} hint="If you pay monthly, multiply by 12. Enter 0 if fully paid." />
        {saves && <>
          <Money label="Current value (optional)" name="worth" initial={worth?.value} hint="Surrender value or ULIP fund value today. Counts in your net worth." />
          <Money label="Premiums paid so far (optional)" name="paid" initial={worth && worth.invested !== worth.value ? worth.invested : null} hint="Used to work out your gain. Leave empty if unsure." />
        </>}
        <Field label="Next date is when it"><select name="word" defaultValue={due?.word ?? 'Renews'}>{DUE_WORDS.map(w => <option key={w} value={w}>{w === 'Premium due' ? 'Has a premium due' : w}</option>)}</select></Field>
        <Field label="Next date (optional)" hint="Shows under Coming up on the overview"><input name="date" type="date" defaultValue={due?.date ?? ''} /></Field>
        <Message s={ed.status} />
        <Buttons busy={ed.busy} editing={!!e} add="Add policy" cancel={() => edit(null)} />
      </form>
      <p className="small" style={{ marginTop: 14 }}>Current value counts in your net worth. Cover does not, because it is only paid on a claim.</p>
    </section></aside>
  </div>
}
