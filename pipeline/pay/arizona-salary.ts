// Arizona JLBC, FY 2027 Appropriations Report p. 426. Each row runs
// from January 2024 through January 2027. No projections beyond the table.
export const ARIZONA_PAY = 'https://www.azjlbc.gov/27AR/425.pdf';

export const ARIZONA_COLUMNS = 'Jan. 1, 2024 1/ Jan. 1, 2025 Jan. 1, 2026 Jan. 1, 2027';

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
