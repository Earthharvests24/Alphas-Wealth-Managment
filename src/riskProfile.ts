export const QUESTIONS: [string, string[]][] = [
  ['When will you need most of this money?', ['Within 3 years', 'In 3 to 7 years', 'After 7 years']],
  ['If your investments fell 20% in a month, you would', ['Sell to stop the loss', 'Wait it out', 'Invest more']],
  ['How steady is your income?', ['It varies a lot', 'Mostly steady', 'Very steady']],
  ['How many months of expenses do you keep aside?', ['Less than 3', '3 to 6', 'More than 6']],
  ['What matters most to you?', ['Not losing money', 'A balance of both', 'Highest growth']],
]
const PROFILES = [{ name: 'Conservative', equity: 30 }, { name: 'Balanced', equity: 50 }, { name: 'Growth', equity: 70 }]

/** Null until every question is answered. Money needed soon, or a wish not to lose any, stays cautious whatever the total. */
export function profileOf(a: number[] | null) {
  if (!a || a.length !== QUESTIONS.length || a.some(v => v < 0 || v > 2)) return null
  const score = a.reduce((t, v) => t + v, 0)
  return PROFILES[a[0] === 0 || a[4] === 0 || score <= 3 ? 0 : score <= 7 ? 1 : 2]
}
