// Texas sitting elected County Sheriffs, County Treasurers, County Judges, County Clerks, and
// official county websites from the Texas Secretary of State's Election Officials, Voter
// Registrars, and Office Holders directory (`www.sos.texas.gov/elections/election-officials-and-officeholders`).
//
// Scope:
// - Reads `Sheriff` (Tex. Const. art. V, § 23), `County treasurer` (Tex. Const. art. XVI, § 44),
//   `County judge` (Tex. Const. art. V, § 15), and `County clerk` (Tex. Const. art. V, § 20,
//   including combined `District & County Clerk` counties), plus each county's official website.
// - Intentionally omits Tax Assessor-Collector (covered by dedicated reader) and Voter
//   registration official / Early voting clerk (often appointed).
// - Street addresses, PO boxes, phones, faxes, and emails are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { TX_COURT_TERM_END } from './tx-courts.ts';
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

export const SOURCE_IDS = ['tx-sos-sheriffs-treasurers'] as const;

export const TX_SOS_DIRECTORY_URL =
  'https://www.sos.texas.gov/elections/election-officials-and-officeholders';

export const TX_SOS_COUNTY_OFFICERS: DirectorySource = {
  key: 'tx-sos-sheriffs-treasurers',
  state: 'TX',
  name: 'Texas Secretary of State County Sheriffs, Treasurers and County Websites',
  publisher: 'Texas Secretary of State',
  url: TX_SOS_DIRECTORY_URL,
  hosts: ['www.sos.texas.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.texas.gov/policies/disclaimer',
    sentence: 'The site disclaimer states no restriction on automated reading or reuse.',
    readOn: '2026-12-21',
  },
  fields: ['officeTitle', 'holder', 'selection', 'unitSite'],
  notes:
    'Reads sitting elected Texas County Sheriffs, County Treasurers, County Judges, County Clerks (including District & County Clerks), and official county website links from the Secretary of State directory. Appointed election roles and all street, phone, fax and email contact fields are never retained.',
};

export type TxSosOfficerRole = 'Sheriff' | 'County Treasurer' | 'County Judge' | 'County Clerk';

/**
 * Texas County Judge, County Clerk, and County Treasurer sit on the 2022–2026 gubernatorial-year
 * cycle whose terms end December 31, 2026 (Sheriff sits on the 2024–2028 cycle).
 */
const TX_SOS_2026_TERM_END_ROLES: ReadonlySet<string> = new Set([
  'County Judge',
  'County Clerk',
  'County Treasurer',
]);

/** Returns the statutory term end date for a Texas SOS county officer role subject to the January 2027 rollover, or null. */
export function txSosRoleTermEnd(role: string | null | undefined): string | null {
  return role !== null && role !== undefined && TX_SOS_2026_TERM_END_ROLES.has(role)
    ? TX_COURT_TERM_END
    : null;
}

const ROLE_SPECS = [
  {
    role: 'Sheriff' as const,
    badge: 'Sheriff',
    // Under Texas Constitution art. VIII, § 14, counties under 10,000 population combine
    // the elected Sheriff with ex-officio Tax Assessor-Collector duties.
    acceptedTitles: ['Sheriff', 'Sheriff/Tax Assessor-Collector'] as readonly string[],
  },
  {
    role: 'County Treasurer' as const,
    badge: 'County treasurer',
    acceptedTitles: ['County Treasurer'] as readonly string[],
  },
  {
    role: 'County Judge' as const,
    badge: 'County judge',
    acceptedTitles: ['County Judge'] as readonly string[],
  },
  {
    role: 'County Clerk' as const,
    badge: 'County clerk',
    // Under Texas Constitution art. V, § 20, counties under 8,000 population elect a single
    // combined District & County Clerk.
    acceptedTitles: ['County Clerk', 'District & County Clerk'] as readonly string[],
  },
] as const;

const ACCEPTED_TITLES_BY_ROLE: Readonly<Record<TxSosOfficerRole, readonly string[]>> =
  Object.freeze({
    Sheriff: ['sheriff', 'sheriff/tax assessor-collector'],
    'County Treasurer': ['county treasurer'],
    'County Judge': ['county judge'],
    'County Clerk': ['county clerk', 'district & county clerk'],
  });

const PAGE_SIZE = 50;
const MAX_PAGES = 10;
const MAX_BYTES = 2_000_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'wikipedia.org',
  'google.com',
  'texas.gov',
  'sos.texas.gov',
  'votetexas.gov',
  'txcourts.gov',
  'usa.gov',
]);

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|sheriff|treasurer|county|appointed|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

/** Builds the paginated Texas Secretary of State directory URL for one elected role. */
export function txSosRolePageUrl(badge: string, page: number): string {
  return `${TX_SOS_DIRECTORY_URL}?role=${encodeURIComponent(badge)}&page=${String(page)}`;
}

