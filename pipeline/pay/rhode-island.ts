// Schedule 500. Grades 531 and 535 are fixed. Grade 527 is expressly
// a maximum. Grades 509 and 511 cannot be assigned from district alone.
export const RI_CURRENT =
  'https://hr.ri.gov/documents/Pay%20Scales/500%20UF%20-%20effective%20July%201%2C%202026.pdf';
export const RI_NEXT =
  'https://hr.ri.gov/documents/Pay%20Scales/500%20UF%20-%20effective%20January%201%2C%202027.pdf';
export const riIssues = new Map([
  // R.I. Gen. Laws §§ 36-6-1 and 36-6-2 adjust salaries at term start on January 5
  // (Art. IV § 1), so the prior schedule remains in force through January 4.
  [
    RI_CURRENT,
    { from: '2026-07-01', through: '2027-01-04', effective: 'January 1, 2023', series: 'ri-500' },
  ],
  [
    RI_NEXT,
    {
      from: '2027-01-05',
      through: '2027-12-31',
      lookOn: '2027-11-15',
      carryAfterThrough: true,
      effective: 'January 1, 2027',
      series: 'ri-500',
    },
  ],
]);
export const RI_TITLE =
  'SCHEDULE 500 UNCLASSIFIED FLAT ANNUAL SALARIES Elected and Appointed Officials';
export const RI_LIMIT =
  'Rates shown for grades 509, 511, and 527 are the maximum potential pay allowed for Senator, Representative, and Governor classifications';

const officers = [
  ['lieutenant-governor', 'statewide-executive-other', 531],
  ['general-treasurer', 'state-treasurer', 531],
  ['secretary-of-state', 'secretary-of-state', 531],
  ['attorney-general', 'attorney-general', 535],
  ['governor', 'governor', 527],
] as const;

export function riRate(
  url: string,
  quote: string | null,
  officeType: string | undefined,
  template: string | undefined,
  maximum: boolean,
): number | null {
  if (!riIssues.has(url)) return null;
  const role = officers.find(
    ([key, type]) => type === officeType && (template === undefined || template === key),
  );
  if (!role || (role[2] === 527) !== maximum) return null;
  const now = url === RI_CURRENT;
  if (role[2] === 527 && quote === 'Governor * 527 F $' + (now ? '163,295.00' : '182,890.00'))
    return now ? 16329500 : 18289000;
  if (
    role[2] === 531 &&
    quote ===
      'Lt. Governor, Secretary of State, General Treasurer * 531 F $' +
        (now ? '137,510.00' : '154,011.00')
  )
    return now ? 13751000 : 15401100;
  if (
    role[2] === 535 &&
    quote === 'Attorney General * 535 F $' + (now ? '146,107.00' : '163,640.00')
  )
    return now ? 14610700 : 16364000;
  return null;
}
