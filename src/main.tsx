import { StrictMode, useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Session } from '@supabase/supabase-js'
import { asOf, day, fullDay, fyLabel, fyOf, growDeposits, loadPortfolio, supabase, type Portfolio } from './data'
import { CapitalGains, ImportPage, Opportunities, Overview, Reports } from './pages'
import { InsurancePage, PpfPage } from './accounts'
import { BankPage, DepositsPage } from './bank'
import { CashPage, InvestPage } from './cashPage'
import { setEquityCap } from './goalPlan'
import { GoalsPage } from './goals'
import { joinFolios } from './history'
import { HoldingDetail, HoldingsPage } from './holdings'
import { PropertyDetail, propertyLine, PropertyPage } from './property'
import { propertyOf } from './propertyData'
import { ManagePage } from './manage'
import { RiskPage } from './risk'
import { profileOf } from './riskProfile'
import { Brand, GROUPS, Icon, NAV } from './icons'
import './styles.css'

const PAGES: Record<string, { title: string; sub: string; view: (p: Portfolio, reload: () => Promise<void>) => ReactNode }> = {
  'overview': { title: 'Wealth overview', sub: 'Equity, mutual funds, property, bank, FDs, PPF and insurance in one place.', view: p => <Overview p={p} /> },
  'expenses': { title: 'Income and expenses', sub: 'What comes in, what goes out, and what is left to invest.', view: (p, reload) => <CashPage p={p} reload={reload} /> },
  'risk': { title: 'Risk profile', sub: 'Five questions that set how much of your money may go into equity.', view: (p, reload) => <RiskPage p={p} reload={reload} /> },
  'invest': { title: 'Where to invest', sub: 'Protect your family first, then your goals, then the long term.', view: (p, reload) => <InvestPage p={p} reload={reload} /> },
  'goals': { title: 'Goals', sub: 'What you are saving for, how far you have come and what to do next.', view: (p, reload) => <GoalsPage p={p} reload={reload} /> },
  'equity': { title: 'Equity', sub: 'Every stock you hold. Tap one for its full history.', view: p => <HoldingsPage key="stock" p={p} cls="stock" /> },
  'mutual-funds': { title: 'Mutual funds', sub: 'Every fund you hold. Tap one for each instalment.', view: p => <HoldingsPage key="mutual_fund" p={p} cls="mutual_fund" /> },
  'property': { title: 'Property', sub: 'What each property cost you, and what it is worth at the latest rate.', view: (p, reload) => <PropertyPage p={p} reload={reload} /> },
  'ppf': { title: 'PPF and EPF', sub: 'Add each account from its passbook, and update the balance when it changes.', view: (p, reload) => <PpfPage p={p} reload={reload} /> },
  'bank': { title: 'Bank accounts', sub: 'Your balance in each bank, and cash in hand.', view: (p, reload) => <BankPage p={p} reload={reload} /> },
  'fixed-deposits': { title: 'Fixed deposits', sub: 'What each FD is worth today, and when it matures.', view: (p, reload) => <DepositsPage p={p} reload={reload} /> },
  'insurance': { title: 'Insurance', sub: 'Keep your life, health and other policies in one place.', view: (p, reload) => <InsurancePage p={p} reload={reload} /> },
  'capital-gains': { title: 'Capital gains', sub: 'Realised and unrealised gains, tax estimate and ways to lower it.', view: p => <CapitalGains p={p} /> },
  'reports': { title: 'Reports', sub: 'Monthly, quarterly and yearly comparison of what you put in and what it became.', view: p => <Reports p={p} /> },
  'opportunities': { title: 'New opportunities', sub: 'Other ways to build wealth, with what each needs and what can go wrong.', view: p => <Opportunities p={p} /> },
  'import': { title: 'Import statements', sub: 'Files from ICICI Direct and Groww refresh the dashboard.', view: (p, reload) => <ImportPage p={p} reload={reload} /> },
  'manage': { title: 'Delete data', sub: 'Remove a statement you uploaded by mistake, or single entries you do not need.', view: (p, reload) => <ManagePage p={p} reload={reload} /> },
}

