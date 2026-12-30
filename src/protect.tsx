import { useState } from 'react'
import setup from '../supabase/migrations/20261230090000_plan_profile.sql?raw'
import { SetupCard } from './setup'
import { routeOf, SAFE_MONTHS, type Sheet } from './cash'
import { healthCover, lifeCover, rupees, saveProfile, short, sum, type Portfolio } from './data'

export const ProfileSetup = () => <SetupCard text={setup} title="One quick setup to save your answers" why="Your database needs a place to keep your risk profile and checklist. Nothing you already have changes." />

/** Starting targets. Change them here. */
const LIFE_YEARS = 10, HEALTH_COVER = 5000000
const CHECKS: [string, string, string][] = [
  ['debt', 'No costly debt', 'Clear credit card dues and personal loans before investing.'],
  ['accident', 'Accident and disability cover', 'Protects your income if an accident stops you working.'],
  ['will', 'Nominees and a will', 'Add nominees everywhere. A will is still needed.'],
  ['retirement', 'Retirement savings', 'Start early through PPF, EPF, NPS or equity funds.'],
]

export function essentialsOf(p: Portfolio, avg: Sheet, extra: number) {
  const route = routeOf(p, avg, extra), own = p.policies.filter(x => !x.is_sample)
  return { route, items: [
    { name: 'Emergency fund', have: route.have, need: avg.spent * SAFE_MONTHS, rule: `${SAFE_MONTHS} months of your spending`, to: 'bank' },
    { name: 'Life insurance', have: sum(own, lifeCover), need: avg.earned * 12 * LIFE_YEARS, rule: `${LIFE_YEARS} times your yearly income, if your family depends on it`, to: 'insurance' },
    { name: 'Health cover', have: sum(own, healthCover), need: HEALTH_COVER, rule: 'For the whole family', to: 'insurance' },
  ] }
}
export const allInPlace = (items: { have: number; need: number }[]) => items.every(i => i.need > 0 && i.have >= i.need)

export function ProtectFirst({ p, avg, extra, reload }: { p: Portfolio; avg: Sheet; extra: number; reload: () => Promise<void> }) {
  const { route, items } = essentialsOf(p, avg, extra), [error, setError] = useState(''), [busy, setBusy] = useState(false), [ticks, setTicks] = useState(p.profile.checks)
  const done = items.filter(i => i.need > 0 && i.have >= i.need).length
  // The same monthly figure as the investment plan, so the two tabs cannot disagree.
  const monthly = route.stops.find(s => s.key === 'safe')?.amount ?? 0
  async function mark(key: string, v: boolean) {
    const next = { ...ticks, [key]: v }
    setBusy(true); setError(''); setTicks(next)
    try { await saveProfile({ checks: next }); await reload() } catch (e) { setTicks(ticks); setError(`Not saved: ${(e as Error).message}`) }
    setBusy(false)
  }
  return <>{!p.profileReady && <ProfileSetup />}<section className="card protect">
    <h2>Protect your family first</h2>
    <p>Before you grow your money, make sure one bad month cannot undo it. <b>{done} of {items.length} in place.</b></p>
    <div className="pillars">{items.map(i => { const share = i.need ? Math.min(1, i.have / i.need) : 0, ok = share >= 1
      return <div key={i.name} className={ok ? 'ok' : ''}>
        <div className="split"><b>{i.name}</b><span className={`pill ${ok ? 'good' : 'bad'}`}>{ok ? 'In place' : 'Essential'}</span></div>
        <div className="big">{short(i.have)}</div><span className="small">{i.need ? `of ${short(i.need)} · ${i.rule}` : 'Add your income and spending to see the target'}</span>
        <div className="bar"><div style={{ width: `${share * 100}%` }} /></div>
        <a className="more" href={`#/${i.to}`}>{ok ? 'Review' : i.have ? 'Close the gap' : 'Add or get covered'}</a>
      </div> })}</div>
    {monthly > 0 && <p><b>Set aside {rupees(monthly)} a month{avg.earned > 0 && ` (${Math.round(monthly / avg.earned * 100)}% of income)`}</b> towards your emergency fund. Insurance premiums depend on your age and health.</p>}
    <h2 style={{ fontSize: 15, margin: '16px 0 10px' }}>Also check</h2>
    <div className="pillars also">{CHECKS.map(([key, title, text]) => <div key={key} className={ticks[key] ? 'ok' : ''}><b>{title}</b><span className="small">{text}</span>
      <label className="small"><input type="checkbox" checked={!!ticks[key]} disabled={busy || !p.profileReady} onChange={e => void mark(key, e.target.checked)} /> Done</label></div>)}</div>
    {error && <p className="error" role="alert">{error}</p>}
  </section></>
}
