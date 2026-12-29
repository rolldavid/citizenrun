// Louisiana sitting elected District Attorneys and official District Attorney office websites
// from the Louisiana District Attorneys Association (LDAA) public roster
// (`www.ldaa.org/find-your-prosecutor`). Under La. Const. art. V, § 26, Louisiana elects one
// District Attorney in each of its 42 Judicial Districts (including Orleans Parish) for a
// six-year term.
//
// Reads only the parish-to-district mapping, District Attorney heading, and optional office
// website link from each `x-show="district === N"` panel; street addresses, cities, ZIP codes,
// and phone numbers are never retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { ordinal } from './al-ops-attorneys.ts';
import {
  laDistrictAttorneyTermDates,
  loadLaAutumnWinners,
  mergeLaAutumnWinners,
} from './la-officials.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['la-ldaa-attorneys'] as const;

export const LA_LDAA_DIRECTORY_URL = 'https://www.ldaa.org/find-your-prosecutor';
export const LA_DISTRICT_COUNT = 42;

export const LA_LDAA_ATTORNEYS: DirectorySource = {
  key: 'la-ldaa-attorneys',
  state: 'LA',
  name: 'Louisiana District Attorneys Association Roster',
  publisher: 'Louisiana District Attorneys Association (LDAA)',
  url: LA_LDAA_DIRECTORY_URL,
  hosts: ['www.ldaa.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ldaa.org/privacy-policy',
    sentence:
      'The LDAA Privacy Policy states that the site is a publicly accessible website and sets no limit on automated reading or reuse of public officer listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'officePage', 'selection', 'termEnd'],
  notes:
    'Public statewide roster of sitting elected Louisiana District Attorneys and office websites across all 42 judicial districts (64 parishes). Street addresses and phone numbers are dropped at parse.',
};

const MAX_BYTES = 1_000_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|district\s+attorney|n\/a)\b/iu;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'ldaa.org',
  'fluxconsole.com',
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'google.com',
]);

const IsoDateSchema = z.iso.date();

/** Canonical Louisiana Judicial District Attorney title. */
export function laLdaaAttorneyTitle(_unitName: string, role: string): string | null {
  if (/^District Attorney, \d+(?:st|nd|rd|th) Judicial District$/u.test(role)) return role;
  if (role === 'Orleans Parish District Attorney') return role;
  return null;
}

