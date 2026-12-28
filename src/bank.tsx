import { useState, type FormEvent } from 'react'
import { Buttons, Field, Message, Money, read, useEditor, type Props } from './accounts'
import { cashInfo, cashParts, dayCount, deleteHoldings, fdValue, fullDay, isStale, localToday, pct, rupees, saveCash, sum, type Holding } from './data'
import { DeleteButton } from './manage'
import { num, parseBalance } from './statements'

const Banks = () => <datalist id="banks">{['ICICI Bank', 'SBI', 'HDFC Bank', 'Axis Bank', 'Kotak Mahindra Bank'].map(b => <option key={b} value={b} />)}</datalist>
const past = (iso: string, what: string) => { if (iso > localToday()) throw new Error(`${what} cannot be in the future.`) }

function Row({ h, title, busy, onEdit, onDelete, detail, warn }: { h: Holding; title: string; busy: boolean; onEdit: () => void; onDelete: () => void; detail: string; warn?: string | false | null }) {
  return <div className="dataset"><div className="split" style={{ alignItems: 'center' }}>
    <div><div className="name">{title} · {rupees(h.value)}</div><div className="small">{detail}</div>{warn && <div className="small down">{warn}</div>}</div>
    {h.is_sample ? <span className="pill">Sample</span> : <span className="tabs"><button className="btn" disabled={busy} aria-label={`Edit: ${title}`} onClick={onEdit}>Edit</button>
      <DeleteButton label="Delete" what={title} busy={busy} onDelete={onDelete} /></span>}
  </div></div>
}

// ---------- Bank accounts and cash ----------

type FromFile = { file: string; balance: number; on: string } | null

export function BankPage({ p, reload }: Props) {
  const ed = useEditor<Holding>(reload)
  const e = ed.editing, info = e && cashInfo(e)
  const [kind, setKind] = useState<'bank' | 'hand'>('bank')
  const [got, setGot] = useState<FromFile>(null)
  const [fileError, setFileError] = useState('')
  const { bank, hand } = cashParts(p)
  const rows = [...bank, ...hand]
  const title = (h: Holding) => { const c = cashInfo(h); return c?.kind === 'bank' ? `${c.bank}, ${h.name}` : h.name }
  const edit = (h: Holding | null) => { setKind(h && cashInfo(h)?.kind === 'hand' ? 'hand' : 'bank'); setGot(null); setFileError(''); ed.open(h) }

  async function readFile(file: File) {
    setFileError(''); setGot(null)
    try { setGot({ file: file.name, ...await parseBalance(file) }); ed.refill() } catch (err) { setFileError((err as Error).message) }
  }

  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const { str, amount } = read(new FormData(ev.currentTarget))
    const name = kind === 'hand' ? str('label') || 'Cash in hand' : str('label')
    void ed.run(async () => {
      const value = amount('value', 'Balance')!
      past(str('on'), 'The balance date')
      await saveCash(e?.id ?? null, { name, value, invested: value, one_year_return: null, matures_on: null }, kind === 'hand' ? { kind, date: str('on') } : { kind, bank: str('bank'), date: str('on') })
      setGot(null); setFileError(''); setKind('bank')
    }, `Saved ${kind === 'hand' ? name : `${str('bank')}, ${name}`}. It counts in your net worth.`)
  }

  return <div className="cols">
    <div className="wide">
      <div className="row">
        <div className="tile"><div className="t">Cash in bank</div><div className="big">{rupees(sum(bank, h => h.value))}</div>{bank.length} {bank.length === 1 ? 'account' : 'accounts'}</div>
        <div className="tile peach"><div className="t">Cash in hand</div><div className="big">{rupees(sum(hand, h => h.value))}</div>Kept outside the bank</div>
      </div>
      <section className="card">
        <h2>Your accounts</h2>
        {!rows.length && <p className="empty">Nothing added yet. Use the form to add ICICI Bank, SBI and any cash in hand.</p>}
        {rows.map(h => { const c = cashInfo(h); return <Row key={h.id} h={h} title={title(h)} busy={ed.busy} detail={c ? `Balance on ${fullDay(c.date)}` : h.account}
          warn={c && isStale(c.date) && `This balance is ${dayCount(c.date, localToday())} days old. Tap Edit to update it.`}
          onEdit={() => edit(h)} onDelete={() => void ed.run(() => deleteHoldings([h], false), `Deleted ${title(h)}.`)} /> })}
      </section>
      <p className="small">Fixed deposits have <a className="more" href="#/fixed-deposits">their own tab</a>. Enter only the balance of the account here, so nothing is counted twice.</p>
    </div>
    <aside><section className="card" ref={ed.formRef}>
      <h2>{e ? 'Update balance' : 'Add an account'}</h2>
      {kind === 'bank' && <div className="pdf"><label className="drop"><input type="file" accept=".csv,.xlsx,.xls,.tsv,.txt" aria-label="Bank statement" disabled={ed.busy} onChange={x => { const f = x.target.files?.[0]; if (f) void readFile(f); x.target.value = '' }} />
        <b style={{ color: 'var(--ink)' }}>Upload a bank statement</b><br />It fills in the balance and date below</label>
        {fileError && <div className="note warn" role="alert"><div>{fileError} You can also type the balance below.</div></div>}
        {got && <div className="note good" role="status"><div><b>{got.file}</b><p>Last balance {rupees(got.balance)} on {fullDay(got.on)}. Check it, then save. Your transactions are not saved.</p></div></div>}</div>}
      <form className="form" key={ed.version} onSubmit={submit}>
        <Field label="Type"><select name="kind" value={kind} onChange={x => { setKind(x.target.value as 'bank' | 'hand'); setGot(null) }}><option value="bank">Bank account</option><option value="hand">Cash in hand</option></select></Field>
        {kind === 'bank' && <Field label="Bank"><input name="bank" list="banks" required placeholder="ICICI Bank or SBI" defaultValue={info?.kind === 'bank' ? info.bank : ''} /><Banks /></Field>}
        <Field label={kind === 'bank' ? 'Account name' : 'Name (optional)'} hint={kind === 'bank' ? 'Leave out the account number. It is not needed.' : undefined}><input name="label" required={kind === 'bank'} placeholder={kind === 'bank' ? 'Savings, self' : 'Cash in hand'} defaultValue={e?.name} /></Field>
        <Money label={kind === 'bank' ? 'Balance' : 'Amount'} name="value" required initial={got?.balance ?? e?.value} />
        <Field label="Balance on"><input name="on" type="date" required max={localToday()} defaultValue={got?.on ?? localToday()} /></Field>
        <Message s={ed.status} />
        <Buttons busy={ed.busy} editing={!!e} add={kind === 'bank' ? 'Add account' : 'Add cash'} cancel={() => edit(null)} />
      </form>
    </section></aside>
  </div>
}

