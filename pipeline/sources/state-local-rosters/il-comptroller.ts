// The Comptroller publishes self-reported titles and names from the latest
// registration and annual financial reports. They are leads until the separate
// fiscal-year table shows the same officer for that government after turnover.
import { load } from 'cheerio';
import { looksPersonal, namesShareKey, parseName } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { holderName, words } from './types.ts';
export const IL_UNITS = 'https://files.illinoiscomptroller.gov/LocGov/UnitData.csv';
export const IL_FISCAL =
  'https://illinoiscomptroller.gov/constituent-services/local-government/local-government-warehouse/landingpage';
const code = z.string().regex(/^\d{3}\/\d{3}\/(?:01|10|30|32)$/);
const label = z
  .string()
  .max(80)
  .regex(/^[A-Za-z][A-Za-z '.-]*$/);
const ALLOWED_TITLES = [
  'Supervisor',
  'Township Supervisor',
  'Super./Treas.',
  'Mayor',
  'City Mayor',
  'Village Mayor',
  'President',
  'Village President',
  'Village Board President',
  'Board President',
  'Library President',
  'Library Board President',
  'Library District President',
  'President of the Board',
  'Clerk',
  'Township Clerk',
  'City Clerk',
  'Village Clerk',
  'Treasurer',
  'City Treasurer',
] as const;
const TITLE_CANONICAL = new Map<string, (typeof ALLOWED_TITLES)[number]>(
  ALLOWED_TITLES.map((t) => [t.toLowerCase(), t]),
);
const BLOCKED_NAME =
  /\b(?:unknown|none|vacant|vacancy|pending|unfilled|former|deceased|open|tbd|acting|interim|appoint(?:ed)?|mayor|chair|supervisor|president|clerk|treasurer|office|village|township|deputy|fiscal|finance|secretary)\b/i;
const TRAILING_SUFFIX = /\s+(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/u;
const SAFE_SUFFIX_COMMA = /^[^,]+,\s*(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu;
const HEADING_PATTERN = /^(.+?)\s*[-–—]\s*a\s+(.+?)\s+in\s+(.+?)\s+county$/iu;

export function ilCountyKey(name: string) {
  return name
    .toLowerCase()
    .replace(/['’.-]/gu, ' ')
    .replace(/\bst\b/gu, 'saint')
    .replace(/\s+/gu, '');
}
export function ilUnitKey(name: string) {
  return name
    .toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/[.-]/gu, ' ')
    .replace(/&/gu, ' and ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\bst\b/gu, 'saint')
    .replace(/\bmt\b/gu, 'mount')
    .replace(/\bft\b/gu, 'fort')
    .replace(/\bhts\b/gu, 'heights')
    .replace(/\bpublic library dist\b/gu, 'public library district')
    .replace(/\blibrary dist\b/gu, 'library district')
    .replace(/\s+/gu, '');
}
function middlesCompatible(a: string | null, b: string | null) {
  if (a === null || b === null) return true;
  const x = a.toLowerCase().replace(/[^a-z]/gu, '');
  const y = b.toLowerCase().replace(/[^a-z]/gu, '');
  if (x === '' || y === '' || x === y) return true;
  return (x.length === 1 && y.startsWith(x)) || (y.length === 1 && x.startsWith(y));
}
export function sameIllinoisOfficer(
  officer: Pick<IllinoisOfficer, 'first' | 'last'>,
  candidate: string,
) {
  const text = words(candidate);
  if (
    text === '' ||
    looksPersonal(text) ||
    BLOCKED_NAME.test(text) ||
    (text.includes(',') && !SAFE_SUFFIX_COMMA.test(text))
  )
    return false;
  const reported = parseName(officer.first + ' ' + officer.last, 'first_last');
  const found = parseName(text, 'first_last');
  if (
    reported.first === null ||
    reported.last === null ||
    found.first === null ||
    found.last === null
  )
    return false;
  return (
    namesShareKey(reported, found) &&
    middlesCompatible(reported.middle, found.middle) &&
    (reported.suffix ?? null) === (found.suffix ?? null)
  );
}
export const IllinoisOfficer = z.strictObject({
  county: label,
  unit: label,
  code,
  kind: z.enum(['Township', 'City', 'Village', 'Public Library District']),
  title: z.enum(ALLOWED_TITLES),
  role: z.enum(['CEO', 'CFO']),
  first: label,
  last: label,
});
export type IllinoisOfficer = z.infer<typeof IllinoisOfficer>;

export function fiscalUrl(r: IllinoisOfficer) {
  const display = r.unit + ' - a ' + r.kind + ' in ' + r.county + ' County - ' + r.code;
  return (
    IL_FISCAL +
    '?' +
    new URLSearchParams({
      code: r.code,
      originalSearchString: display,
      searchtype: 'AFRSearch',
    }).toString()
  );
}
export function officerText(r: IllinoisOfficer) {
  return [r.county, r.unit, r.kind, r.code, r.first, r.last, r.title].join(' … ');
}

const roles = {
  Township: { number: '01', title: 'Supervisor' },
  City: { number: '30', title: 'Mayor' },
  Village: { number: '32', title: 'President' },
  'Public Library District': { number: '10', title: 'President' },
} as const;

// 65 ILCS 5/1-1-2.1 permits Mayor for a village president. Unit-prefixed forms
// are unambiguous only for their own government kind. Keep the reported title
// in evidence and compare canonical titles for conflicts.
export function illinoisTitle(kind: IllinoisOfficer['kind'], title: string) {
  const lower = title.toLowerCase();
  if (kind === 'Township') {
    if (lower === 'supervisor' || lower === 'township supervisor' || lower === 'super./treas.')
      return 'Supervisor';
    if (lower === 'clerk' || lower === 'township clerk') return 'Clerk';
    return title;
  }
  if (kind === 'City') {
    if (lower === 'mayor' || lower === 'city mayor') return 'Mayor';
    if (lower === 'clerk' || lower === 'city clerk') return 'Clerk';
    if (lower === 'treasurer' || lower === 'city treasurer') return 'Treasurer';
    return title;
  }
  if (kind === 'Village') {
    if (
      lower === 'president' ||
      lower === 'village president' ||
      lower === 'village board president' ||
      lower === 'mayor' ||
      lower === 'village mayor'
    )
      return 'President';
    if (lower === 'clerk' || lower === 'village clerk') return 'Clerk';
    return title;
  }
  if (
    lower === 'president' ||
    lower === 'board president' ||
    lower === 'library president' ||
    lower === 'library board president' ||
    lower === 'library district president' ||
    lower === 'president of the board'
  )
    return 'President';
  return title;
}

export function validOfficer(r: IllinoisOfficer) {
  const record = roles[r.kind];
  const canonical = illinoisTitle(r.kind, r.title);
  const full = r.first + ' ' + r.last;
  const name = holderName(full);
  const expectedFirst = name?.first
    ? name.middle
      ? name.first + ' ' + name.middle
      : name.first
    : null;
  const lastMatches =
    name?.last !== null &&
    name?.last !== undefined &&
    name.last.replace(/[^A-Za-z]/gu, '').length >= 2 &&
    (r.last === name.last ||
      (name.suffix !== null && r.last.replace(TRAILING_SUFFIX, '') === name.last));
  return (
    r.code.endsWith('/' + record.number) &&
    (r.kind === 'Township'
      ? canonical === 'Supervisor' || canonical === 'Clerk'
      : r.role === 'CEO'
        ? canonical === record.title
        : (r.kind !== 'Public Library District' && canonical === 'Clerk') ||
          (r.kind === 'City' && canonical === 'Treasurer')) &&
    !looksPersonal(officerText(r)) &&
    name?.full === full &&
    expectedFirst === r.first &&
    lastMatches &&
    !BLOCKED_NAME.test(full)
  );
}

// The state's file is an unquoted, single-line export. Reject a shifted
// record, including embedded delimiters, rather than repairing the columns.
export function illinoisOfficials(csv: string) {
  const [header, ...lines] = csv.replace(/^\uFEFF/, '').split(/\r?\n/);
  const keys = header?.split(',') ?? [];
  const columns = [
    'County',
    'UnitName',
    'Description',
    'Code',
    'FirstName',
    'LastName',
    'Title',
    'CEOFName',
    'CEOLName',
    'CEOTitle',
    'CFOFName',
    'CFOLName',
    'CFOTitle',
    'PAFName',
    'PALName',
    'PATitle',
    'TIFFName',
    'TIFLName',
    'TIFTitle',
    'FOIAFName',
    'FOIALName',
    'FOIATitle',
  ];
  if (
    keys.length !== 70 ||
    columns.some((k) => keys.indexOf(k) < 0 || keys.indexOf(k) !== keys.lastIndexOf(k))
  )
    return null;
  const groups = new Map<string, IllinoisOfficer[] | null>();
  for (const line of lines) {
    const cells = line.split(',');
    const get = (key: string) => words(cells[keys.indexOf(key)] ?? '');
    const id = get('Code');
    if (!code.safeParse(id).success) continue;
    if (groups.has(id) || cells.length !== keys.length || line.includes('"')) {
      groups.set(id, null);
      continue;
    }
    const found: IllinoisOfficer[] = [];
    groups.set(id, found);
    for (const role of ['CEO', 'CFO'] as const) {
      const rawTitle = get(role + 'Title');
      const parsed = IllinoisOfficer.safeParse({
        county: get('County'),
        unit: get('UnitName'),
        code: id,
        kind: get('Description'),
        title: TITLE_CANONICAL.get(rawTitle.toLowerCase()) ?? rawTitle,
        role,
        first: get(role + 'FName'),
        last: get(role + 'LName'),
      });
      if (!parsed.success || !validOfficer(parsed.data)) continue;
      const r = parsed.data;
      const canonical = illinoisTitle(r.kind, r.title);
      const sameTitle = ['', 'CEO', 'CFO', 'PA', 'TIF', 'FOIA'].filter(
        (p) => illinoisTitle(r.kind, get(p + 'Title')).toLowerCase() === canonical.toLowerCase(),
      );
      if (
        sameTitle.some((p) => {
          const otherFirst = get(p ? p + 'FName' : 'FirstName');
          const otherLast = get(p ? p + 'LName' : 'LastName');
          return !otherFirst || !otherLast || !sameIllinoisOfficer(r, otherFirst + ' ' + otherLast);
        })
      )
        continue;
      // The registration column identifies the fiscal report line to
      // verify. The separately printed title identifies the elected office.
      // If the same officer is repeated on both lines, preserve the
      // original Supervisor/CEO or Clerk/CFO receipt and its check time.
      if (r.kind === 'Township') {
        const other = role === 'CEO' ? 'CFO' : 'CEO';
        const primary = canonical === 'Supervisor' ? 'CEO' : 'CFO';
        const otherTitle = illinoisTitle(r.kind, get(other + 'Title')).toLowerCase();
        if (role !== primary && otherTitle === canonical.toLowerCase()) continue;
        const otherFirst = get(other + 'FName');
        const otherLast = get(other + 'LName');
        if (
          otherTitle === (canonical === 'Supervisor' ? 'clerk' : 'supervisor') &&
          otherFirst &&
          otherLast &&
          sameIllinoisOfficer(r, otherFirst + ' ' + otherLast)
        )
          continue;
      }
      found.push(r);
    }
  }
  return [...groups.values()].flatMap((rows) => rows ?? []);
}

export function fiscalEvidence(html: string, r: IllinoisOfficer) {
  const $ = load(html);
  const ids = $('input[type=hidden][name=Code]')
    .toArray()
    .map((el) => $(el).val());
  const matchingHeadings = $('h1')
    .toArray()
    .filter((el) => {
      const m = HEADING_PATTERN.exec(words($(el).text()));
      return (
        m?.[1] !== undefined &&
        m[2] !== undefined &&
        m[3] !== undefined &&
        m[2].toLowerCase() === r.kind.toLowerCase() &&
        ilUnitKey(m[1]) === ilUnitKey(r.unit) &&
        ilCountyKey(m[3]) === ilCountyKey(r.county)
      );
    });
  if (!ids.length || !ids.every((id) => id === r.code) || matchingHeadings.length !== 1)
    return null;
  const fiscal = $('tr').filter(
    (_, el) =>
      words($(el).children().first().text()).replace(/:$/u, '').toLowerCase() === 'for fiscal year',
  );
  if (fiscal.length !== 1 || fiscal.children('td,th').length !== 2) return null;
  const year = words(fiscal.children().last().text());
  if (year !== '2026') return null;
  const label = r.role === 'CEO' ? 'Chief Executive Officer' : 'Chief Financial Officer';
  const officer = fiscal
    .closest('table')
    .find('tr')
    .filter(
      (_, el) =>
        words($(el).children().first().text()).replace(/:$/u, '').toLowerCase() ===
        label.toLowerCase(),
    );
  if (
    officer.length !== 1 ||
    officer.children('td,th').length !== 2 ||
    officer.closest('[hidden],[aria-hidden=true]').length
  )
    return null;
  const name = words(officer.children().last().text());
  if (!sameIllinoisOfficer(r, name)) return null;
  return { year, quote: ['For Fiscal Year', year, label, name].join(' … ') };
}

export async function readIllinoisFile(ctx: Pick<RunContext, 'fetcher'>, r?: IllinoisOfficer) {
  const url = r ? fiscalUrl(r) : IL_UNITS;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'IL',
      maxBytes: r ? 500000 : 8000000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (
    result.kind !== 'streamed' ||
    result.aborted ||
    result.status !== 200 ||
    result.finalUrl !== url
  )
    return null;
  return Buffer.concat(chunks).toString('utf8');
}