function validatedOfficeUrl(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = words(raw);
  if (trimmed === '' || trimmed.startsWith('mailto:') || trimmed.startsWith('tel:')) return null;
  const url = officialUrl(trimmed);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

/**
 * Statutory term end date for sitting Louisiana District Attorneys on the LDAA roster read on
 * `readOn` (La. Const. art. V, § 26; R.S. 16:1): six-year cycles elected in 2020, 2026, 2032...
 * starting on the second Monday in January following the election. Within the transition window
 * immediately after handover (through March 31 of a handover year), the LDAA roster still carries
 * the outgoing term's end date so outgoing prosecutors leave cleanly on handover day while
 * certified autumn winners take office under `la-ldaa-attorneys`.
 */
export function laLdaaTermEndForReadDate(readOn: string): string {
  const year = Number(readOn.slice(0, 4));
  // Election years are 2020 + 6k (2020, 2026, 2032, ...); terms start in year + 1 (2021, 2027, 2033).
  const cycleIndex = Math.floor((year - 2021) / 6);
  const candidateElectionYear = 2020 + Math.max(0, cycleIndex) * 6;
  const candidate = laDistrictAttorneyTermDates(candidateElectionYear);
  if (readOn <= `${String(candidateElectionYear + 1)}-03-31` && candidateElectionYear > 2020) {
    return laDistrictAttorneyTermDates(candidateElectionYear - 6).termEnd;
  }
  return candidate.termEnd;
}

/**
 * Parses the LDAA Find Your Prosecutor HTML page into `DirectoryRow` entries across Louisiana's
 * 42 Judicial Districts (including Orleans Parish).
 */
export function parseLaLdaaAttorneysHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly termEnd?: string | null },
  minDistricts = 38,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const termEnd =
    source.termEnd !== undefined ? source.termEnd : laLdaaTermEndForReadDate(source.readOn);
  const $ = load(html);

  // Build district number -> sorted unique parish names from the parish `<select>` dropdown.
  const districtParishes = new Map<number, Set<string>>();
  for (const opt of $('select option[value]').toArray()) {
    const val = words($(opt).attr('value') ?? '');
    if (!/^\d{1,2}$/u.test(val)) continue;
    const distNum = Number(val);
    const label = words($(opt).text())
      .replace(/\s*[-–]\s*[^-–]+$/u, '')
      .trim();
    if (!/\bParish$/iu.test(label)) continue;
    const set = districtParishes.get(distNum) ?? new Set<string>();
    set.add(label);
    districtParishes.set(distNum, set);
  }

  const seen = new Set<number>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('[x-show]').toArray()) {
    const xShow = words($(el).attr('x-show') ?? '');
    const m = /^district\s*===\s*(\d{1,2})$/u.exec(xShow);
    if (m === null) continue;
    const distNum = Number(m[1]);
    if (!Number.isInteger(distNum) || distNum < 1 || distNum > 50 || seen.has(distNum)) continue;
    seen.add(distNum);

    const rawName = words($(el).find('h2').first().text())
      .replace(/^(?:hon\.?|honorable|district\s+attorney)\s+/iu, '')
      .replace(/,\s*(II|III|IV|V|VI)\.$/u, ', $1')
      .replace(/\s+,/gu, ',')
      .trim();
    if (rawName === '' || BLOCKED_NAME.test(rawName)) continue;

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`District ${String(distNum)} | ${rawName}`);
      continue;
    }

    let officePage: string | null = null;
    for (const a of $(el).find('a[href]').toArray()) {
      const candidate = validatedOfficeUrl($(a).attr('href'));
      if (candidate !== null) {
        officePage = candidate;
        break;
      }
    }

    const parishes = [...(districtParishes.get(distNum) ?? [])].sort();
    const isOrleans = parishes.length === 1 && parishes[0]?.toLowerCase() === 'orleans parish';
    const unitName = isOrleans ? 'Orleans Parish' : `${ordinal(distNum)} Judicial District`;
    const unitKind = isOrleans ? 'county' : 'special_district';
    const officeTitle = isOrleans
      ? 'Orleans Parish District Attorney'
      : `District Attorney, ${unitName}`;
    const parishSuffix = parishes.length > 0 ? ` (${parishes.join(', ')})` : '';

    rows.push(
      directoryRow({
        directory: LA_LDAA_ATTORNEYS.key,
        unit: { state: 'LA', name: unitName, kind: unitKind, county: null },
        officeTitle,
        holder,
        officePage,
        termEnd,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${officeTitle}${parishSuffix} | ${rawName}`),
        readOn: source.readOn,
      }),
    );
  }

  if (seen.size < minDistricts) return null;

  rows.sort((a, b) => {
    const numA = Number.parseInt(/\d+/u.exec(a.officeTitle ?? '')?.[0] ?? '999', 10);
    const numB = Number.parseInt(/\d+/u.exec(b.officeTitle ?? '')?.[0] ?? '999', 10);
    return numA - numB || (a.unit.name < b.unit.name ? -1 : a.unit.name > b.unit.name ? 1 : 0);
  });
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Louisiana District Attorneys Association roster through the fetcher. */
export async function readLaLdaaAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = LA_LDAA_ATTORNEYS.key;
  const file = await fetchBody(ctx, LA_LDAA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'LA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseLaLdaaAttorneysHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const autumnWinners = await loadLaAutumnWinners(ctx, LA_LDAA_ATTORNEYS.key);
  const merged = mergeLaAutumnWinners(parsed.rows, autumnWinners, ctx.today).filter(
    (row) => row.termEnd === null || row.termEnd >= ctx.today,
  );
  const clean = cleanRows(merged);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
