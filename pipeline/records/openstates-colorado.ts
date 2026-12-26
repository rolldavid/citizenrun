// The Colorado General Assembly's All Versions and Preamended Versions tables
// label each row with its date. Examples checked against the legacy dump:
// https://leg.colorado.gov/bills/hb23-1001, /bills/hb24-1051, /bills/sb25-045.
// Committee Amendment is a proposal in the committee report, separate from
// the bill texts (Office of Legislative Legal Services, Words You'll Hear at
// the Capitol). It cannot supply a date, including for a missing PA version.
import { fullDate } from './openstates-build.ts';
import type { DatedVersion } from './types.ts';

const sequence = [
  'Introduced',
  'Engrossed',
  'Reengrossed',
  'Revised',
  'Rerevised',
  'Final Act',
  'Signed Act',
];

/** Only a complete, unambiguous historical chronology for a selected, hashed
 * Colorado abstract. Preserve the literal notes for PIPE-version-match rule 3.
 * Signed Act is still a changed text. No action or vote supplies a version date.
 */
export function coloradoVersionDates(input: {
  readonly session: string | undefined;
  readonly identifier: string;
  readonly bodyKey: string | null;
  readonly sourceUrl: string | null;
  readonly sources: readonly string[];
  readonly versions: readonly { readonly date: string | null; readonly note: string | null }[];
  readonly votes: readonly string[];
  readonly today: string;
  readonly basis: string | null;
  readonly summarySha: string | null;
  readonly textSha: string | null;
}): DatedVersion[] | null {
  const { session, identifier, bodyKey, sourceUrl, sources, versions, votes, today, summarySha } =
    input;
  if (
    !session ||
    !/^20\d{2}A$/.test(session) ||
    Number(session.slice(0, 4)) < 2023 ||
    !/^(HB \d{2}-[1-9]\d{3}|SB \d{2}-\d{3})$/.test(identifier) ||
    identifier.slice(3, 5) !== session.slice(2, 4) ||
    bodyKey !== (identifier.startsWith('HB') ? 'co-house' : 'co-senate') ||
    sourceUrl !== 'https://leg.colorado.gov/bills/' + identifier.toLowerCase().replace(' ', '') ||
    !sources.length ||
    sources.some((s) => s !== sourceUrl) ||
    input.basis !== 'abstract' ||
    !summarySha ||
    !/^[a-f0-9]{64}$/.test(summarySha) ||
    input.textSha !== summarySha ||
    fullDate(today) !== today ||
    !votes.length ||
    versions.length > 100
  )
    return null;
  const dates = new Map<string, string>();
  const rows: DatedVersion[] = [];
  const days = new Set<string>();
  let committee = false;
  for (const { date, note } of versions) {
    if ((date !== null && date !== '') || !note) return null;
    if (note === 'Committee Amendment' && !committee) {
      committee = true;
      continue;
    }
    const [, kind, mm, dd, year] = /^(.+) \((\d{2})\/(\d{2})\/(\d{4})\)$/.exec(note) ?? [];
    if (!kind || !mm || !dd || year !== session.slice(0, 4) || dates.has(kind)) return null;
    const day = [year, mm, dd].join('-');
    if (fullDate(day) !== day || day > today || days.has(day)) return null;
    days.add(day);
    dates.set(kind, day);
    rows.push({ date: day, note });
  }
  const ordered = sequence.map((kind) => dates.get(kind) ?? '');
  if (ordered.some((day, i) => !day || day <= (ordered[i - 1] ?? ''))) return null;
  const [introduced, engrossed, reengrossed, revised, , , signed] = ordered;
  if (
    !introduced ||
    !engrossed ||
    !reengrossed ||
    !revised ||
    !signed ||
    votes.some((day) => fullDate(day) !== day || day < introduced || day >= signed)
  )
    return null;
  const count = rows.length - sequence.length;
  if (committee && count === 0) return null;
  let previous = introduced;
  for (let i = 1; i <= count; i++) {
    const day = dates.get('PA' + String(i));
    if (!day || day <= previous || !(day < engrossed || (day > reengrossed && day < revised)))
      return null;
    previous = day;
  }
  return rows.sort((a, b) => (a.date < b.date ? -1 : 1));
}
