import { check, clearSample, documentFolder, documents, localToday, restateToday, supabase, type Holding, type Portfolio } from './data'

export const PROPERTY_TYPES = ['Apartment', 'House or villa', 'Land', 'Warehouse', 'Shop or office', 'Other property']
/** Square feet in each unit, to convert an area read from a paper. */
export const UNITS: Record<string, number> = { 'sq ft': 1, 'sq yd': 9, 'sq m': 10.7639, guntha: 1089, acre: 43560 }
export type Paper = { kind: string; read: string; added: string; file: string | null }
export type Source = 'price' | 'stamp' | 'reg' | 'loan'
export type Property = {
  type: string; place: string; area: number; unit: string; share: number
  stamp: number; reg: number; other: number; rent: number
  hasLoan: boolean; lender: string; taken: number; irate: number; loan: number
  /** Rate per unit on each date. The first is the purchase. */
  rates: [string, number][]
  papers: Paper[]
  /** Figures that came from a paper, and which one. */
  from: Partial<Record<Source, string>>
}

/**
 * A property is a holding of class "other" whose account text is "Property " and its details as JSON. Its value is
 * your share after the loan, which is what counts in net worth, and invested is what you paid with costs.
 */
export function propertyOf(h: Holding): Property | null {
  if (h.asset_class !== 'other' || !h.account.startsWith('Property {')) return null
  try { return JSON.parse(h.account.slice(9)) as Property } catch { return null }
}
export type Owned = { h: Holding; x: Property; c: Worth }
export const propertiesOf = (p: Portfolio): Owned[] => p.holdings.flatMap(h => { const x = propertyOf(h); return x ? [{ h, x, c: worthOf(x) }] : [] })

const yearsSince = (iso: string) => (Date.parse(localToday()) - Date.parse(iso)) / 31557600000
export type Worth = ReturnType<typeof worthOf>
export function worthOf(x: Property) {
  const [on, r1] = x.rates.at(-1)!, r0 = x.rates[0][1], part = x.share / 100
  const price = x.area * r0 * part, costs = x.stamp + x.reg + x.other, paid = price + costs, worth = x.area * r1 * part
  const loan = x.hasLoan ? x.loan : 0, held = yearsSince(x.rates[0][0])
  return {
    r0, r1, on, price, costs, paid, worth, loan, gain: worth - paid, ret: paid ? (worth / paid - 1) * 100 : 0,
    perYear: paid && held >= 1 ? ((worth / paid) ** (1 / held) - 1) * 100 : null, net: worth - loan, old: yearsSince(on) > 0.5,
  }
}
export const propertyName = (x: Property) => `${x.type}, ${x.place.split(',')[0].trim()}`

export async function saveProperty(id: number | null, x: Property): Promise<number> {
  await clearSample()
  const c = worthOf(x), t = supabase!.from('holdings')
  // The table does not take negative values, so a property worth less than its loan counts as zero.
  const row = { name: propertyName(x), asset_class: 'other', account: 'Property ' + JSON.stringify(x), invested: Math.round(c.paid * 100) / 100, value: Math.max(0, Math.round(c.net * 100) / 100) }
  const saved = await (id == null ? t.insert(row) : t.update(row).eq('id', id)).select('id').single()
  check(saved)
  await restateToday()
  return saved.data!.id
}

export async function savePaper(id: number, kind: string, file: File): Promise<string> {
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/jpeg' ? 'jpg' : 'pdf'
  const name = `property-${id}/${kind.toLowerCase().replace(/[^a-z]+/g, '-')}-${Date.now()}.${ext}`
  const { error } = await documents().upload(`${await documentFolder()}/${name}`, file, { contentType: file.type || 'application/pdf' })
  if (error) {
    throw new Error(/bucket|row-level/i.test(error.message) ? 'document storage is not set up yet. Run the setup in Supabase, then upload it again.'
      : /mime|size|exceed/i.test(error.message) ? 'document storage does not accept this file yet. Run the latest setup in Supabase, then upload it again.' : error.message)
  }
  return name
}
export async function paperLink(name: string) {
  const { data, error } = await documents().createSignedUrl(`${await documentFolder()}/${name}`, 300)
  check({ error })
  return data!.signedUrl
}
export async function removePapers(papers: Paper[]) {
  const files = papers.flatMap(q => q.file ?? [])
  if (!files.length) return
  const folder = await documentFolder()
  check(await documents().remove(files.map(f => `${folder}/${f}`)))
}
export async function deleteProperties(rows: Owned[]) {
  await removePapers(rows.flatMap(r => r.x.papers))
  check(await supabase!.from('holdings').delete().in('id', rows.map(r => r.h.id)))
  await restateToday()
}
