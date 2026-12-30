import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { booksOf, sheetOf } from './cash'
import { profileOf } from './riskProfile'
import { fullDay, localToday, rupees, short, sum, type Portfolio } from './data'
import {
  band, costToday, curveOf, dates, deleteGoal, expected, fixesFor, goalsOf, IDEAS, linkable, linkedOf, linkKey, monthlyBuys, neededSip, newPlan, POPULAR, project, reviewDue, saveGoal, settle, shareFor,
  stateOf, targetOf, where, yearsLeft, type Mode, type Plan, type Tone,
} from './goalPlan'

type Row = { key: number; id: number | null; name: string; plan: Plan; fresh?: boolean }
const STEPS = ['Name of the goal', "Today's cost", 'Link what you have', 'The gap', 'Status', 'What to fix', 'Yearly review']
const MODES: [Mode, string][] = [['total', 'One total'], ['parts', 'List the parts'], ['living', 'Monthly living costs']]
const nm = (r: Row) => r.name || 'New goal'
const inTen = (c: number) => (c > 0.95 ? 'more than 9 in 10' : c < 0.05 ? 'less than 1 in 10' : `about ${Math.round(c * 10)} in 10`)
const yearsText = (x: Plan) => { const y = yearsLeft(x), n = Math.round(y); return y < 0.95 ? `${Math.round(y * 12)} months` : `${n} ${n === 1 ? 'year' : 'years'}` }
const thisYear = () => +localToday().slice(0, 4)
const firstYear = () => thisYear() + (localToday().slice(5, 7) === '12' ? 1 : 0)
const roundStep = (most: number) => { const raw = most / 4, unit = 10 ** Math.floor(Math.log10(raw)); return [1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10].find(n => n * unit >= raw)! * unit }
const Pill = ({ s }: { s: { tone: Tone; label: string } }) => <span className={`pill ${s.tone}`}>{s.label}</span>

/** Holds what is typed until the box is left, so half-typed numbers never reach the plan. */
function Text({ value, onSet, label, note, ...rest }: { value: string; onSet: (v: string) => void; label: string; note?: ReactNode; placeholder?: string; bare?: boolean; auto?: boolean; numeric?: boolean }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const box = <input value={text} maxLength={60} placeholder={rest.placeholder} autoFocus={rest.auto} inputMode={rest.numeric ? 'decimal' : undefined} aria-label={rest.bare ? label : undefined}
    onChange={e => setText(e.target.value)} onBlur={() => { if (text !== value) onSet(text); if (rest.numeric) setText(value) }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
  return rest.bare ? box : <label className="field">{label}{box}{note && <small>{note}</small>}</label>
}
function Num({ value, onSet, min = 0, max = 1e10, money, ...rest }: { value: number; onSet: (v: number) => void; min?: number; max?: number; money?: boolean; label: string; note?: ReactNode; bare?: boolean }) {
  const shown = money ? (value ? Math.round(value).toLocaleString('en-IN') : '') : String(value)
  return <Text {...rest} numeric placeholder={money ? '0' : undefined} value={shown} onSet={t => onSet(Math.min(max, Math.max(min, Number(t.replace(/[^\d.]/g, '')) || 0)))} />
}

function GapChart({ x, have }: { x: Plan; have: number }) {
  const at = dates(x), end = at.at(-1)!, line = project(x, have, x.sip), range = band(x, have, x.sip), target = targetOf(x)
  const [on, setOn] = useState(at.length - 1)
  const i = Math.min(on, at.length - 1)
  const step = roundStep(Math.max(target, line.at(-1)!, ...range.map(r => r.strong))), top = step * 4
  const px = (k: number) => at[k] / end * 100, py = (v: number) => 100 - v / top * 100
  const path = (v: number[]) => v.map((n, k) => `${px(k)},${py(n)}`)
  const start = +localToday().slice(0, 4) + (at[1] === 12 && localToday().slice(5, 7) === '12' ? 1 : 0), year = (k: number) => (k ? start + k - 1 : thisYear())
  const ticks = at.length <= 7 ? at.map((_, k) => k) : [0, 1, 2, 3, 4].map(k => Math.round(k * (at.length - 1) / 4))
  const near = (clientX: number, box: DOMRect) => { const m = (clientX - box.left) / box.width * end; setOn(at.reduce((b, v, k) => (Math.abs(v - m) < Math.abs(at[b] - m) ? k : b), 0)) }
  const key = (e: KeyboardEvent) => { const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: at.length - 1 }[e.key]; if (to == null) return; e.preventDefault(); setOn(Math.max(0, Math.min(at.length - 1, to))) }
  return <>
    <div className="legend"><span className="key"><i style={{ background: 'var(--accent)' }} />Normal market</span><span className="key"><i style={{ background: 'var(--accent)', opacity: 0.35 }} />8 in 10 markets land here</span><span className="key"><i className="dash" />You need {short(target)}</span></div>
    <div className="chart" style={{ marginTop: 18 }}>
      <div className="yaxis">{[4, 3, 2, 1, 0].map(n => <span key={n}>{n ? short(step * n) : '₹0'}</span>)}</div>
      <div className="plot" role="slider" tabIndex={0} aria-label="Year" aria-valuemin={thisYear()} aria-valuemax={x.year} aria-valuenow={year(i)} aria-valuetext={`${i ? year(i) : 'Today'}, about ${short(line[i])}, from ${short(range[i].weak)} to ${short(range[i].strong)}`}
        onPointerMove={e => near(e.clientX, e.currentTarget.getBoundingClientRect())} onPointerDown={e => near(e.clientX, e.currentTarget.getBoundingClientRect())} onKeyDown={key}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
          {[0, 25, 50, 75, 100].map(n => <path key={n} d={`M0,${n}H100`} stroke="var(--line)" vectorEffect="non-scaling-stroke" />)}
          <path d={`M${path(range.map(r => r.strong)).join('L')}L${path(range.map(r => r.weak)).reverse().join('L')}Z`} fill="var(--accent)" fillOpacity=".2" />
          <path d={`M0,${py(target)}H100`} stroke="#FF8A1F" strokeWidth="2" strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />
          <path d={`M${path(line).join('L')}`} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="cross" style={{ left: `${px(i)}%` }} /><div className="dot" style={{ left: `${px(i)}%`, top: `${py(line[i])}%` }} />
        <div className="tip" style={{ left: `${px(i)}%`, top: `${py(line[i])}%`, transform: `translate(-${px(i)}%, ${py(line[i]) > 70 ? '-52px' : '18px'})` }}><b>{short(line[i])}</b> {i ? year(i) : 'today'}</div>
      </div>
    </div>
    <div className="ticks">{ticks.map((k, n) => <span key={n} style={{ left: `${px(k)}%`, transform: `translateX(-${px(k)}%)` }}>{k ? year(k) : 'Today'}</span>)}</div>
  </>
}

