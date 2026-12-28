import type { ReactNode } from 'react'

export const NAV: [string, string, ReactNode][] = [
  ['overview', 'Overview', <path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />],
  ['equity', 'Equity', <path d="M3 17l6-6 4 4 8-8M15 7h6v6" />],
  ['mutual-funds', 'Mutual funds', <><circle cx="12" cy="12" r="9" /><path d="M12 3v9l6.5 6" /></>],
  ['property', 'Property', <path d="M4 21V9l8-6 8 6v12M4 21h16M9 21v-6h6v6M9 11h.01M15 11h.01" />],
  ['ppf', 'PPF and EPF', <path d="M3 10l9-6 9 6M5 10v8M9 10v8M15 10v8M19 10v8M3 20h18" />],
  ['bank', 'Bank accounts', <><rect x="3" y="6" width="18" height="13" rx="2" /><path d="M3 10h18M7 15h4" /></>],
  ['fixed-deposits', 'Fixed deposits', <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3M12 15v2" /></>],
  ['insurance', 'Insurance', <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />],
  ['capital-gains', 'Capital gains', <><path d="M19 5L5 19" /><circle cx="7" cy="7" r="2" /><circle cx="17" cy="17" r="2" /></>],
  ['reports', 'Reports', <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />],
  ['opportunities', 'Opportunities', <><circle cx="12" cy="12" r="9" /><path d="M15 9l-2 5-5 2 2-5z" /></>],
  ['import', 'Import statements', <path d="M12 16V4M7 9l5-5 5 5M4 20h16" />],
  ['manage', 'Delete data', <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />],
]

export const Icon = ({ name, size = 18 }: { name: string; size?: number }) =>
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{NAV.find(n => n[0] === name)?.[2]}</svg>

/** The name, with a rising line that draws itself once when the page opens. */
export const Brand = () => <div className="brand">Alphas
  <svg width="46" height="22" viewBox="0 0 46 22" fill="none" aria-hidden="true"><path d="M2 19L11 13L18 16L28 8L33 10L42 3" pathLength="1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /><circle cx="42" cy="3" r="2.6" fill="currentColor" /></svg></div>
