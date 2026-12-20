// R.C. 141.04(A) increases compensation each January through 2029. Read
// the published amounts directly, since rounded prior rates are not a basis.
export const OHIO_JUDICIAL_CHART =
  'https://www.supremecourt.ohio.gov/judicial-officers/judicial-salary-chart/';
const HEADER =
  'Judicial Salary Chart | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 | 2027 | 2028 | 2029';
const LABELS = new Map([
  ['oh-chief-justice', 'Chief Justice'],
  ['oh-justice', 'Justice'],
  ['oh-appeals', 'Court of Appeals'],
  ['oh-common-pleas', 'Common Pleas Judges'],
  ['oh-municipal-unions', 'Full-time Municipal Court Judges1'],
  ['oh-municipal-county-groups', 'Full-time Municipal Court Judges1'],
  ['oh-municipal-county-first', 'Full-time Municipal Court Judges1'],
  ['oh-municipal-county-last', 'Full-time Municipal Court Judges1'],
  ['oh-municipal-city', 'Full-time Municipal Court Judges1'],
  ['oh-county-court', 'Part-time Municipal Court and County Court Judges2'],
]);

/** Each grounded quote runs from the year headings through the relevant row. */
export function ohioJudicialSalary(
  quote: string | null | undefined,
  today: string,
  key?: string,
): number | null {
  if (!quote?.startsWith(HEADER + ' ')) return null;
  const year = Number(today.slice(0, 4));
  if (!Number.isInteger(year) || year < 2026 || year > 2029) return null;
  const cells = quote.split(' | ');
  const label = cells.at(-10)?.replace(/^(?:2029|\$\d{2,3},\d{3}) /u, '');
  if (
    !label ||
    (key !== undefined ? LABELS.get(key) !== label : ![...LABELS.values()].includes(label))
  )
    return null;
  const amounts = cells.slice(-9);
  if (!amounts.every((x) => /^\$\d{2,3},\d{3}$/u.test(x))) return null;
  const amount = amounts[year - 2021];
  return amount === undefined ? null : Number(amount.slice(1).replace(',', '')) * 100;
}
