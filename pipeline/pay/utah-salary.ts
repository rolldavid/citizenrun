import type { StatutePayRow } from './schema.ts';

export const UT_BUDGET = 'https://le.utah.gov/Session/2026/bills/enrolled/SB0008.pdf#page=52';
export const UT_JUDGES = 'https://le.utah.gov/xcode/Title67/Chapter8/C67-8-S2_2026031320260313.pdf';

const schedule = new Map([
  [
    'juvenile-court',
    { percent: 100, office: 'juvenile court judge', pattern: '^juvenile-court-judge-[1-8]$' },
  ],
  [
    'business-and-chancery-court',
    {
      percent: 100,
      office: 'Business and Chancery Court judge',
      pattern: '^business-and-chancery-court-judge$',
    },
  ],
  [
    'court-of-appeals',
    { percent: 105, office: 'Court of Appeals judge', pattern: '^court-of-appeals-judge$' },
  ],
]);

// S.B. 8, item 175, rounds the derived annual amount to the nearest $50.
// Do not choose a tie direction (110% for Supreme Court yields exactly $247,225).
export function roundedUtahCents(baseCents: number, percent: number): number | null {
  const numerator = baseCents * percent;
  const divisor = 100 * 5000;
  if (!Number.isSafeInteger(numerator) || numerator <= 0 || numerator % divisor === divisor / 2)
    return null;
  return Math.round(numerator / divisor) * 5000;
}

function checkedDistrictBase(row: StatutePayRow): string | null {
  const pay = row.pay,
    mark = row.grounded.pay;
  return row.state === 'UT' &&
    row.key === 'district-court' &&
    mark?.grounded &&
    row.applies_to.jurisdiction_kind === 'state' &&
    row.applies_to.template_key_pattern === '^district-court-judge-[1-8]$' &&
    row.office_types.length === 1 &&
    row.office_types[0] === 'trial-judge' &&
    pay?.kind === 'salary' &&
    pay.period === 'year' &&
    pay.source_url === UT_BUDGET &&
    pay.amount_cents === 22_475_000 &&
    pay.quote.includes('July 1, 2026, 1740 and ending June 30, 2027, shall be $224,750.') &&
    pay.quote.endsWith('UCA Title 67 Chapter 8 Section 2 and rounded to the 1744 nearest $50.')
    ? mark.checked_at
    : null;
}

/** A formula alone never establishes dollars. Keep the older verification date. */
export function utahCourtCheck(
  row: StatutePayRow,
  entries: readonly StatutePayRow[],
): string | null {
  if (row.state !== 'UT') return null;
  const bases = entries.filter((r) => r.state === 'UT' && r.key === 'district-court');
  const base = bases[0];
  if (bases.length !== 1 || !base?.pay) return null;
  const date = checkedDistrictBase(base);
  if (!date || row === base) return date;
  const pay = row.pay,
    mark = row.grounded.pay;
  const role = schedule.get(row.key);
  if (
    !role ||
    !mark?.grounded ||
    row.applies_to.jurisdiction_kind !== 'state' ||
    row.applies_to.template_key_pattern !== role.pattern ||
    row.office_types.length !== 1 ||
    row.office_types[0] !==
      (row.key === 'court-of-appeals' ? 'state-appellate-judge' : 'trial-judge') ||
    pay?.kind !== 'salary' ||
    pay.period !== 'year' ||
    pay.source_url !== UT_JUDGES ||
    !pay.citation.includes(UT_BUDGET) ||
    !pay.quote.includes('percentage of the salary for a district court judge:') ||
    !pay.quote.includes(String(role.percent) + '% for a ' + role.office) ||
    roundedUtahCents(base.pay.amount_cents, role.percent) !== pay.amount_cents
  )
    return null;
  return date < mark.checked_at ? date : mark.checked_at;
}
