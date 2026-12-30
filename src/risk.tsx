import { useState } from 'react'
import { saveProfile, type Portfolio } from './data'
import { profileOf, QUESTIONS } from './riskProfile'

export function RiskPage({ p, reload }: { p: Portfolio; reload: () => Promise<void> }) {
  const [a, setA] = useState<number[]>(p.profile.risk ?? QUESTIONS.map(() => -1))
  const [busy, setBusy] = useState(false), [note, setNote] = useState<{ t: 'ok' | 'error'; msg: string } | null>(null)
  const profile = profileOf(a)
  async function save() {
    setBusy(true); setNote(null)
    try { await saveProfile({ risk: a }); await reload(); setNote({ t: 'ok', msg: 'Saved. Where to invest now follows this profile.' }) }
    catch (e) { setNote({ t: 'error', msg: `Not saved: ${(e as Error).message}` }) }
    setBusy(false)
  }
  return <div className="stack">
    <section className="card"><p className="sub">Your profile</p><div className="big hot">{profile?.name ?? 'Answer all five'}</div>
      {profile && <><p>Up to {profile.equity}% in equity. A goal that is close by may hold less than this.</p><div className="bar" style={{ marginTop: 12 }}><div style={{ width: `${profile.equity}%` }} /></div></>}</section>
    {QUESTIONS.map(([q, options], n) => <section className="card" key={q}><h2 style={{ marginBottom: 12 }}>{n + 1}. {q}</h2>
      <div className="ranges" role="group" aria-label={q}>{options.map((o, v) => <button key={o} aria-pressed={a[n] === v} onClick={() => { setA(a.map((x, k) => (k === n ? v : x))); setNote(null) }}>{o}</button>)}</div></section>)}
    {!p.profileReady && <p className="error">Saving is not set up in your database yet. Run the plan_profile migration first.</p>}
    {note && <p className={note.t} role="status">{note.msg}</p>}
    <div><button className="btn primary" disabled={!profile || busy || !p.profileReady} onClick={() => void save()}>Save my profile</button></div>
    <p className="small">A planning aid, not professional advice.</p>
  </div>
}