// ---------- Fixed deposits ----------

export function DepositsPage({ p, reload }: Props) {
  const ed = useEditor<Holding>(reload)
  const e = ed.editing, was = e && cashInfo(e), info = was?.kind === 'fd' ? was : null
  const [preview, setPreview] = useState<{ now: number; end: number } | null>(null)
  const today = localToday()
  const rows = [...cashParts(p).fd].sort((a, b) => (a.matures_on ?? '').localeCompare(b.matures_on ?? ''))
  const title = (h: Holding) => { const c = cashInfo(h); return c?.kind === 'fd' ? `${c.bank}, ${h.name}` : h.name }
  const next = rows.find(h => h.matures_on && h.matures_on >= today)
  const edit = (h: Holding | null) => { setPreview(null); ed.open(h) }
  const terms = (form: HTMLFormElement) => {
    const f = new FormData(form), s = (k: string) => String(f.get(k) ?? '')
    return { principal: num(s('invested')), rate: num(s('rate')), from: s('from'), to: s('to'), payout: s('interest') === 'payout' }
  }

  function show(form: HTMLFormElement) {
    const { principal, rate, from, to, payout } = terms(form)
    const ok = principal != null && principal > 0 && rate != null && rate > 0 && rate <= 20 && from > '1970' && to > from
    setPreview(ok ? { now: fdValue(principal, rate, from, to, payout, today), end: fdValue(principal, rate, from, to, payout, to) } : null)
  }

  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault()
    const { str, amount } = read(new FormData(ev.currentTarget))
    const { rate, from, to, payout } = terms(ev.currentTarget)
    const name = str('label') || 'Fixed deposit'
    void ed.run(async () => {
      const principal = amount('invested', 'Amount deposited')!
      if (!principal) throw new Error('Enter the amount you deposited.')
      if (rate == null || rate <= 0 || rate > 20) throw new Error('Interest rate should be a percentage, such as 7.1.')
      past(from, 'The opening date')
      if (to <= from) throw new Error('The maturity date must be after the opening date.')
      await saveCash(e?.id ?? null, { name, invested: principal, value: fdValue(principal, rate, from, to, payout, today), one_year_return: rate, matures_on: to }, { kind: 'fd', bank: str('bank'), date: from, payout })
      setPreview(null)
    }, `Saved ${str('bank')}, ${name}. It counts in your net worth.`)
  }

  return <div className="cols">
    <div className="wide">
      <div className="row">
        <div className="tile"><div className="t">Worth today</div><div className="big">{rupees(sum(rows, h => h.value))}</div>{rupees(sum(rows, h => h.invested))} deposited</div>
        <div className="tile peach"><div className="t">Interest added so far</div><div className="big">{rupees(sum(rows, h => h.value - h.invested))}</div>Estimate, before tax</div>
        <div className="tile"><div className="t">Next to mature</div><div className="big">{next ? fullDay(next.matures_on!) : '—'}</div>{next ? title(next) : 'No FDs running'}</div>
      </div>
      <section className="card">
        <h2>Your fixed deposits</h2>
        {!rows.length && <p className="empty">Nothing added yet. Use the form to add your first FD.</p>}
        {rows.map(h => { const c = cashInfo(h); const fd = c?.kind === 'fd' ? c : null; return <Row key={h.id} h={h} title={title(h)} busy={ed.busy}
          detail={fd ? [`${rupees(h.invested)} deposited ${fullDay(fd.date)}`, `${pct(h.one_year_return!, 2, false).replace(/0%$/, '%')} interest${fd.payout ? ', paid out' : ''}`, `matures ${fullDay(h.matures_on!)}${fd.payout ? '' : ` at about ${rupees(fdValue(h.invested, h.one_year_return!, fd.date, h.matures_on!, false, h.matures_on!))}`}`].join(' · ') : h.account}
          warn={fd && h.matures_on! <= today && 'This FD has matured. If it was renewed, edit it with the new dates. If the money went to your bank, delete it here and update your bank balance.'}
          onEdit={() => edit(h)} onDelete={() => void ed.run(() => deleteHoldings([h], false), `Deleted ${title(h)}.`)} /> })}
      </section>
      <p className="small">Values grow every day from the interest rate, compounded every quarter as most banks do, or simple interest for FDs under 6 months. Your bank's figure can differ slightly.</p>
    </div>
    <aside><section className="card" ref={ed.formRef}>
      <h2>{e ? 'Update FD' : 'Add an FD'}</h2>
      <form className="form" key={ed.version} onSubmit={submit} onInput={x => show(x.currentTarget)}>
        <Field label="Bank"><input name="bank" list="banks" required placeholder="ICICI Bank or SBI" defaultValue={info?.bank} /><Banks /></Field>
        <Field label="Name (optional)" hint="Useful if you have several. Leave out the FD number."><input name="label" placeholder="Emergency fund" defaultValue={e?.name === 'Fixed deposit' ? '' : e?.name} /></Field>
        <Money label="Amount deposited" name="invested" required initial={e?.invested} />
        <Field label="Interest rate, % a year"><input name="rate" inputMode="decimal" required placeholder="7.1" defaultValue={e?.one_year_return ?? ''} /></Field>
        <Field label="Opened on"><input name="from" type="date" required max={today} defaultValue={info?.date} /></Field>
        <Field label="Matures on"><input name="to" type="date" required defaultValue={e?.matures_on ?? ''} /></Field>
        <Field label="Interest is"><select name="interest" defaultValue={info?.payout ? 'payout' : 'added'}><option value="added">Added to the FD, paid at maturity</option><option value="payout">Paid to me monthly or quarterly</option></select></Field>
        {preview && <div className="note good" role="status"><div><b>Worth about {rupees(preview.now)} today</b><p>About {rupees(preview.end)} at maturity, before tax.</p></div></div>}
        <Message s={ed.status} />
        <Buttons busy={ed.busy} editing={!!e} add="Add FD" cancel={() => edit(null)} />
      </form>
    </section></aside>
  </div>
}
