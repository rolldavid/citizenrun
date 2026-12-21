import type { StatutePayRow } from './schema.ts';

export const KS_BRIEF =
  'https://klrd.gov/2026/12/18/briefing-book-2027-state-employee-compensation-and-benefits/';
export const KS_JUDICIARY = 'https://www.ksrevisor.gov/statutes/chapters/ch75/075_031_0020n.html';

// KLRD's dollar figures for magistrates and ordinary appeals judges match
// K.S.A. 75-3120n, although its descriptions of the percentages do not.
// Require the two separate grounded sources and use the older check time.
// The amounts are the whole dollars KLRD reports, never a payroll estimate.
export function kansasJudicialCheck(
  row: StatutePayRow,
  entries: readonly StatutePayRow[],
): string | null {
  const law = row.grounded.pay;
  const pay = row.pay;
  if (
    row.state !== 'KS' ||
    law?.grounded !== true ||
    pay?.source_url !== KS_JUDICIARY ||
    pay.kind !== 'salary' ||
    pay.period !== 'year' ||
    !pay.citation.includes(KS_BRIEF)
  )
    return null;
  const bases = entries.filter((r) => r.state === 'KS' && r.key === 'district-judge');
  const base = bases[0];
  const mark = base?.grounded.pay;
  if (
    bases.length !== 1 ||
    !base ||
    mark?.grounded !== true ||
    base.pay?.source_url !== KS_BRIEF ||
    base.pay.kind !== 'salary' ||
    base.pay.period !== 'year' ||
    base.pay.amount_cents !== 18_742_500 ||
    !base.pay.quote.endsWith('($187,425);')
  )
    return null;

  if (row.key === 'district-magistrate' || row.key === 'greeley-magistrate') {
    if (
      !pay.quote.startsWith('(2) a district magistrate judge ') ||
      !pay.quote.includes("55% of a district judge's salary") ||
      pay.amount_cents !== 10_308_400
    )
      return null;
  } else if (row.key === 'court-of-appeals-judge') {
    if (
      !pay.quote.startsWith('(4) a judge of the court of appeals who is not chief judge ') ||
      !pay.quote.includes("110% of a district judge's salary") ||
      pay.amount_cents !== 20_616_800
    )
      return null;
  } else return null;
  return mark.checked_at < law.checked_at ? mark.checked_at : law.checked_at;
}
