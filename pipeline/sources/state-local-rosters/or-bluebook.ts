// Oregon sitting county elected officials and official county websites from the Oregon Secretary
// of State's Oregon Blue Book County Government directory
// (`https://sos.oregon.gov/blue-book/government/Pages/local-county.aspx`).
//
// Only the county name, validated official county website, sitting elected officials with an
// explicit term-end year, and term-end year are read; county seat street addresses, phone numbers,
// and email addresses are ignored at parse and every output row passes `cleanRows`.
import { BResultSchema, nameKeyReadings, parseName } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { StoredDirectoriesSchema, readRosterState } from '../../stages/local/state.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const OR_BLUEBOOK_INDEX_URL =
  'https://sos.oregon.gov/blue-book/government/Pages/local-county.aspx';

export const OR_BLUEBOOK_COUNTIES: DirectorySource = {
  key: 'or-sos-bluebook-counties',
  state: 'OR',
  name: 'Oregon Blue Book County Government Directory',
  publisher: 'Oregon Secretary of State',
  url: OR_BLUEBOOK_INDEX_URL,
  hosts: ['sos.oregon.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://sos.oregon.gov/Pages/terms-and-conditions.aspx',
    sentence:
      'The Oregon Secretary of State Terms and Conditions place no restriction on automated access or reuse of public Blue Book directory listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'termEnd', 'unitSite'],
  notes:
    'Official Oregon Blue Book directory covering all 36 Oregon counties; reads each county page for its official county website and sitting elected county officers carrying an explicit term-end year (County Commissioner, County Judge, Assessor, Auditor, Clerk, District Attorney, Justice of the Peace, Legal Counsel, Sheriff, Surveyor, Treasurer), dropping all phones, emails, and addresses at parse.',
};

const MAX_PAGE_BYTES = 1_500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'sos.oregon.gov',
  'oregon.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'tiktok.com',
  'wikipedia.org',
  'google.com',
  'bit.ly',
  'tinyurl.com',
  'census.gov',
]);

const NON_INCUMBENT_WORDS =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deputy|assistant|office|none|n\/a|unknown)\b/iu;

