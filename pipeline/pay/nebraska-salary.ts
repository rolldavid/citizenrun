// A single chapter provides both pieces of each formula. The July 2026
// Supreme Court salary is fixed by § 24-201.01. The other sections prescribe
// exact fractions of it. Fiscal note for enacted LB 513 as amended by AM 1157,
// pp. 1 and 5, confirms that the adjustment applies across the judiciary.
export const NE_COURTS = 'https://nebraskalegislature.gov/laws/laws-index/chap24-full.html';
export const NE_BASE =
  'On July 1, 2026, the salary of the Chief Justice and the judges of the Supreme Court shall be two hundred thirty-one thousand eight hundred fifty-seven dollars and sixty-five cents.';
export const NE_DISTRICT_ROLES =
  'each judge of the district court and each judge of a separate juvenile court shall be paid a salary';
const baseCents = 23_185_765n;

const rates = [
  {
    key: 'ne-district-juvenile',
    type: 'trial-judge',
    section: '24-301.01',
    fraction: 925n,
    quote:
      'On January 6, 1983, and thereafter the salary paid shall be an amount equal to ninety-two and one-half percent of the salary set for the Chief Justice and judges of the Supreme Court.',
  },
  {
    key: 'ne-county',
    type: 'trial-judge',
    section: '24-513',
    fraction: 900n,
    quote:
      'As soon as the same may be legally paid under the Constitution of Nebraska after January 1, 2002, each county judge shall receive an annual salary in an amount equal to ninety percent of the salary set for the Chief Justice and judges of the Supreme Court.',
  },
  {
    key: 'ne-appeals',
    type: 'state-appellate-judge',
    section: '24-1101(3)',
    fraction: 950n,
    quote:
      'Judges of the Court of Appeals shall be paid an amount equal to ninety-five percent of the salary set for the Chief Justice and judges of the Supreme Court.',
  },
] as const;

export function requiresDistrictRoles(quote: string): boolean {
  return rates[0].quote === quote;
}

// Preserve the exact ratio until the final cent. A half-cent rounds up.
// This is the statutory annual rate, never an installment or personal payroll.
export function nebraskaSalary(
  quote: string | null,
  officeType: string | undefined,
  citation: string | undefined,
  key?: string,
): number | null {
  const row = rates.find(
    (r) => r.quote === quote && r.type === officeType && (key === undefined || r.key === key),
  );
  if (
    !row ||
    !citation?.includes('§ ' + row.section + ', ' + String(Number(row.fraction) / 10) + '%') ||
    !citation.includes('§ 24-201.01 base of $231,857.65')
  )
    return null;
  return Number((baseCents * row.fraction + 500n) / 1000n);
}