const STATE_TEXAS_SUBDOMAINS: ReadonlySet<string> = new Set([
  '',
  'www',
  'sos',
  'www.sos',
  'data',
  'comptroller',
  'gov',
  'dir',
  'capitol',
  'statutes.capitol',
  'sao',
  'sao.fraud',
  'veterans.portal',
]);

/** Validates an official Texas county website URL from the SOS directory card. */
export function officialTxCountyUrl(
  raw: string | null | undefined,
  countyName: string,
): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      if (blocked === 'texas.gov') {
        const sub = host === blocked ? '' : host.slice(0, -(blocked.length + 1));
        if (!STATE_TEXAS_SUBDOMAINS.has(sub)) continue;
      }
      return null;
    }
  }
  if (/\.(?:gov|us)$/u.test(host)) return url;
  const base = countyName.replace(/\s+County$/iu, '');
  const hostLetters = host.replace(/[^a-z]/gu, '');
  const fullLetters = base.toLowerCase().replace(/[^a-z]/gu, '');
  if (fullLetters.length >= 3 && hostLetters.includes(fullLetters)) return url;
  const tokens = base
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((token) => token.length >= 4);
  if (tokens.some((token) => hostLetters.includes(token))) return url;
  return null;
}

/** Maps a Texas SOS County Officer row to its canonical template title. */
export function txSosCountyOfficerTitle(unitName: string, role: string): string | null {
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  if (role === 'Sheriff') return `${unitName} Sheriff`;
  if (role === 'County Treasurer') return `${unitName} Treasurer`;
  if (role === 'County Judge') return `${unitName} Judge`;
  if (role === 'County Clerk') return `${unitName} Clerk`;
  return null;
}

export type ParsedTxSosCard = {
  readonly county: string;
  readonly role: TxSosOfficerRole;
  readonly nameRaw: string;
  readonly titleRaw: string;
  readonly websiteRaw: string | null;
};

/**
 * Parses one paginated HTML response from the Texas SOS county officials directory for `badge`.
 * Returns null if the page heading or card structure does not match the expected directory format.
 */