const readRoute = () => location.hash.replace(/^#\/?/, '') || 'overview'

function Shell() {
  const [route, setRoute] = useState(readRoute)
  const [menu, setMenu] = useState(false)
  const [stored, setPortfolio] = useState<Portfolio | null>(null)
  const portfolio = useMemo(() => { setEquityCap(profileOf(stored?.profile.risk ?? null)?.equity ?? null); return stored && joinFolios(stored) }, [stored])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const reload = useCallback(async () => {
    try {
      const p = await loadPortfolio()
      setPortfolio(p); setError('')
      // Fixed deposits earn interest daily. If saving that fails, yesterday's value is still a fair figure to show.
      if (await growDeposits(p).catch(() => false)) setPortfolio(await loadPortfolio())
    } catch (e) { setError((e as Error).message) }
  }, [])
  useEffect(() => { void reload() }, [reload])
  useEffect(() => {
    const f = () => setRoute(readRoute())
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])

  const [first, section] = route.split('/')
  const pageId = first in PAGES ? first : 'overview'
  const ready = portfolio !== null
  useEffect(() => {
    if (!ready) return
    const el = section && document.getElementById(section)
    if (el) el.scrollIntoView({ behavior: 'smooth' })
    else scrollTo(0, 0)
  }, [pageId, section, ready])

  if (!stored || !portfolio) {
    return <div className="center">{error
      ? <div className="card login"><h2>Could not load your data</h2><p className="error">{error}</p><button className="btn" onClick={() => void reload()}>Try again</button></div>
      : <p>Loading your portfolio…</p>}</div>
  }

  const page = PAGES[pageId]
  const cls = pageId === 'equity' ? 'stock' : pageId === 'mutual-funds' ? 'mutual_fund' : null
  const home = pageId === 'property' && section ? portfolio.holdings.find(h => String(h.id) === section && propertyOf(h)) : undefined
  const item = cls && section ? portfolio.holdings.find(h => h.asset_class === cls && (h.folios ?? [h]).some(f => String(f.id) === section)) : undefined
  const empty = !portfolio.holdings.length && !portfolio.sales.length && !portfolio.policies.length
  const sample = [...portfolio.holdings, ...portfolio.sales, ...portfolio.policies].some(r => r.is_sample)
  const latest = new Map<string, string>()
  for (const i of portfolio.imports) if (!latest.has(i.source)) latest.set(i.source, i.imported_on)
  const date = asOf(portfolio)

  async function run(fn: 'load_sample_data' | 'clear_sample_data') {
    setBusy(true)
    const { error } = await supabase!.rpc(fn)
    await reload()
    if (error) setError(error.message)
    setBusy(false)
  }

  async function logOut() {
    setBusy(true)
    // This device only: signing out everywhere would also end the session on the phone.
    const { error } = await supabase!.auth.signOut({ scope: 'local' })
    if (error) { setError('Could not log out. Check your internet connection and try again.'); setBusy(false) }
  }

  return (
    <div className="app">
      <nav aria-label="Main" className={menu ? 'open' : ''}>
        <Brand />
        <button className="btn menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? 'Close' : 'Menu'}</button>
        {GROUPS.map(([group, ids]) => <div className="group" key={group}><span>{group}</span>{ids.map(to => (
          <a key={to} href={`#/${to}`} aria-current={pageId === to ? 'page' : undefined} onClick={() => setMenu(false)}>
            <Icon name={to} />{NAV.find(n => n[0] === to)![1]}
          </a>
        ))}</div>)}
        <div className="fill" />
        <div className="importbox">
          <h2>Statement imports</h2>
          <div>{latest.size ? [...latest].map(([s, d]) => <span key={s}>{s} · {day(d)}<br /></span>) : 'Nothing imported yet'}</div>
          {sample && <p>Sample data. Your first import or entry replaces it.</p>}
        </div>
        {sample && <button className="link" disabled={busy} onClick={() => void run('clear_sample_data')}>Clear sample data</button>}
      </nav>
      <main>
        <header>
          <div><h1>{(home ?? item)?.name ?? page.title}</h1><p>{home ? propertyLine(propertyOf(home)!) : item ? [item.code, item.account, item.units != null && `${item.units.toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${cls === 'stock' ? 'shares' : 'units'}`].filter(Boolean).join(' · ') : page.sub}</p></div>
          <div className="corner">
            <div className="asof">As of {fullDay(date)} · {fyLabel(fyOf(date))}</div>
            <button className="btn logout" disabled={busy} onClick={() => void logOut()}><Icon name="logout" />Log out</button>
          </div>
        </header>
        {error && <p className="error" role="alert">{error}</p>}
        {empty && !['import', 'manage', 'opportunities', 'ppf', 'property', 'bank', 'fixed-deposits', 'insurance', 'equity', 'mutual-funds', 'goals', 'expenses', 'risk', 'invest'].includes(pageId)
          ? <section className="card stack">
              <h2>No holdings yet</h2>
              <p>Import a statement to see your own numbers, or load the sample portfolio to look around first.</p>
              <div className="tabs">
                <a className="btn primary" href="#/import">Import statements</a>
                <a className="btn" href="#/ppf">Add PPF or EPF</a>
                <a className="btn" href="#/insurance">Add insurance</a>
                <button className="btn" disabled={busy} onClick={() => void run('load_sample_data')}>Load sample portfolio</button>
              </div>
            </section>
          : home ? <PropertyDetail key={home.id} p={portfolio} h={home} reload={reload} /> : item ? <HoldingDetail key={item.id} p={portfolio} h={item} /> : page.view(pageId === 'manage' ? stored : portfolio, reload)}
      </main>
    </div>
  )
}

function Login() {
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState('')

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const email = String(form.get('email')), password = String(form.get('password'))
    setBusy(true); setError(''); setSent('')
    if (mode === 'in') {
      const { error } = await supabase!.auth.signInWithPassword({ email, password })
      if (error) setError(error.message)
    } else {
      const { data, error } = await supabase!.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } })
      if (error) setError(error.message)
      else if (!data.session) setSent('Check your email for a link to confirm your account, then sign in.')
    }
    setBusy(false)
  }

  return (
    <div className="center">
      <form className="card login" onSubmit={submit}>
        <Brand />
        <h2>{mode === 'in' ? 'Sign in' : 'Create your account'}</h2>
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={8} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        {sent && <p className="ok" role="status">{sent}</p>}
        <button className="btn primary" disabled={busy}>{mode === 'in' ? 'Sign in' : 'Create account'}</button>
        <button type="button" className="link" style={{ padding: 0 }} onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setError(''); setSent('') }}>
          {mode === 'in' ? 'New here? Create an account' : 'Already have an account? Sign in'}
        </button>
      </form>
    </div>
  )
}

function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  useEffect(() => {
    if (!supabase) return
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])
  if (!supabase) {
    return <div className="center"><div className="card login"><h2>Backend not connected</h2>
      <p>Link this project to Supabase, or set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY, then redeploy.</p></div></div>
  }
  if (session === undefined) return <div className="center"><p>Loading…</p></div>
  return session ? <Shell key={session.user.id} /> : <Login />
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
