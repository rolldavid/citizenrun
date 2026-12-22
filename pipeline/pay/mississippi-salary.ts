// Miss. Code § 25-3-35(1)-(3), HB 1752 § 1. The appellate office rate is
// the associate rate. The leadership rates only bound the plausibility check.
export const MS_JUDICIAL =
  'https://billstatus.ls.state.ms.us/documents/2026/html/HB/1700-1799/HB1752SG.htm';
const columns = [
  {
    type: 'state-appellate-judge',
    key: /^supreme-court-justice-district-[123]$/,
    role: 'Associate Justices of the Supreme Court, each',
    chief: 'Chief Justice of the Supreme Court',
  },
  {
    type: 'state-appellate-judge',
    key: /^court-of-appeals-judge-district-[1-5]$/,
    role: 'Associate Judges of the Court of Appeals, each',
    chief: 'Chief Judge of the Court of Appeals',
  },
  {
    type: 'trial-judge',
    key: /^(?:circuit-judge-district-(?:[1-9]|1\d|2[012]|21-subdistrict)|chancellor-(?:district-(?:[1-9]|1\d|20|3-place-3|(?:11|17)-subdistrict)|subdistrict-[79]-[12]))$/,
    role: 'Circuit Judges, each',
    chief: 'Chancery Judges, each',
  },
];

function amount(line: string, label: string): number | null {
  const value = line.split(label)[1]?.match(/^\.+ \$?(\d{3}),(\d{3})\.00(?: |$)/u);
  return value ? Number(String(value[1]) + String(value[2])) * 100 : null;
}

export function mississippiSalary(
  quote: string | null,
  today: string,
  type: string | undefined,
  template?: string,
) {
  if (
    !quote?.startsWith('through December 31, 2026: ') ||
    today < '2026-07-01' ||
    today > '2027-12-31'
  )
    return null;
  const [current, next, ...extra] = quote.split(' From and after January 1, 2027: ');
  if (!current || !next || extra.length) return null;
  // 2025 HB 1544 § 39, § 9-7-64. The fourth judgeship in DeSoto,
  // subdistrict 21-1, first exists under the January 2027 provision.
  if (template === 'circuit-judge-district-21-subdistrict' && today < '2027-01-01') return null;
  const row = columns.find(
    (r) =>
      r.type === type &&
      (template === undefined || r.key.test(template)) &&
      current.includes(r.role),
  );
  if (!row) return null;
  const line = today < '2027-01-01' ? current : next;
  const min_cents = amount(line, row.role);
  const max_cents = amount(line, row.chief);
  if (
    min_cents === null ||
    max_cents === null ||
    max_cents < min_cents ||
    (type === 'trial-judge' && max_cents !== min_cents)
  )
    return null;
  return { min_cents, max_cents };
}