const COUNTY_LABEL_RE = /^([A-Z][A-Za-z.' -]{1,35}) County$/u;

export type OregonCountyTarget = {
  readonly countyName: string;
  readonly url: string;
};

type CanonicalOrRole =
  | 'County Commissioner'
  | 'County Judge'
  | 'Assessor'
  | 'Auditor'
  | 'Clerk'
  | 'District Attorney'
  | 'Justice of the Peace'
  | 'Legal Counsel'
  | 'Sheriff'
  | 'Surveyor'
  | 'Treasurer';

const COUNTY_COURT_COUNTIES: ReadonlySet<string> = new Set([
  'Crook County',
  'Gilliam County',
  'Grant County',
  'Harney County',
  'Malheur County',
  'Sherman County',
  'Wheeler County',
]);

const ROLE_PATTERNS: readonly {
  readonly role: CanonicalOrRole;
  readonly pattern: RegExp;
}[] = [
  {
    role: 'County Judge',
    pattern: /^County\s+Court:\s*(?:County\s+)?Judge\s+(.+?)\s*\((\d{4})\)+/iu,
  },
  {
    role: 'County Judge',
    pattern: /^(?:County\s+)?Judge\s+(.+?)\s*\((\d{4})\)+$/iu,
  },
  {
    role: 'Assessor',
    pattern: /^(?:County\s+)?Assessor\s+(.+?)\s*\((\d{4})\)+$/iu,
  },
  {
    role: 'Auditor',
    pattern: /^(?:County\s+)?Auditor\s+(.+?)\s*\((\d{4})\)+$/iu,
  },
  {
    role: 'Clerk',
    pattern: /^(?:County\s+)?Clerk\s+(.+?)\s*\((\d{4})\)+$/iu,
  },
  {
    role: 'District Attorney',
    pattern: /^District\s+Attorney\s+(.+?)\s*\((\d{4})\)+$/iu,
  },
  {
    role: 'Legal Counsel',
    pattern: /^(?:County\s+)?(?:Legal\s+)?Counsel\s+(.+?)\s*\((\d{4})\)+$/iu,
  },
  {
    role: 'Sheriff',
    pattern: /^(?:County\s+)?Sheriff\s+(.+?)\s*\((\d{4})\)+$/iu,
  },
  {
    role: 'Surveyor',
    pattern: /^(?:County\s+)?Surveyor\s+(.+?)\s*\((\d{4})\)+$/iu,
  },
  {
    role: 'Treasurer',
    pattern: /^(?:County\s+)?Treasurer\s+(.+?)\s*\((\d{4})\)+$/iu,
  },
];

const CANONICAL_TITLE_SUFFIX: Readonly<
  Record<Exclude<CanonicalOrRole, 'County Commissioner'>, string>
> = {
  'County Judge': 'Judge',
  Assessor: 'Assessor',
  Auditor: 'Auditor',
  Clerk: 'Clerk',
  'District Attorney': 'District Attorney',
  'Justice of the Peace': 'Justice of the Peace',
  'Legal Counsel': 'Legal Counsel',
  Sheriff: 'Sheriff',
  Surveyor: 'Surveyor',
  Treasurer: 'Treasurer',
};

const KNOWN_ROLE_PREFIX =
  /^(?:Assessor|Auditor|Clerk|Counsel|County\s+(?:Administrator|Attorney|Manager|Judge|Court)|District\s+Attorney|Elections|Finance|Administrative|CFO|Justices?\s+of\s+the\s+Peace|Sheriff|Surveyor|Treasurer|Attorney)\b/iu;

const PERSON_YEAR_RE = /((?:[^,;&()]|\([A-Za-z.' -]+\))+?)\s*\((\d{4})\)+(?:\s*\[([^\]]*)\])?/gu;

function hostMatchesBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function stripPrintHyphens(text: string): string {
  // Oregon Blue Book HTML retains print soft-hyphen artifacts (`\u00AD` and `¬` / `\u00AC`).
  return words(text.replace(/[\u00AD\u00AC]/gu, ''));
}

/** First Monday of January for `year` (ORS 204.010 county officer term start). */
export function firstMondayOfJanuary(year: number): string {
  const jan1Day = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const day = 1 + ((8 - jan1Day) % 7);
  return `${String(year).padStart(4, '0')}-01-${String(day).padStart(2, '0')}`;
}

/**
 * Upcoming odd-year Oregon county handover date when `readOn` falls in the post-election /
 * pre-swearing-in window (November of an even year through the day before the first Monday of
 * the following January); otherwise null.
 */
function upcomingOrCountyHandover(readOn: string): string | null {
  const year = Number(readOn.slice(0, 4));
  if (!Number.isInteger(year)) return null;
  if (year % 2 === 0 && readOn >= `${String(year)}-11-01`) {
    return firstMondayOfJanuary(year + 1);
  }
  if (year % 2 === 1) {
    const handover = firstMondayOfJanuary(year);
    if (readOn < handover) return handover;
  }
  return null;
}

export type OrBlueBookParseOptions = {
  /** Prior Blue Book holders keyed by lowercase county name -> normalized name readings. */
  readonly previousHoldersByCounty?: ReadonlyMap<string, ReadonlySet<string>>;
  /** Certified/reported November election winners keyed by lowercase county name (or `'*'`) -> normalized name readings. */
  readonly novWinnersByCounty?: ReadonlyMap<string, ReadonlySet<string>>;
};

function personNameReadings(raw: string): readonly string[] {
  return nameKeyReadings(parseName(raw, 'auto'));
}

function inferOrBlueBookTermStart(input: {
  readonly countyName: string;
  readonly holderFull: string;
  readonly termYear: number;
  readonly readOn: string;
  readonly options?: OrBlueBookParseOptions;
}): string | null {
  const fourYearStart = firstMondayOfJanuary(input.termYear - 4);
  if (fourYearStart > input.readOn) return fourYearStart;

  const handover = upcomingOrCountyHandover(input.readOn);
  if (handover === null || input.options === undefined) return null;

  const countyKey = input.countyName.toLowerCase();
  const readings = personNameReadings(input.holderFull);
  if (readings.length === 0) return null;

  const countyWinners = input.options.novWinnersByCounty?.get(countyKey);
  const statewideWinners = input.options.novWinnersByCounty?.get('*');
  if (readings.some((r) => countyWinners?.has(r) === true || statewideWinners?.has(r) === true)) {
    return handover;
  }

  const priorCountyHolders = input.options.previousHoldersByCounty?.get(countyKey);
  if (
    priorCountyHolders !== undefined &&
    priorCountyHolders.size > 0 &&
    !readings.some((r) => priorCountyHolders.has(r))
  ) {
    return handover;
  }

  return null;
}

/** Canonical Oregon county officer title for exact placement against Oregon county templates. */
export function oregonBlueBookTitle(unitName: string, role: string): string | null {
  if (!COUNTY_LABEL_RE.test(unitName)) return null;
  if (role === 'County Commissioner') {
    return COUNTY_COURT_COUNTIES.has(unitName)
      ? `${unitName} Court, Commissioners`
      : `${unitName} Board of Commissioners`;
  }
  const suffix = (CANONICAL_TITLE_SUFFIX as Partial<Record<string, string>>)[role];
  if (suffix === undefined) return null;
  return `${unitName} ${suffix}`;
}

/** Validates an official Oregon county website URL and normalizes it to its root origin. */
export function officialOrCountyUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return null;
  return `${parsed.origin}/`;
}

/** Extracts the 36 Oregon county Blue Book page URLs from the local-county index page. */
export function parseOregonBlueBookIndex(html: string): OregonCountyTarget[] {
  const $ = load(html);
  const seen = new Set<string>();
  const targets: OregonCountyTarget[] = [];

  for (const el of $('select option[value]').toArray()) {
    const label = words($(el).text());
    const match = COUNTY_LABEL_RE.exec(label);
    if (match === null) continue;
    const value = words($(el).attr('value') ?? '');
    if (!/^[a-z0-9-]+\.aspx$/iu.test(value)) continue;

    const countyName = `${match[1] ?? ''} County`;
    if (seen.has(countyName)) continue;
    seen.add(countyName);

    const url = new URL(value, OR_BLUEBOOK_INDEX_URL).toString();
    targets.push({ countyName, url });
  }

  targets.sort((a, b) => byteOrder(a.countyName, b.countyName));
  return targets;
}

/** Parses one Oregon Blue Book county page into county website and sitting officer rows. */
export function parseOregonBlueBookCountyPage(
  html: string,
  countyName: string,
  pageUrl: string,
  readOn: string,
  options?: OrBlueBookParseOptions,
): { readonly rows: DirectoryRow[]; readonly unread: number } {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  let unread = 0;

  let countySite: string | null = null;
  let officialsText: string | null = null;

  for (const heading of $('h2, h3').toArray()) {
    const label = words($(heading).text()).toLowerCase();
    const nextP = $(heading).nextAll('p').first();
    if (nextP.length === 0) continue;

    if (label === 'contact' && countySite === null) {
      for (const link of nextP.find('a[href]').toArray()) {
        const href = words($(link).attr('href') ?? '');
        if (/^mailto:/iu.test(href)) continue;
        const candidate = officialOrCountyUrl(href);
        if (candidate !== null) {
          countySite = candidate;
          break;
        }
      }
    } else if (label === 'county officials' && officialsText === null) {
      officialsText = stripPrintHyphens(nextP.text());
    }
  }

  if (countySite !== null) {
    rows.push(
      directoryRow({
        directory: OR_BLUEBOOK_COUNTIES.key,
        unit: { state: 'OR', name: countyName, kind: 'county', county: null },
        unitSite: countySite,
        sourceUrl: pageUrl,
        quote: `${countyName} — ${countySite}`,
        readOn,
      }),
    );
  }

  if (officialsText !== null) {
    const currentYear = Number(readOn.slice(0, 4));
    const seenSingleRoles = new Set<CanonicalOrRole>();
    const seenMultiHolders = new Set<string>();
    let inBoardList = false;

    const pushMember = (
      role: CanonicalOrRole,
      rawMember: string,
      termYearStr: string,
      bracketNote: string | undefined,
    ): void => {
      const termYear = Number(termYearStr);
      if (!Number.isInteger(termYear) || termYear < currentYear) return;
      if (bracketNote !== undefined && NON_INCUMBENT_WORDS.test(bracketNote)) return;
      const cleaned = words(rawMember)
        .replace(/^(?:Chair|Vice\s+Chair|Hon\.?|Honorable)\s+/iu, '')
        .trim();
      if (cleaned === '' || NON_INCUMBENT_WORDS.test(cleaned)) return;
      const parsed = holderName(cleaned);
      if (parsed === null || hasUnsafeComma(parsed.full, parsed)) {
        unread += 1;
        return;
      }
      const dedupeKey = `${role}|${parsed.full.toLowerCase()}`;
      if (seenMultiHolders.has(dedupeKey)) return;
      seenMultiHolders.add(dedupeKey);
      const termStart = inferOrBlueBookTermStart({
        countyName,
        holderFull: parsed.full,
        termYear,
        readOn,
        ...(options !== undefined ? { options } : {}),
      });
      rows.push(
        directoryRow({
          directory: OR_BLUEBOOK_COUNTIES.key,
          unit: { state: 'OR', name: countyName, kind: 'county', county: null },
          officeTitle: role,
          holder: parsed,
          termStart,
          termEnd: termYearStr,
          selection: 'elected',
          unitSite: countySite,
          sourceUrl: pageUrl,
          quote: `${countyName} — ${role}: ${parsed.full} (${termYearStr})`,
          readOn,
        }),
      );
    };

    for (const rawSegment of officialsText.split(';')) {
      const segment = words(rawSegment);
      if (segment === '') continue;

      const commPrefix = /^Commissioners:\s*(.+)$/iu.exec(segment);
      if (commPrefix !== null) {
        inBoardList = true;
        const list = commPrefix[1] ?? '';
        for (const m of list.matchAll(PERSON_YEAR_RE)) {
          pushMember('County Commissioner', m[1] ?? '', m[2] ?? '', m[3]);
        }
        continue;
      }

      const courtPrefix = /^County\s+Court:\s*(.+)$/iu.exec(segment);
      if (courtPrefix !== null) {
        inBoardList = true;
        const list = courtPrefix[1] ?? '';
        for (const m of list.matchAll(PERSON_YEAR_RE)) {
          const entry = words(m[1] ?? '');
          const judgeMatch = /^(?:County\s+)?Judge\s+(.+)$/iu.exec(entry);
          if (judgeMatch !== null && !seenSingleRoles.has('County Judge')) {
            seenSingleRoles.add('County Judge');
            pushMember('County Judge', judgeMatch[1] ?? '', m[2] ?? '', m[3]);
          } else {
            pushMember('County Commissioner', entry, m[2] ?? '', m[3]);
          }
        }
        continue;
      }

      const jpPrefix = /^Justices?\s+of\s+the\s+Peace\s+(.+)$/iu.exec(segment);
      if (jpPrefix !== null) {
        inBoardList = false;
        const list = jpPrefix[1] ?? '';
        for (const m of list.matchAll(PERSON_YEAR_RE)) {
          pushMember('Justice of the Peace', m[1] ?? '', m[2] ?? '', m[3]);
        }
        continue;
      }

      if (inBoardList && !KNOWN_ROLE_PREFIX.test(segment) && /\(\d{4}\)/u.test(segment)) {
        for (const m of segment.matchAll(PERSON_YEAR_RE)) {
          pushMember('County Commissioner', m[1] ?? '', m[2] ?? '', m[3]);
        }
        continue;
      }
      inBoardList = false;

      for (const { role, pattern } of ROLE_PATTERNS) {
        const match = pattern.exec(segment);
        if (match === null) continue;
        if (seenSingleRoles.has(role)) break;

        const rawName = words(match[1] ?? '').replace(/^(?:Hon\.?|Honorable)\s+/iu, '');
        const termYearStr = match[2] ?? '';
        const termYear = Number(termYearStr);
        if (!Number.isInteger(termYear) || termYear < currentYear) break;
        if (rawName === '' || NON_INCUMBENT_WORDS.test(rawName)) break;

        const parsed = holderName(rawName);
        if (parsed === null || hasUnsafeComma(parsed.full, parsed)) {
          unread += 1;
          break;
        }

        seenSingleRoles.add(role);
        const termStart = inferOrBlueBookTermStart({
          countyName,
          holderFull: parsed.full,
          termYear,
          readOn,
          ...(options !== undefined ? { options } : {}),
        });
        rows.push(
          directoryRow({
            directory: OR_BLUEBOOK_COUNTIES.key,
            unit: { state: 'OR', name: countyName, kind: 'county', county: null },
            officeTitle: role,
            holder: parsed,
            termStart,
            termEnd: termYearStr,
            selection: 'elected',
            unitSite: countySite,
            sourceUrl: pageUrl,
            quote: `${countyName} — ${role}: ${parsed.full} (${termYearStr})`,
            readOn,
          }),
        );
        break;
      }
    }
  }

  return { rows, unread };
}

/** Fetches the Oregon Blue Book County Government index and each county page through the fetcher. */
export async function readOregonBlueBookCounties(ctx: RunContext): Promise<DirectoryRead> {
  const indexRes = await fetchBody(ctx, OR_BLUEBOOK_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'OR',
  });
  if (indexRes.kind !== 'ok') return readFailure(OR_BLUEBOOK_COUNTIES.key, indexRes);

  const targets = parseOregonBlueBookIndex(Buffer.from(indexRes.bytes).toString('utf8'));
  if (targets.length === 0) {
    return { kind: 'format', directory: OR_BLUEBOOK_COUNTIES.key, url: OR_BLUEBOOK_INDEX_URL };
  }

  const rawRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;
  let unread = 0;

  let parseOptions: OrBlueBookParseOptions | undefined;
  const upcomingHandover = upcomingOrCountyHandover(ctx.today);
  if (upcomingHandover !== null) {
    const previousHoldersByCounty = new Map<string, Set<string>>();
    const novWinnersByCounty = new Map<string, Set<string>>();
    const stored = await readRosterState(ctx, 'OR', 'directories', StoredDirectoriesSchema).catch(
      () => null,
    );
    for (const row of stored?.payload.rows ?? []) {
      if (row.directory !== OR_BLUEBOOK_COUNTIES.key || row.name === null) continue;
      if (row.term_start !== null && row.term_start >= upcomingHandover) continue;
      const countyKey = row.unit_name.toLowerCase();
      const set = previousHoldersByCounty.get(countyKey) ?? new Set<string>();
      for (const reading of personNameReadings(row.name)) set.add(reading);
      previousHoldersByCounty.set(countyKey, set);
    }
    const electionYear = Number(upcomingHandover.slice(0, 4)) - 1;
    const novPrefix = `${String(electionYear)}-11-`;
    const results =
      (await loadStageRows(ctx, 's07-results', 'OR', 'results', BResultSchema).catch(() => null)) ??
      [];
    const allWinners = new Set<string>();
    for (const result of results) {
      if (result.kind !== 'general' || !result.election_date.startsWith(novPrefix)) continue;
      for (const candidate of result.candidates ?? []) {
        if (!candidate.winner) continue;
        for (const reading of personNameReadings(candidate.name)) allWinners.add(reading);
      }
    }
    if (allWinners.size > 0) novWinnersByCounty.set('*', allWinners);
    if (previousHoldersByCounty.size > 0 || novWinnersByCounty.size > 0) {
      parseOptions = { previousHoldersByCounty, novWinnersByCounty };
    }
  }

  for (const target of targets) {
    const res = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: MAX_PAGE_BYTES,
      state: 'OR',
    });
    if (res.kind === 'deferred') return { kind: 'deferred', directory: OR_BLUEBOOK_COUNTIES.key };
    if (res.kind === 'refused') {
      refused.push(target.url);
      continue;
    }
    if (res.kind !== 'ok') {
      failed.push(target.url);
      continue;
    }

    documents += 1;
    const html = Buffer.from(res.bytes).toString('utf8');
    const parsed = parseOregonBlueBookCountyPage(
      html,
      target.countyName,
      res.finalUrl,
      ctx.today,
      parseOptions,
    );
    rawRows.push(...parsed.rows);
    unread += parsed.unread;
  }

  rawRows.sort((a, b) =>
    byteOrder(`${a.unit.name}|${a.officeTitle ?? ''}`, `${b.unit.name}|${b.officeTitle ?? ''}`),
  );
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory: OR_BLUEBOOK_COUNTIES.key,
        url: refused[0] ?? OR_BLUEBOOK_INDEX_URL,
        status: null,
      };
    }
    return { kind: 'format', directory: OR_BLUEBOOK_COUNTIES.key, url: OR_BLUEBOOK_INDEX_URL };
  }

  return {
    kind: 'ok',
    directory: OR_BLUEBOOK_COUNTIES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
