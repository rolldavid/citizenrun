// North Dakota sitting county elected officials from the North Dakota Court System's Court
// Locations county directory (`https://www.ndcourts.gov/court-locations`).
//
// Each county courthouse page lists sitting county officers alongside court staff; only the five
// canonical single-office elected county titles (Auditor, Recorder, Sheriff, State's Attorney,
// Treasurer) are read. Court staff (Clerk of District Court, Court Recorder, Court Administrator,
// Magistrate) and combined-office labels (such as Auditor/Treasurer) are excluded. Street
// addresses, mailing addresses, phone numbers, fax numbers, and email addresses are ignored at
// parse and every output row passes `cleanRows`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { filterNdCountyRowsForTurnover, type NdExpectedWinner } from './nd-ndaco-commissioners.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const ND_COURT_LOCATIONS_URL = 'https://www.ndcourts.gov/court-locations';

export const ND_COURTS_OFFICERS: DirectorySource = {
  key: 'nd-courts-county-officers',
  state: 'ND',
  name: 'North Dakota Court System County Courthouse Directory (County Officers)',
  publisher: 'North Dakota Court System',
  url: ND_COURT_LOCATIONS_URL,
  hosts: ['www.ndcourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ndcourts.gov/disclaimer',
    sentence:
      'The information contained in this website is provided as a convenience to the public.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    "Official North Dakota Court System county courthouse directory covering all 53 counties; reads unambiguous single-office elected county officers (Sheriff, State's Attorney, Auditor, Treasurer, Recorder) while excluding court staff, combined offices, and all contact information.",
};

const MAX_PAGE_BYTES = 1_500_000;

