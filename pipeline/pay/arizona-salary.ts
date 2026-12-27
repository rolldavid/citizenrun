// Arizona JLBC, FY 2027 Appropriations Report p. 426. Each row runs
// from January 2024 through January 2027. No projections beyond the table.
import type { StatutePayRow } from './schema.ts';

export const ARIZONA_PAY = 'https://www.azjlbc.gov/27AR/425.pdf';
export const ARIZONA_JP_STATUTE = 'https://www.azleg.gov/ars/22/00125.htm';

export const ARIZONA_COLUMNS = 'Jan. 1, 2024 1/ Jan. 1, 2025 Jan. 1, 2026 Jan. 1, 2027';

const JP_MIN_PERCENT = 25;
const JP_MAX_PERCENT = 70;
const JP_2026_SUPERIOR_CENTS = 20_000_000;
const JP_2026_MIN_CENTS = 5_000_000;
const JP_2026_MAX_CENTS = 14_000_000;

const rows = new Map<string, readonly [string, string]>([
  ['Governor', ['governor', 'az-governor']],
  ['Secretary of State', ['secretary-of-state', 'az-secretary-of-state']],
  ['Treasurer', ['state-treasurer', 'az-state-treasurer']],
  ['Attorney General', ['attorney-general', 'az-attorney-general']],
  ['Superintendent of Public Instruction', ['state-education-board', 'az-superintendent']],
  ['Corporation Commissioners', ['utility-commission', 'az-commissioner']],
  ['Mine Inspector', ['statewide-executive-other', 'az-mine-inspector']],
  ['Other Supreme Court Justices', ['state-appellate-judge', 'az-regular-justice']],
  ['Appellate Judges', ['state-appellate-judge', 'az-appeals-judge']],
  ['Superior Court Judges', ['trial-judge', 'az-superior-judge']],
]);

export function arizonaSalary(
  quote: string | null | undefined,
  today: string,
  type?: string,
  key?: string,
): number | null {
  if (!quote || today < '2026-01-01' || today > '2027-12-31') return null;
  const [label, ...values] = quote.split(' $');
  if (!label || values.length !== 4 || !values.every((value) => /^\d{2,3},\d{3}$/.test(value)))
    return null;
  if (label === 'Legislators') {
    if (key !== undefined || (type !== 'state-house' && type !== 'state-senate')) return null;
  } else {
    const row = rows.get(label);
    if (!row || row[0] !== type || (key !== undefined && key !== row[1])) return null;
  }
  const value = values[today < '2027-01-01' ? 2 : 3];
  return value === undefined ? null : Number(value.replace(',', '')) * 100;
}

function hasJpScheduleQuote(quote: string | null | undefined): boolean {
  return (
    quote !== null &&
    quote !== undefined &&
    quote.includes('percentage of the salary of a superior court judge') &&
    quote.includes('seventy percent') &&
    quote.includes('twenty-five percent')
  );
}

/**
 * A.R.S. § 22-125(D) sets a justice of the peace's salary at 25% to 70% of a Superior Court judge's
 * salary based on annual judicial productivity credits. Both the statute and the JLBC Superior
 * Court judge column must be grounded; keep the older check time of the two proofs.
 */
export function arizonaJpBounds(
  row: StatutePayRow,
  entries: readonly StatutePayRow[],
  today: string,
): {
  readonly min_cents: number;
  readonly max_cents: number;
  readonly minCheckedAt: string;
  readonly maxCheckedAt: string;
  readonly year: string;
} | null {
  if (today < '2026-01-01' || today > '2027-12-31') return null;
  const minMark = row.grounded.pay_min;
  const maxMark = row.grounded.pay_max;
  const payMin = row.pay_min ?? null;
  const payMax = row.pay_max;
  if (
    row.state !== 'AZ' ||
    row.key !== 'az-justice-of-the-peace' ||
    row.office_types.length !== 1 ||
    row.office_types[0] !== 'justice-of-the-peace' ||
    row.pay !== null ||
    payMin === null ||
    payMax === null ||
    minMark?.grounded !== true ||
    maxMark?.grounded !== true ||
    payMin.source_url !== ARIZONA_JP_STATUTE ||
    payMax.source_url !== ARIZONA_JP_STATUTE ||
    payMin.period !== 'year' ||
    payMax.period !== 'year' ||
    payMin.amount_cents !== JP_2026_MIN_CENTS ||
    payMin.annual_floor_cents !== JP_2026_MIN_CENTS ||
    payMax.amount_cents !== JP_2026_MAX_CENTS ||
    payMax.annual_cap_cents !== JP_2026_MAX_CENTS ||
    !payMin.citation.includes(ARIZONA_PAY) ||
    !payMax.citation.includes(ARIZONA_PAY) ||
    !hasJpScheduleQuote(payMin.quote) ||
    !hasJpScheduleQuote(payMax.quote)
  ) {
    return null;
  }
  const bases = entries.filter((r) => r.state === 'AZ' && r.key === 'az-superior-judge');
  const base = bases[0];
  const baseMark = base?.grounded.pay;
  if (
    bases.length !== 1 ||
    !base?.pay ||
    baseMark?.grounded !== true ||
    base.pay.source_url !== ARIZONA_PAY ||
    base.pay.kind !== 'salary' ||
    base.pay.period !== 'year'
  ) {
    return null;
  }
  const base2026 = arizonaSalary(base.pay.quote, '2026-01-01', 'trial-judge', 'az-superior-judge');
  const current = arizonaSalary(base.pay.quote, today, 'trial-judge', 'az-superior-judge');
  if (
    base2026 !== base.pay.amount_cents ||
    base2026 !== JP_2026_SUPERIOR_CENTS ||
    current === null
  ) {
    return null;
  }
  const min_cents = Math.round((current * JP_MIN_PERCENT) / 100);
  const max_cents = Math.round((current * JP_MAX_PERCENT) / 100);
  const older = (a: string, b: string) => (Date.parse(a) <= Date.parse(b) ? a : b);
  return {
    min_cents,
    max_cents,
    minCheckedAt: older(baseMark.checked_at, minMark.checked_at),
    maxCheckedAt: older(baseMark.checked_at, maxMark.checked_at),
    year: today.slice(0, 4),
  };
}

/** Calendar-dated A.R.S. § 22-125(D) pay range for template office refs (25%–70% of Superior Court). */
export function arizonaJpTemplateRange(
  quote: string | null | undefined,
  today: string,
): { readonly min_cents: number; readonly max_cents: number } | null {
  if (today < '2026-01-01' || today > '2027-12-31' || !hasJpScheduleQuote(quote)) return null;
  return today < '2027-01-01'
    ? { min_cents: JP_2026_MIN_CENTS, max_cents: JP_2026_MAX_CENTS }
    : { min_cents: 5_250_000, max_cents: 14_700_000 };
}