export function GoalsPage({ p, reload }: { p: Portfolio; reload: () => Promise<void> }) {
  const keys = useRef(1)
  const blank = (): Row => ({ key: keys.current++, id: null, name: '', plan: newPlan(), fresh: true })
  const [rows, setRows] = useState<Row[]>(() => { const saved = goalsOf(p).map(g => ({ key: keys.current++, id: g.id, name: g.name, plan: g.plan })); return saved.length ? saved : [blank()] })
  const [at, setAt] = useState(rows[0].key)
  const [step, setStep] = useState(rows[0].id == null ? 1 : 5)
  const [trial, setTrial] = useState<Partial<Pick<Plan, 'sip' | 'lump' | 'year'>> & { percent?: number }>({})
  const [saving, setSaving] = useState<'' | 'busy' | 'ok' | 'fail'>('')
  const [sure, setSure] = useState(false)
  const card = useRef<HTMLElement>(null), strip = useRef<HTMLDivElement>(null)

  // Changes are saved a moment after they are made, one after another.
  const latest = useRef(rows), dirty = useRef(new Set<number>()), timer = useRef(0), queue = useRef(Promise.resolve()), live = useRef(p)
  latest.current = rows; live.current = p
  const flush = () => {
    clearTimeout(timer.current)
    queue.current = queue.current.then(async () => {
      const keysNow = [...dirty.current]
      let wrote = false
      for (const key of keysNow) {
        const r = latest.current.find(v => v.key === key)
        dirty.current.delete(key)
        if (!r || !r.name) continue
        try {
          setSaving('busy')
          const id = await saveGoal(r.id, r.name, r.plan, stateOf(r.plan, linkedOf(live.current, r.plan).have).tone === 'good')
          wrote = true
          if (r.id == null) { latest.current = latest.current.map(v => (v.key === key ? { ...v, id } : v)); setRows(all => all.map(v => (v.key === key ? { ...v, id } : v))) }
        } catch { dirty.current.add(key); setSaving('fail'); return }
      }
      if (wrote) { await reload(); if (!dirty.current.size) setSaving('ok') }
    })
    return queue.current
  }
  const later = (key: number) => { dirty.current.add(key); clearTimeout(timer.current); timer.current = window.setTimeout(() => void flush(), 500) }
  useEffect(() => () => { if (dirty.current.size) void flush() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const change = (r: Row, patch: Partial<Plan>, name = r.name, fresh = r.fresh) => {
    const draft = { ...r.plan, ...patch }, plan = settle(draft, linkedOf(p, draft).have)
    setRows(all => all.map(v => (v.key === r.key ? { ...v, name, plan, fresh } : v)))
    later(r.key)
  }
  // Holdings change with every upload, so quarters of a target can be reached while the page is closed.
  useEffect(() => { for (const r of latest.current) if (r.id != null) { const plan = settle(r.plan, linkedOf(p, r.plan).have); if (JSON.stringify(plan.hit) !== JSON.stringify(r.plan.hit)) change(r, { hit: plan.hit }) } }, [p.holdings]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const q = strip.current, on = q?.querySelector<HTMLElement>('[aria-pressed=true]'); if (q && on) q.scrollLeft = on.offsetLeft - q.offsetLeft - (q.clientWidth - on.clientWidth) / 2 }, [step, at])

  const views = rows.map(r => { const link = linkedOf(p, r.plan); return { r, link, s: stateOf(r.plan, link.have) } })
  const cur = views.find(v => v.r.key === at) ?? views[0], { r, link, s } = cur, x = r.plan, have = link.have, n = yearsLeft(x)
  const set = (patch: Partial<Plan>) => change(r, patch)
  const go = (to: number, scroll = false) => { setStep(to); setTrial({}); setSure(false); if (scroll) card.current?.scrollIntoView({ behavior: 'smooth' }) }
  const open = (key: number, to = step) => { setAt(key); setStep(to); setTrial({}); setSure(false) }
  const add = () => { const empty = rows.find(v => !v.name); if (empty) return open(empty.key, 1); const b = blank(); setRows([...rows, b]); open(b.key, 1); card.current?.scrollIntoView({ behavior: 'smooth' }) }
  async function remove() {
    if (r.id != null) { clearTimeout(timer.current); dirty.current.delete(r.key); await queue.current; try { await deleteGoal(r.id) } catch { setSaving('fail'); return } }
    const left = rows.filter(v => v.key !== r.key), next = left.length ? left : [blank()]
    setRows(next); open(next[0].key, next[0].id == null ? 1 : 5)
    if (r.id != null) await reload()
  }

  const used = (k: string) => sum(rows, v => (v.key === r.key ? 0 : v.plan.links[k] ?? 0))
  const assets = linkable(p).sort((a, b) => b.value - a.value)
  const fix = s.target ? fixesFor(x, have) : null
  const named = views.filter(v => v.r.name && v.s.target), needed = (v: typeof cur) => neededSip(v.r.plan, v.link.have)
  const idle = sum(assets, h => h.value * Math.max(0, 100 - sum(rows, v => v.plan.links[linkKey(h)] ?? 0)) / 100)

  function pick(idea: string) {
    const own = rows.find(v => v !== r && v.name === idea)
    const t = POPULAR[idea] ?? IDEAS[idea]
    if (own && !t) return change(r, { infl: own.plan.infl, mode: own.plan.mode, parts: own.plan.parts.map(([a]) => [a, 0]), cover: own.plan.cover }, idea, false)
    const mode = t[2] ?? 'total', blankCost = !costToday(x)
    // A shortcut fills in a new goal. On one that already has figures it only changes the name.
    change(r, blankCost ? { infl: t[0], year: r.fresh ? thisYear() + t[1] : x.year, mode, cover: idea === 'Retirement' ? 25 : 1, parts: (t[3] ?? []).map(a => [a, 0]) } : {}, idea, r.fresh)
  }
  const chips = (names: string[]) => <div className="ranges">{names.map(t => <button key={t} aria-pressed={t === r.name} onClick={() => pick(t)}>{t}</button>)}</div>
  const needCost = <p className="empty">Add today's cost first, and this step fills itself in. <button className="textlink" onClick={() => go(2)}>Add the cost</button></p>

  function panel() {
    if (step === 1) {
      const own = [...new Set(rows.map(v => v.name))].filter(t => t && !POPULAR[t] && !IDEAS[t])
      return <>
        <div className="ask">
          <Text key={r.key} label="What do you want to achieve? Type anything" value={r.name} placeholder="For example, build a farm" onSet={t => change(r, {}, t.trim() || r.name)} />
          <Num label="Year you need the money" value={x.year} min={firstYear()} max={thisYear() + 60} onSet={v => change(r, { year: Math.round(v) }, r.name, false)} note={`${yearsText(x)} from now`} />
        </div>
        <h3 className="gh">Or start from a common goal</h3>{chips(Object.keys(POPULAR))}
        <h3 className="gh">Something different</h3>{chips(Object.keys(IDEAS))}
        {own.length > 0 && <><h3 className="gh">Your own categories</h3>{chips(own)}</>}
        <h3 className="gh">How important is it?</h3>
        <div className="ranges">{([['Must have', true], ['Good to have', false]] as const).map(([l, v]) => <button key={l} aria-pressed={x.must === v} onClick={() => set({ must: v })}>{l}</button>)}</div>
        <p className="small" style={{ marginTop: 16 }}>Must-have goals move to safer places earlier. Shortcuts only fill in a starting point, and any goal you type is kept as your own category.</p>
      </>
    }
    if (step === 2) return <>
      <p className="sub">Use today's prices. The dashboard works out what it will cost later.</p>
      <div className="ranges" role="group" aria-label="How to enter the cost">{MODES.map(([k, l]) => <button key={k} aria-pressed={x.mode === k} onClick={() => set({ mode: k, parts: k === 'parts' && !x.parts.length ? [['', x.cost]] : x.parts })}>{l}</button>)}</div>
      {x.mode === 'parts' && <div className="parts">
        {x.parts.map(([a, v], i) => <div key={i}>
          <Text bare label={`Part ${i + 1}, name`} placeholder="What is it for?" value={a} onSet={t => set({ parts: x.parts.map((q, k) => (k === i ? [t.trim(), q[1]] : q)) })} />
          <Num bare money label={`${a || `Part ${i + 1}`}, cost today in rupees`} value={v} onSet={t => set({ parts: x.parts.map((q, k) => (k === i ? [q[0], t] : q)) })} />
          <button className="btn" aria-label={`Remove ${a || 'this part'}`} onClick={() => set({ parts: x.parts.filter((_, k) => k !== i) })}>✕</button>
        </div>)}
        <button className="btn" onClick={() => set({ parts: [...x.parts, ['', 0]] })}>+ Add a part</button>
      </div>}
      <div className="pair form2">
        {x.mode === 'total' && <Num money label="Today's cost (₹)" value={x.cost} onSet={v => set({ cost: v })} />}
        {x.mode === 'living' && <><Num money label="Monthly costs today (₹)" value={x.monthly} onSet={v => set({ monthly: v })} /><Num label="For how many years" value={x.cover} min={1} max={60} onSet={v => set({ cover: v })} /></>}
        <Num label="Prices rise each year by (%)" value={x.infl} max={25} onSet={v => set({ infl: v })} note={r.name === 'Close home loan' ? 'A loan does not rise with prices, so this is 0' : 'Change this if you expect more or less'} />
      </div>
      {s.target > 0 && <div className="flow"><div><span className="small">Cost today</span><div className="big">{short(costToday(x))}</div></div><span className="arrow" aria-hidden="true">→</span><div><span className="small">You will need in {x.year}</span><div className="big hot">{short(s.target)}</div></div></div>}
      {x.mode === 'living' && x.monthly > 0 && <p className="small">{rupees(x.monthly)} a month today becomes about {rupees(Math.round(x.monthly * (1 + x.infl / 100) ** n))} a month in {x.year}. This assumes your money keeps pace with prices while you spend it.</p>}
    </>
    if (step === 3) {
      const buys = Math.round(monthlyBuys(p, link.rows) / 100) * 100, grown = link.now - link.putIn
      return <>
        <p className="sub">Choose how much of each investment belongs to this goal. The values update with every statement you upload, and the same money can't be counted in two goals.</p>
        {link.lost.length > 0 && <div className="note warn"><b className="k">Not found</b><span>{link.lost.length === 1 ? 'One linked investment is' : `${link.lost.length} linked investments are`} no longer in your holdings, so {link.lost.length === 1 ? 'it is' : 'they are'} not counted. <button className="textlink" onClick={() => set({ links: Object.fromEntries(Object.entries(x.links).filter(([k]) => !link.lost.includes(k))) })}>Remove the old {link.lost.length === 1 ? 'link' : 'links'}</button></span></div>}
        {assets.length ? <div className="scroll picks"><table className="link-t"><thead><tr><th>What you own</th><th className="r">Worth now</th><th>Share for this goal</th></tr></thead><tbody>
          {assets.map(h => {
            const k = linkKey(h), o = used(k), left = 100 - o, c = x.links[k] ?? 0
            return <tr key={k}><td><div className="name">{h.name}</div><div className="small">{where(h)}{o > 0 && ` · ${o}% in other goals`}</div></td><td className="r">{short(h.value)}</td>
              <td>{left > 0 ? <select aria-label={`Share of ${h.name} for this goal`} value={c} onChange={e => { const v = +e.target.value, links = { ...x.links }; if (v) links[k] = v; else delete links[k]; set({ links }) }}>
                {[...new Set([0, 10, 25, 50, 75, left, c])].filter(v => v <= left || v === c).sort((a, b) => a - b).map(v => <option key={v} value={v}>{v ? `${v}%, ${short(h.value * v / 100)}` : 'None'}</option>)}
              </select> : <span className="small">All used by other goals</span>}</td></tr>
          })}</tbody></table></div> : <p className="empty">Nothing to link yet. <a className="more" href="#/import">Import a statement</a> and your funds and stocks will appear here.</p>}
        <div className="flow">
          <div><span className="small">Linked to this goal</span><div className="big hot">{short(link.now)}</div></div>
          {link.putIn > 0 && <div><span className="small">{grown >= 0 ? 'Growth so far' : 'Loss so far'}</span><div className={`big ${grown >= 0 ? 'up' : 'down'}`}>{short(Math.abs(grown))}</div></div>}
          {x.lump > 0 && <div><span className="small">Lump sum still to invest</span><div className="big">{short(x.lump)}</div><button className="textlink more" onClick={() => set({ lump: 0 })}>I have invested and linked it</button></div>}
        </div>
        <div className="pair form2"><Num money label="You add each month by SIP (₹)" value={x.sip} onSet={v => set({ sip: v })} note={buys > 0 ? <>Your statements show about {rupees(buys)} a month going into these. <button className="textlink" onClick={e => { e.preventDefault(); set({ sip: buys }) }}>Use this</button></> : undefined} />
          <Num label="Raise the SIP every year by (%)" value={x.step} max={30} onSet={v => set({ step: v })} /></div>
      </>
    }
    if (!s.target || !fix) return needCost
    const range = band(x, have, x.sip).at(-1)!
    if (step === 4) return <>
      <div className="ahead" style={{ marginTop: 4 }}>
        <div><span className="small">{s.gap ? 'You will fall short by' : 'You will have extra'}</span><div className={`big ${s.gap ? 'down' : 'up'}`}>{short(s.gap || Math.max(0, s.got - s.target))}</div></div>
        <div><span className="small">You need in {x.year}</span><b>{short(s.target)}</b></div><div><span className="small">You will have, normal market</span><b>{short(s.got)}</b></div><div><span className="small">Weak to strong market</span><b>{short(range.weak)} to {short(range.strong)}</b></div>
      </div>
      <GapChart key={r.key} x={x} have={have} />
      <details className="assume"><summary>Growth rates used</summary>
        <div className="pair form2"><Num label="Shares and equity funds grow each year by (%)" value={x.eq} max={20} onSet={v => set({ eq: v })} note="Before 12.5% tax on the growth, which is taken off" /><Num label="PPF, FDs and debt funds grow each year by (%)" value={x.safe} max={12} onSet={v => set({ safe: v })} /></div>
        <p className="small" style={{ marginTop: 12 }}>The graph follows the suggested mix, which moves to safer places as the date gets closer. It tests 1,000 markets where shares swing about 20% a year. These are assumptions, not promises.</p></details>
    </>
    if (step === 5) {
      const most = shareFor(n, x.must)
      const line = (l: string, v: number, t: string, color?: string) => <div><span>{l}</span><span className="track3"><i style={{ width: `${Math.min(100, v)}%`, background: color }} /></span><b className="r">{t}</b></div>
      const reach = (v: number) => (v >= s.target * 0.9995 ? 'Reached' : `${Math.floor(v / s.target * 100)}%`)
      return <>
        <div className={`verdict ${s.tone}`}><div className="big">{s.label}</div><p>{s.gap ? `At this pace you reach ${Math.floor(s.got / s.target * 100)}% of what you need by ${x.year}.` : `At this pace you reach ${short(s.target)} by ${x.year} in a normal market.`} Your chance of reaching the full amount is <b>{inTen(s.chance)}</b>.</p></div>
        {!s.gap && s.chance < 0.7 && fix.surer > x.sip && <p className="sub">On track means a normal market gets you there. To make it about 7 to 8 in 10, raise the SIP to {rupees(fix.surer)} a month.</p>}
        <h3>In different markets</h3><div className="gains">{line('Weak market', range.weak / s.target * 100, reach(range.weak))}{line('Normal market', s.got / s.target * 100, reach(s.got))}{line('Strong market', range.strong / s.target * 100, reach(range.strong))}</div>
        <h3 style={{ marginTop: 26 }}>Is the money in the right place?</h3>
        {link.now ? <div className="gains">{line('You have in shares', link.equity, `${Math.round(link.equity)}%`)}{line(`Suggested, ${yearsText(x)} left`, most, `${Math.round(most)}%`, 'var(--past)')}</div> : <p className="empty">Link your investments in step 3 to check this.</p>}
        <p className="small" style={{ marginTop: 14 }}>Weak means only 1 market in 10 did worse, and strong that only 1 in 10 did better. Slightly behind means at least 90% of the target. The chance assumes your money follows the suggested mix.</p>
      </>
    }
    if (step === 6) {
      const t = { sip: trial.sip ?? x.sip, lump: trial.lump ?? 0, year: trial.year ?? x.year, percent: trial.percent ?? 100 }, k = t.percent / 100
      const next: Plan = { ...x, sip: t.sip, year: t.year, lump: x.lump + t.lump, cost: x.cost * k, monthly: x.monthly * k, parts: x.parts.map(([a, v]) => [a, Math.round(v * k)]) }
      const ts = stateOf(next, link.now + next.lump), off = !s.gap
      const options: [string, string, typeof trial | null][] = [
        ['Raise your SIP', `to ${rupees(fix.sip)} a month`, { sip: fix.sip }], ['Add a lump sum now', `of ${short(fix.lump)}`, { lump: fix.lump }],
        ['Move the date', fix.later ? `to ${fix.later}` : 'not enough on its own', fix.later ? { year: fix.later } : null], ['Reduce the target', `to ${short(costToday(x) * fix.percent / 100)} at today's prices`, { percent: fix.percent }],
      ]
      return <>
        <p className="sub">{s.gap ? `You are short by ${short(s.gap)}. Any one of these closes the gap on its own, or mix them below.` : 'This goal is on track. You can still make it surer, or try changes below.'}</p>
        <div className="opts">{(off ? [] : options).map(([a, b, v]) => <div className="opt" key={a}><h3>{a}</h3><p>{b}</p>{v && <button className="btn" aria-label={`Try: ${a}`} onClick={() => setTrial(v)}>Try this</button>}</div>)}
          {fix.surer > x.sip && <div className="opt"><h3>Be surer</h3><p>SIP of {rupees(fix.surer)} a month, for a chance of 7 to 8 in 10</p><button className="btn" aria-label="Try: Be surer" onClick={() => setTrial({ sip: fix.surer })}>Try this</button></div>}</div>
        <h3 style={{ marginTop: 24 }}>Your own mix</h3>
        <div className="pair form2"><Num money label="SIP each month (₹)" value={t.sip} onSet={v => setTrial({ ...trial, sip: v })} /><Num money label="Lump sum now (₹)" value={t.lump} onSet={v => setTrial({ ...trial, lump: v })} /><Num label="Year" value={t.year} min={firstYear()} max={thisYear() + 60} onSet={v => setTrial({ ...trial, year: Math.round(v) })} /><Num label="Target (% of the full plan)" value={t.percent} min={10} max={200} onSet={v => setTrial({ ...trial, percent: v })} /></div>
        <div className="flow" aria-live="polite"><div><span className="small">With this mix</span><div style={{ marginTop: 6 }}><Pill s={ts} /></div></div><div><span className="small">Chance</span><div className="big">{inTen(ts.chance).replace('about ', '')}</div></div><div><span className="small">You will have</span><div className="big">{short(ts.got)}</div></div><div><span className="small">You need</span><div className="big">{short(ts.target)}</div></div>
          <div className="tabs"><button className="btn primary" disabled={!Object.keys(trial).length} onClick={() => { set({ ...next, base: { on: localToday(), curve: curveOf(next, link.now + next.lump) } }); go(5) }}>Use this plan</button><button className="btn" disabled={!Object.keys(trial).length} onClick={() => setTrial({})}>Start again</button></div></div>
      </>
    }
    const due = reviewDue(x), today = localToday(), plan = expected(x, today), curve = curveOf(x, have), nextShare = shareFor(Math.max(0, n - 1), x.must), move = Math.max(0, link.now * (link.equity - nextShare) / 100)
    const diff = plan == null ? 0 : link.now - plan, steady = plan != null && Math.abs(diff) < Math.max(1000, plan * 0.01)
    return <>
      <p className="sub">Once a year, compare your real figures with the plan. Next review: {fullDay(due)}.</p>
      <div className="flow"><div><span className="small">Worth now</span><div className="big">{short(link.now)}</div></div>{plan != null && <><div><span className="small">The plan expected</span><div className="big">{short(plan)}</div></div><div><span className="small">Result</span><div className={`big ${steady ? '' : diff > 0 ? 'up' : 'down'}`}>{steady ? 'As planned' : `${short(Math.abs(diff))} ${diff > 0 ? 'ahead' : 'behind'}`}</div></div></>}
        <div className="tabs"><button className="btn primary" disabled={x.reviews.at(-1)?.on === today} onClick={() => set({ reviews: [...x.reviews, { on: today, have: Math.round(link.now), plan: plan == null ? null : Math.round(plan) }].slice(-40), base: { on: today, curve }, done: [] })}>{x.reviews.at(-1)?.on === today ? 'Reviewed today' : 'Save my review'}</button></div></div>
      <h3>To do at the next review</h3>
      <div className="lines"><div><span>New SIP</span><b>{n > 1 ? `${rupees(Math.round(x.sip * (1 + x.step / 100)))} a month` : 'Stop, the date has come'}</b></div><div><span>Keep in shares at most</span><b>{Math.round(nextShare)}%</b></div><div><span>Move from shares to safer places</span><b>{move > 1000 ? `about ${short(move)}` : 'Nothing to move'}</b></div></div>
      {x.reviews.length > 0 && <><h3 style={{ margin: '24px 0 10px' }}>Your record</h3><div className="scroll"><table className="ledger"><thead><tr><th>Reviewed</th><th>Plan expected</th><th>You had</th><th>Result</th></tr></thead><tbody>{[...x.reviews].reverse().map(v => <tr key={v.on}><th>{fullDay(v.on)}</th><td>{v.plan == null ? '—' : short(v.plan)}</td><td>{short(v.have)}</td><td>{v.plan == null ? '—' : v.have >= v.plan * 0.99 ? <span className="up">Met</span> : <span className="down">{short(v.plan - v.have)} short</span>}</td></tr>)}</tbody></table></div></>}
      <h3 style={{ margin: '24px 0 10px' }}>Year by year</h3>
      <div className="scroll years" tabIndex={0} role="region" aria-label="Plan for each year"><table className="ledger"><thead><tr><th>End of</th><th>Should be worth</th><th>SIP by then</th><th>In shares, at most</th></tr></thead><tbody>{curve.slice(1).map(([d, v], i) => { const m = dates(x)[i + 1]; return <tr key={d}><th>{d.slice(0, 4)}</th><td>{short(v)}</td><td>{rupees(Math.round(x.sip * (1 + x.step / 100) ** Math.floor((m - 1) / 12)))}</td><td>{Math.round(shareFor(n - m / 12, x.must))}%</td></tr> })}</tbody></table></div>
    </>
  }

  // ---------- Milestones and things to do ----------
  const miles = (() => {
    if (!s.target) return []
    const curve = curveOf(x, have), out: { when: number; tag: string; title: string; text: string; cls: string }[] = []
    for (const q of [25, 50, 75, 100]) {
      const amount = s.target * q / 100, title = q === 100 ? 'Goal reached' : `${q}% of the way`, i = curve.findIndex(([, v]) => v >= amount * 0.9995)
      if (link.now >= amount) out.push({ when: 0, tag: 'Done', title, text: `${short(amount)}${x.hit[q] ? `, reached by ${fullDay(x.hit[q])}` : ''}`, cls: 'done' })
      else if (i < 0) out.push({ when: 9999, tag: 'Not yet', title, text: `${short(amount)}, not reached on this plan`, cls: 'miss' })
      else out.push({ when: +curve[i][0].slice(0, 4), tag: curve[i][0].slice(0, 4), title, text: short(amount), cls: '' })
    }
    for (const [k, title] of [[10, 'Start moving shares to safer places'], [5, 'Most of it should now be in safer places'], [1, 'Keep it all in safe places, ready to use']] as const) if (n > k) out.push({ when: x.year - k, tag: String(x.year - k), title, text: `At most ${Math.round(shareFor(k, x.must))}% in shares`, cls: 'safe' })
    return out.sort((a, b) => a.when - b.when)
  })()
  const todo: [string, string, number][] = []
  if (!r.name) todo.push(['name', 'Give the goal a name', 1])
  if (!s.target) todo.push(['cost', "Enter today's cost", 2])
  else {
    const most = shareFor(n, x.must)
    if (!link.rows.length) todo.push(['link', 'Link investments you already have', 3])
    if (link.lost.length) todo.push(['lost', 'Check a linked investment that is no longer in your holdings', 3])
    if (x.lump) todo.push(['lump', `Invest the ${short(x.lump)} you planned, then link it`, 3])
    if (s.gap && fix) todo.push([`sip${fix.sip}`, x.sip ? `Raise your SIP from ${rupees(x.sip)} to ${rupees(fix.sip)} a month, or pick another fix` : `Start a SIP of ${rupees(fix.sip)} a month, or pick another fix`, 6])
    if (link.equity > most + 5) todo.push(['mix', `Move about ${short(link.now * (link.equity - most) / 100)} from shares to safer places`, 5])
    if (link.now && link.equity < most - 10 && n >= 10) todo.push(['more', `Put new SIPs in equity mutual funds. You have ${Math.round(link.equity)}% in shares and can go up to ${Math.round(most)}%`, 5])
    for (const v of link.rows) if (v.h.asset_class === 'stock' && v.value > link.now * 0.15) todo.push([`one${linkKey(v.h)}`, `Depend less on ${v.h.name}. It is ${Math.round(v.value / link.now * 100)}% of this goal`, 3])
    todo.push(['review', `Review this goal on ${fullDay(reviewDue(x))}`, 7])
  }

  const ok = named.filter(v => v.s.tone === 'good').length, equityOf = (v: typeof cur) => needed(v) * shareFor(yearsLeft(v.r.plan), v.r.plan.must) / 100
  const order = [...named].sort((a, b) => Number(b.r.plan.must) - Number(a.r.plan.must) || a.r.plan.year - b.r.plan.year)
  const kpi = (l: string, v: string, t: string, first = false) => <div className={`kpi${first ? ' first' : ''}`}><div><div>{l}</div><div className="big">{v}</div><div>{t}</div></div></div>
  const books = p.flows.length ? booksOf(p.flows) : null, sheet = books && sheetOf(books, books.full), spare = sheet && sheet.earned > 0 ? sheet.earned - sheet.spent : null
  const profile = profileOf(p.profile.risk)
  const sample = p.holdings.some(h => h.is_sample)
  return <>
    {sample && <div className="note warn"><b className="k">Sample data</b><span>The sample portfolio is showing. Saving your first goal removes it, and only your own investments can be linked.</span></div>}
    {named.length > 0 && <div className="kpis">
      {kpi('Goals on track', `${ok} of ${named.length}`, named.length === ok ? 'All going well' : `${named.length - ok} ${named.length - ok === 1 ? 'needs' : 'need'} attention`, true)}
      {kpi('Already set aside', short(sum(named, v => v.link.now)), idle > 1000 ? `${short(idle)} not linked to a goal` : 'Linked to your goals')}
      {kpi('You invest each month', rupees(sum(named, v => v.r.plan.sip)), 'Across all goals')}
      {kpi('To reach every goal', rupees(sum(named, needed)), 'Needed each month')}
    </div>}
    {(rows.length > 1 || rows[0].id != null) && <>
      <div className="split"><h2>Your goals</h2><button className="btn primary" onClick={add}>+ Add a goal</button></div>
      <div className="goals">{views.map(v => <button className="goal" key={v.r.key} aria-pressed={v.r.key === r.key} onClick={() => open(v.r.key)}>
        <span className="split"><b>{nm(v.r)}</b><Pill s={v.s} /></span><span className="small">{v.r.plan.year}{v.s.target > 0 && ` · needs ${short(v.s.target)}`}</span>
        <span className="bar"><span style={{ width: `${v.s.target ? Math.min(100, v.link.now / v.s.target * 100) : 0}%` }} /></span>
        <span className="small">{v.s.target ? `${Math.min(100, Math.floor(v.link.now / v.s.target * 100))}% saved · chance ${inTen(v.s.chance).replace('about ', '')}` : 'Not costed yet'}</span></button>)}</div></>}

    <section className="card" ref={card} style={{ scrollMarginTop: 20 }}>
      <div className="split"><h2>{nm(r)}{r.name && `, ${x.year}`}</h2><span className="tabs" style={{ alignItems: 'center' }}><span className="small" role="status">{saving === 'busy' ? 'Saving…' : saving === 'ok' ? 'Saved' : ''}</span>{saving === 'fail' && <span className="error" role="alert">Not saved. <button className="textlink" onClick={() => { dirty.current.add(r.key); void flush() }}>Try again</button></span>}{r.name && <Pill s={s} />}</span></div>
      <div className="steps" ref={strip} role="group" aria-label="Steps">{STEPS.map((t, i) => <button key={t} aria-pressed={step === i + 1} onClick={() => go(i + 1)}><i>{i + 1}</i><span>{t}</span></button>)}</div>
      <div className="panel"><h2 className="ph">{step}. {STEPS[step - 1]}</h2>{panel()}</div>
      <div className="split foot">{step > 1 ? <button className="btn" onClick={() => go(step - 1, true)}>Back</button> : rows.length > 1 || r.id != null ? (sure ? <span className="tabs"><button className="btn danger solid" onClick={() => void remove()}>Yes, delete this goal</button><button className="btn" onClick={() => setSure(false)}>Keep it</button></span> : <button className="btn danger" onClick={() => setSure(true)}>Delete goal</button>) : <span />}
        {step < 7 && <button className="btn primary" disabled={step === 1 && !r.name} onClick={() => go(step + 1, true)}>Next: {STEPS[step]}</button>}</div>
    </section>

    <div className="cols">
      <section className="card half"><h2>Milestones</h2><p className="sub">{nm(r)}, if you follow the current plan in a normal market</p>
        {miles.length ? <ol className="miles">{miles.map(m => <li key={m.title} className={m.cls}><b>{m.tag}</b><div><div className="name">{m.title}</div><div className="small">{m.text}</div></div></li>)}</ol> : <p className="empty">They appear once the goal has a cost.</p>}</section>
      <section className="card side"><h2>Things to do</h2><p className="sub">For {r.name || 'this goal'}. Tick them off as you go</p>
        {todo.map(([k, l, to]) => <div className={`todo${x.done.includes(k) ? ' ticked' : ''}`} key={k}><label><input type="checkbox" checked={x.done.includes(k)} onChange={e => set({ done: e.target.checked ? [...x.done, k] : x.done.filter(v => v !== k) })} /><span>{l}</span></label><button className="textlink" aria-label={`Open: ${l}`} onClick={() => go(to, true)}>Open</button></div>)}</section>
    </div>

    {named.length > 0 && <section className="card"><h2>Where each month's money should go</h2><p className="sub">Must-have goals first, then by date. If you can't fund everything, start from the top.{profile && <> Equity follows your {profile.name} <a className="more" href="#/risk">risk profile</a>.</>}{spare != null && <> Your income leaves about {rupees(Math.max(0, Math.round(spare)))} a month after spending. <a className="more" href="#/expenses">See expenses</a></>}</p>
      <div className="scroll"><table className="ledger"><thead><tr><th>Goal</th><th>You invest now</th><th>Needed</th><th>Into equity funds</th><th>Into PPF, FDs, debt funds</th></tr></thead>
        <tbody>{order.map(v => <tr key={v.r.key}><th>{v.r.name}<div className="small">{v.r.plan.must ? 'Must have' : 'Good to have'} · {v.r.plan.year}</div></th><td>{rupees(v.r.plan.sip)}</td><td>{rupees(needed(v))}</td><td>{rupees(Math.round(equityOf(v) / 100) * 100)}</td><td>{rupees(needed(v) - Math.round(equityOf(v) / 100) * 100)}</td></tr>)}</tbody>
        <tfoot><tr><th>Total</th><td>{rupees(sum(order, v => v.r.plan.sip))}</td><td>{rupees(sum(order, needed))}</td><td>{rupees(sum(order, v => Math.round(equityOf(v) / 100) * 100))}</td><td>{rupees(sum(order, v => needed(v) - Math.round(equityOf(v) / 100) * 100))}</td></tr></tfoot></table></div></section>}
    <p className="small">A planning tool, not professional advice. It suggests a type of investment, not which fund or share to buy.</p>
  </>
}