const COUNTY_LABEL_RE = /^([A-Z][A-Za-z.' -]{1,35}) County$/u;

const NON_INCUMBENT_WORDS =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deputy|assistant|office|none|n\/a|unknown)\b/iu;

export type NorthDakotaCountyTarget = {
  readonly countyName: string;
  readonly url: string;
};

type CanonicalNdRole = 'Auditor' | 'Recorder' | 'Sheriff' | "State's Attorney" | 'Treasurer';

const EXACT_ROLE_MAP: ReadonlyMap<string, CanonicalNdRole> = new Map([
  ['auditor', 'Auditor'],
  ['county auditor', 'Auditor'],
  ['recorder', 'Recorder'],
  ['county recorder', 'Recorder'],
  ['sheriff', 'Sheriff'],
  ['county sheriff', 'Sheriff'],
  ["state's attorney", "State's Attorney"],
  ['states attorney', "State's Attorney"],
  ['treasurer', 'Treasurer'],
  ['county treasurer', 'Treasurer'],
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Canonical North Dakota county officer title for exact placement against ND county templates. */
export function northDakotaCourtOfficerTitle(unitName: string, role: string): string | null {
  if (!COUNTY_LABEL_RE.test(unitName)) return null;
  const canonical = EXACT_ROLE_MAP.get(role.toLowerCase().replace(/’/gu, "'"));
  if (canonical === undefined) return null;
  return `${unitName} ${canonical}`;
}

/** Extracts the 53 North Dakota county courthouse page URLs from the Court Locations index page. */
export function parseNorthDakotaCourtLocationsIndex(html: string): NorthDakotaCountyTarget[] {
  const $ = load(html);
  const seen = new Set<string>();
  const targets: NorthDakotaCountyTarget[] = [];

  for (const el of $('select option[value]').toArray()) {
    const label = words($(el).text());
    const match = COUNTY_LABEL_RE.exec(label);
    if (match === null) continue;

    const value = words($(el).attr('value') ?? '');
    if (!/^\/court-locations\/[a-z0-9-]+$/iu.test(value)) continue;

    const countyName = `${match[1] ?? ''} County`;
    if (seen.has(countyName)) continue;
    seen.add(countyName);

    targets.push({
      countyName,
      url: new URL(value, ND_COURT_LOCATIONS_URL).toString(),
    });
  }

  targets.sort((a, b) => byteOrder(a.countyName, b.countyName));
  return targets;
}

export type ReadNdCourtsOptions = {
  readonly winners?: readonly NdExpectedWinner[];
  readonly allowUnverifiedPostHandover?: boolean;
};

/** Parses one North Dakota county courthouse page into sitting county officer rows. */
export function parseNorthDakotaCountyPage(
  html: string,
  countyName: string,
  pageUrl: string,
  readOn: string,
  opts: ReadNdCourtsOptions = {},
): { readonly rows: DirectoryRow[]; readonly unread: number; readonly heldPostHandover: number } {
  const $ = load(html);
  const rawRows: DirectoryRow[] = [];
  const seenRoles = new Set<CanonicalNdRole>();
  let unread = 0;

  for (const p of $('p').toArray()) {
    const text = words($(p).text());
    if (!text.includes('-')) continue;

    const link = $(p).find('a[href]').first();
    let rawName: string;
    let rawRole: string;

    if (link.length > 0) {
      rawName = words(link.text());
      const afterLink = words(text.slice(text.indexOf(rawName) + rawName.length));
      const dashMatch = /^[-–—]\s*(.+)$/u.exec(afterLink);
      if (dashMatch === null) continue;
      rawRole = words(dashMatch[1] ?? '');
    } else {
      const splitMatch = /^(.+?)\s*[-–—]\s*(.+)$/u.exec(text);
      if (splitMatch === null) continue;
      rawName = words(splitMatch[1] ?? '');
      rawRole = words(splitMatch[2] ?? '');
    }

    const canonicalRole = EXACT_ROLE_MAP.get(rawRole.toLowerCase().replace(/’/gu, "'"));
    if (canonicalRole === undefined || seenRoles.has(canonicalRole)) continue;

    const cleanName = rawName.replace(/^(?:Hon\.?|Honorable)\s+/iu, '').trim();
    if (cleanName === '' || NON_INCUMBENT_WORDS.test(cleanName)) continue;

    const parsed = holderName(cleanName);
    if (parsed === null || hasUnsafeComma(parsed.full, parsed)) {
      unread += 1;
      continue;
    }

    seenRoles.add(canonicalRole);
    rawRows.push(
      directoryRow({
        directory: ND_COURTS_OFFICERS.key,
        unit: { state: 'ND', name: countyName, kind: 'county', county: null },
        officeTitle: canonicalRole,
        holder: parsed,
        selection: 'elected',
        sourceUrl: pageUrl,
        quote: `${countyName} — ${canonicalRole}: ${parsed.full}`,
        readOn,
      }),
    );
  }

  const filtered = filterNdCountyRowsForTurnover(rawRows, {
    readOn,
    ...(opts.winners !== undefined ? { winners: opts.winners } : {}),
    ...(opts.allowUnverifiedPostHandover !== undefined
      ? { allowUnverifiedPostHandover: opts.allowUnverifiedPostHandover }
      : {}),
  });

  return {
    rows: [...filtered.rows],
    unread,
    heldPostHandover: filtered.heldPostHandover,
  };
}

/** Fetches the North Dakota Court Locations index and each county courthouse page via the fetcher. */
export async function readNorthDakotaCourtOfficers(
  ctx: RunContext,
  opts: ReadNdCourtsOptions = {},
): Promise<DirectoryRead> {
  const indexRes = await fetchBody(ctx, ND_COURT_LOCATIONS_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'ND',
  });
  if (indexRes.kind !== 'ok') return readFailure(ND_COURTS_OFFICERS.key, indexRes);

  const targets = parseNorthDakotaCourtLocationsIndex(Buffer.from(indexRes.bytes).toString('utf8'));
  if (targets.length === 0) {
    return { kind: 'format', directory: ND_COURTS_OFFICERS.key, url: ND_COURT_LOCATIONS_URL };
  }

  const rawRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;
  let unread = 0;
  let heldPostHandover = 0;

  for (const target of targets) {
    const res = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: MAX_PAGE_BYTES,
      state: 'ND',
    });
    if (res.kind === 'deferred') return { kind: 'deferred', directory: ND_COURTS_OFFICERS.key };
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
    const parsed = parseNorthDakotaCountyPage(
      html,
      target.countyName,
      res.finalUrl,
      ctx.today,
      opts,
    );
    rawRows.push(...parsed.rows);
    unread += parsed.unread;
    heldPostHandover += parsed.heldPostHandover;
  }

  rawRows.sort((a, b) =>
    byteOrder(`${a.unit.name}|${a.officeTitle ?? ''}`, `${b.unit.name}|${b.officeTitle ?? ''}`),
  );
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    if (heldPostHandover > 0) {
      return { kind: 'not_found', directory: ND_COURTS_OFFICERS.key, url: ND_COURT_LOCATIONS_URL };
    }
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory: ND_COURTS_OFFICERS.key,
        url: refused[0] ?? ND_COURT_LOCATIONS_URL,
        status: null,
      };
    }
    return { kind: 'format', directory: ND_COURTS_OFFICERS.key, url: ND_COURT_LOCATIONS_URL };
  }

  return {
    kind: 'ok',
    directory: ND_COURTS_OFFICERS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
