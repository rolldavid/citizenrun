// Office of the Budget, November 10, 2026. The same PDF URL is reused for new editions.
export const PA_EXECUTIVES =
  'https://www.pa.gov/content/dam/copapwp-pagov/en/budget/documents/for-commonwealth-agencies-and-employees/for-agencies/payroll/statutory-salaries.pdf';
export const PA_COLUMNS =
  'ANNUAL SALARY COLA ANNUAL SALARY DAILY RATE BIWEEKLY POSITION EFFECTIVE ADJUSTMENT EFFECTIVE EFFECTIVE EFFECTIVE 1/1/2026 1/1/2027 1/1/2027 1/1/2027';
export const PA_ISSUE = 'PREPARED NOVEMBER 10, 2026';

const offices = new Map<string, readonly [string, string]>([
  ['Governor', ['governor', 'governor']],
  ['Lieutenant Governor', ['statewide-executive-other', 'lieutenant-governor']],
  ['State Treasurer', ['state-treasurer', 'state-treasurer']],
  ['Auditor General', ['statewide-executive-other', 'auditor-general']],
  ['Attorney General', ['attorney-general', 'attorney-general']],
]);

// Use only the two annual figures directly printed by the Budget Office.
// Rounding the COLA or multiplying a payroll amount gives different answers.
export function pennsylvaniaSalary(
  quote: string | null | undefined,
  today: string,
  type?: string,
  template?: string,
): number | null {
  if (!quote || today < '2026-01-01' || today > '2027-12-31') return null;
  const match = /^([A-Za-z ]+) \$(\d{3},\d{3}) 4\.2% \$(\d{3},\d{3})$/.exec(quote);
  if (!match?.[1]) return null;
  const row = offices.get(match[1]);
  if (!row || row[0] !== type || (template !== undefined && template !== row[1])) return null;
  const year = today < '2027-01-01' ? match[2] : match[3];
  return year ? Number(year.replace(',', '')) * 100 : null;
}