export function parseTxSosRolePage(
  html: string,
  spec: { readonly role: TxSosOfficerRole; readonly badge: string },
): { readonly cards: readonly ParsedTxSosCard[]; readonly totalFound: number | null } | null {
  const $ = load(html);
  const heading = words($('h1').text());
  if (heading !== 'Election Officials, Voter Registrars, and Office Holders') return null;

  // The site changes the letter case of its role labels, and repeats an unknown spelling of the
  // address as an extra option with the count 0. Compare without case and fail closed if more than
  // one matching option reports a positive count.
  const wanted = spec.badge.toLowerCase();
  const totals = $('select option')
    .toArray()
    .filter((option) => words($(option).attr('value') ?? '').toLowerCase() === wanted)
    .map((option) => /\((\d+)\)$/u.exec(words($(option).text()))?.[1])
    .filter((count) => count !== undefined)
    .map((count) => Number.parseInt(count, 10));
  if (totals.filter((count) => count > 0).length > 1) return null;
  const totalFound = totals.length > 0 ? Math.max(...totals) : null;

  const nodes = $('.election-official-page > .card').toArray();
  const cards: ParsedTxSosCard[] = [];

  for (const el of nodes) {
    const card = $(el);
    const badge = words(card.find('.ctop .badge').text());
    const county = words(card.children('h3.official-county').text());
    if (badge.toLowerCase() !== wanted || !/^[A-Za-z][A-Za-z .'-]+ County$/u.test(county)) {
      return null;
    }
    const nameRaw = words(card.children('.official-name').first().text());
    const titleRaw = words(card.children('.official-title').first().text());
    const href = card.find('.county-website a[href]').first().attr('href') ?? null;
    cards.push({
      county,
      role: spec.role,
      nameRaw,
      titleRaw,
      websiteRaw: href === null ? null : words(href),
    });
  }

  return { cards, totalFound };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseOfficerHolder(rawName: string) {
  // Normalize missing space after a closing nickname quote (e.g. `L. "Bo"Stallman III`),
  // requiring a letter before the quote so opening quotes before a nickname stay intact.
  const spaced = words(rawName).replace(/(?<=\p{L})(["”])(?=\p{Lu})/gu, '$1 ');
  const direct = holderName(spaced);
  if (direct !== null && !hasUnsafeComma(spaced, direct)) return direct;
  // Normalize multi-word parenthetical nicknames (e.g. `First M. (Nick Name) Last`) while
  // keeping the verbatim source spelling in the row quote.
  const withoutMultiParen = words(spaced.replace(/\([^()]*\s+[^()]*\)/gu, ' '));
  if (withoutMultiParen !== spaced) {
    const stripped = holderName(withoutMultiParen);
    if (stripped !== null && !hasUnsafeComma(withoutMultiParen, stripped)) return stripped;
  }
  return null;
}

/** Converts parsed Texas SOS officer cards into deduplicated `DirectoryRow` entries. */
export function buildTxSosOfficerRows(
  cards: readonly ParsedTxSosCard[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const bySeat = new Map<string, DirectoryRow | null>();
  const siteByCounty = new Map<string, { readonly url: string; readonly raw: string }>();
  const unread: string[] = [];

  for (const card of cards) {
    const validSite = officialTxCountyUrl(card.websiteRaw, card.county);
    if (
      validSite !== null &&
      !siteByCounty.has(card.county.toLowerCase()) &&
      card.websiteRaw !== null
    ) {
      siteByCounty.set(card.county.toLowerCase(), { url: validSite, raw: card.websiteRaw });
    }

    const acceptedTitles = ACCEPTED_TITLES_BY_ROLE[card.role];
    // The site writes the joint title both as `District & County Clerk` and `District and County Clerk`.
    const title = card.titleRaw.toLowerCase().replace(/\s+and\s+/gu, ' & ');
    if (!acceptedTitles.includes(title)) {
      if (card.titleRaw !== '') {
        unread.push(`${card.county} | ${card.role} | unexpected_title:${card.titleRaw}`);
      }
      continue;
    }

    const seatKey = `${card.county.toLowerCase()}|${card.role}`;
    if (card.nameRaw === '' || BLOCKED_NAME.test(card.nameRaw)) {
      if (card.nameRaw !== '') unread.push(`${card.county} | ${card.role} | ${card.nameRaw}`);
      continue;
    }
    const holder = parseOfficerHolder(card.nameRaw);
    if (holder === null) {
      unread.push(`${card.county} | ${card.role} | ${card.nameRaw}`);
      continue;
    }

    if (bySeat.has(seatKey)) {
      bySeat.set(seatKey, null);
      continue;
    }

    bySeat.set(
      seatKey,
      directoryRow({
        directory: TX_SOS_COUNTY_OFFICERS.key,
        unit: { state: 'TX', name: card.county, kind: 'county', county: null },
        officeTitle: card.role,
        holder,
        selection: 'elected',
        unitSite: validSite,
        sourceUrl: source.sourceUrl,
        quote: words(`${card.county} | ${card.role} | ${card.nameRaw}`),
        readOn: source.readOn,
      }),
    );
  }

  const rows = [...bySeat.values()].filter((row): row is DirectoryRow => row !== null);

  // If a county had a valid official website on a card whose holder was omitted or vacant,
  // still emit a unit-level website row so the official county website is preserved.
  const countiesWithSiteRow = new Set(
    rows.filter((row) => row.unitSite !== null).map((row) => row.unit.name.toLowerCase()),
  );
  for (const [countyKey, site] of siteByCounty) {
    if (countiesWithSiteRow.has(countyKey)) continue;
    const matchCard = cards.find((c) => c.county.toLowerCase() === countyKey);
    if (matchCard === undefined) continue;
    rows.push(
      directoryRow({
        directory: TX_SOS_COUNTY_OFFICERS.key,
        unit: { state: 'TX', name: matchCard.county, kind: 'county', county: null },
        unitSite: site.url,
        sourceUrl: source.sourceUrl,
        quote: words(`${matchCard.county} | ${site.raw}`),
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.officeTitle ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.officeTitle ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Reads sitting Texas County Sheriffs, County Treasurers, and county websites through the fetcher. */
export async function readTxSosCountyOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_SOS_COUNTY_OFFICERS.key;
  const allCards: ParsedTxSosCard[] = [];
  let documents = 0;

  for (const spec of ROLE_SPECS) {
    const roleCards: ParsedTxSosCard[] = [];
    let expectedTotal: number | null = null;

    for (let page = 0; page < MAX_PAGES; page++) {
      const url = txSosRolePageUrl(spec.badge, page);
      const file = await fetchBody(ctx, url, {
        class: 'adapter',
        maxBytes: MAX_BYTES,
        state: 'TX',
      });
      if (file.kind !== 'ok') return readFailure(directory, file);
      documents++;

      const html = new TextDecoder('utf-8').decode(file.bytes);
      const parsed = parseTxSosRolePage(html, spec);
      if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };
      if (page === 0) {
        if (parsed.cards.length === 0) return { kind: 'format', directory, url: file.finalUrl };
        expectedTotal = parsed.totalFound;
      }
      roleCards.push(...parsed.cards);
      if (parsed.cards.length < PAGE_SIZE) break;
      if (expectedTotal !== null && roleCards.length >= expectedTotal) break;
    }

    if (expectedTotal !== null && roleCards.length !== expectedTotal) {
      return { kind: 'format', directory, url: txSosRolePageUrl(spec.badge, 0) };
    }
    allCards.push(...roleCards);
  }

  const built = buildTxSosOfficerRows(allCards, {
    sourceUrl: TX_SOS_DIRECTORY_URL,
    readOn: ctx.today,
  });
  if (built === null || built.rows.length === 0) {
    return { kind: 'format', directory, url: TX_SOS_DIRECTORY_URL };
  }

  const clean = cleanRows(built.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, built.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...built.unread],
  };
}
