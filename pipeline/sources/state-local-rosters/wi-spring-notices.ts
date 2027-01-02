// Reader for official Wisconsin municipal and school district Type A Spring Election Notices
// (Wis. Stat. § 10.01(2)(a)) and Notifications of Noncandidacy (Form EL-163, Wis. Stat.
// §§ 8.10(2)(am), 120.06(6)(b)3) published directly on official local government websites.
//
// Delegates parsing, clerk-signature exclusion, school-vs-municipality disambiguation, April/May
// 2027 term-end resolution, and in-memory PII stripping to `extractWisconsinSpringNotice` in
// `pipeline/sources/statutory-notices.ts`.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'cheerio';
import { extractText, getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  WI_SPRING_2027_ELECTION_DATE,
  extractWisconsinSpringNotice,
} from '../statutory-notices.ts';
import type {
  WisconsinCandidateFilingEvent,
  WisconsinLocalFilingCalendar,
  WisconsinNoncandidacyFiling,
  WisconsinSpringNoticeExtraction,
  WisconsinTypeASeat,
  WisconsinTypeAUnit,
} from '../statutory-notices.ts';
import {
  detectMultiBodyCountyTypeANotice,
  parseWiMultiBodyTypeANotice,
} from '../../filings/adapters/wi-county-filings/parse.ts';
import type {
  WiMultiBodyTypeAGovernmentKind,
  WiScopedTypeAPosition,
} from '../../filings/adapters/wi-county-filings/parse.ts';
import { streamTransient } from './batch23-shared.ts';
import { cleanRows, countsOf, directoryRow, holderName, readFailure } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['wi-type-a-spring-notices'] as const;

export const WI_SPRING_NOTICES_FILE = 'wi-spring-notices.json';

const WiSpringNoticeSiteSchema = z.strictObject({
  censusKey: z.string().regex(/^census:\d+$/u),
  state: z.literal('WI'),
  county: z.string().min(1),
  unitKind: z.enum(['city', 'village', 'town', 'school']),
  unitName: z.string().min(1),
  format: z.enum(['html', 'pdf']),
  noticeUrl: z.url().startsWith('https://'),
  mentionsNoncandidacy: z.boolean(),
  nominationRoute: z.enum(['caucus', 'nomination_papers', 'unknown']).optional(),
  caucusDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/u)
    .nullable()
    .optional(),
  caucusTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/u)
    .nullable()
    .optional(),
});

export const WiSpringNoticesRegistrySchema = z.array(WiSpringNoticeSiteSchema).min(1);

export type WiSpringNoticeSite = z.infer<typeof WiSpringNoticeSiteSchema>;

export const WI_TYPE_A_SPRING_NOTICES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WI',
  name: 'Wisconsin Municipal and School District Type A Spring Election and Noncandidacy Notices',
  publisher: 'Wisconsin towns, villages, cities, and school districts',
  url: 'https://www.townofelba.com/news-and-notices/notice-of-spring-election-town-of-elba/',
  hosts: [],
  form: 'html',
  cadence: 'daily',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
  fields: ['officeTitle', 'seat', 'holder', 'termEnd', 'termYears', 'selection'],
  notes:
    'Reads official Wisconsin Type A Spring Election notices and Form EL-163 Notifications of Noncandidacy directly from verified municipal and school district websites. Strips contact PII in memory, excludes bottom clerk signatures and staff clerks, and keeps sitting incumbents in place until April 2027 even when noncandidacy is filed.',
};

/** Loads the verified Wisconsin municipal and school spring-notice registry from `data/wi-spring-notices.json`. */
export async function loadWiSpringNoticeSites(
  dir: string = dataDir(),
): Promise<readonly WiSpringNoticeSite[]> {
  const raw = await readFile(join(dir, WI_SPRING_NOTICES_FILE), 'utf8');
  return Object.freeze(WiSpringNoticesRegistrySchema.parse(JSON.parse(raw) as unknown));
}

function toDirectoryUnitKind(kind: WiSpringNoticeSite['unitKind']): DirectoryUnitKind {
  switch (kind) {
    case 'city':
      return 'city';
    case 'village':
      return 'village';
    case 'town':
      return 'town';
    case 'school':
      return 'school_district';
  }
}

/** Extracts line-preserved plain text from a municipal or school notice HTML document. */
export function extractHtmlNoticeText(html: string): string {
  const $ = load(html);
  $('script, style, noscript, nav, footer').remove();
  $('br, p, div, tr, li, h1, h2, h3, h4, h5, h6').each((_, el) => {
    $(el).append('\n');
  });
  $('td, th').each((_, el) => {
    $(el).append(' \t ');
  });
  return $.root()
    .text()
    .replace(/\u00a0/gu, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/gu, ' ').trim())
    .filter((line) => line !== '')
    .join('\n');
}

/** Extracts plain text from a PDF notice byte buffer using `unpdf`. */
export async function extractPdfNoticeText(bytes: Uint8Array): Promise<string> {
  const pdf = await getDocumentProxy(bytes);
  const extracted = await extractText(pdf, { mergePages: true });
  return Array.isArray(extracted.text) ? extracted.text.join('\n') : extracted.text;
}

function isPdfBytes(bytes: Uint8Array, contentType: string | null): boolean {
  if (contentType !== null && contentType.toLowerCase().includes('pdf')) return true;
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46
  );
}

function seatToDirectoryRow(
  site: WiSpringNoticeSite,
  seat: WisconsinTypeASeat,
  readOn: string,
  electionDate: string | null,
): DirectoryRow | null {
  const holder = seat.vacant || seat.incumbent === null ? null : holderName(seat.incumbent);
  if (!seat.vacant && holder === null) return null;
  const seatSummary = seat.seatLabel !== null ? `${seat.office} (${seat.seatLabel})` : seat.office;
  const quote = seat.vacant
    ? `${seatSummary}: Vacant (Spring Election ${electionDate ?? WI_SPRING_2027_ELECTION_DATE})`
    : `${seatSummary}: ${holder?.full ?? ''} (term ends ${seat.termEndDate ?? '2027-04'})`;
  return directoryRow({
    directory: SOURCE_IDS[0],
    unit: {
      state: 'WI',
      county: site.county,
      kind: toDirectoryUnitKind(site.unitKind),
      name: site.unitName,
    },
    officeTitle: seat.office,
    seat: seat.seatLabel,
    holder,
    termEnd: seat.termEndDate,
    termYears: seat.termYears,
    selection: 'elected',
    electionMonth: 4,
    electionYears: electionDate !== null ? [Number(electionDate.slice(0, 4))] : [2027],
    sourceUrl: site.noticeUrl,
    quote,
    readOn,
  });
}

export type VillageOptionalOffice = 'clerk' | 'treasurer' | 'constable';

export type VillageOptionalOfficeAssessment = {
  readonly censusKey: string;
  readonly unitName: string;
  readonly office: VillageOptionalOffice;
  readonly status: 'confirmed_elected' | 'not_confirmed_elected';
  /** False when omitted from a village's spring notice so no Jan 5 filing day is offered. */
  readonly offerFilingDay: boolean;
  readonly reason: 'listed_on_spring_notice' | 'omitted_from_village_spring_notice';
  readonly citation: string;
};

export type ScopedWiNoncandidacyEvent = WisconsinNoncandidacyFiling & {
  readonly censusKey: string;
  readonly county: string;
  readonly unitKind: WiSpringNoticeSite['unitKind'];
  readonly unitName: string;
  readonly sourceUrl: string;
};

export type ScopedWiCandidateFilingEvent = WisconsinCandidateFilingEvent & {
  readonly censusKey: string;
  readonly county: string;
  readonly unitKind: WiSpringNoticeSite['unitKind'];
  readonly unitName: string;
  readonly sourceUrl: string;
};

export type ParsedWiSpringSiteNotice = {
  readonly site: WiSpringNoticeSite;
  readonly extraction: WisconsinSpringNoticeExtraction;
  readonly rows: readonly DirectoryRow[];
  readonly noncandidacyFilings: readonly WisconsinNoncandidacyFiling[];
  readonly candidateFilings: readonly WisconsinCandidateFilingEvent[];
  readonly filingCalendar: WisconsinLocalFilingCalendar | null;
  readonly villageOptionalOffices: readonly VillageOptionalOfficeAssessment[];
  /** True when the hosted document is a multi-body county Type A notice (e.g. Brown / Marinette). */
  readonly isMultiBodyCountyNotice: boolean;
  /** Number of foreign-government seats blocked from being stamped with the hosting site's unit. */
  readonly foreignScopeBlockedCount: number;
  /**
   * Positions parsed with their own embedded governing unit separated from `hostingUrl` and
   * `publishingAuthority` when a multi-body county Type A notice is detected.
   */
  readonly scopedPositions: readonly WiScopedTypeAPosition[];
};

const VILLAGE_PRESIDENT_RE = /\b(?:village\s+)?president\b/iu;
const VILLAGE_TRUSTEE_RE = /\b(?:village\s+)?trustee\b/iu;
const VILLAGE_CLERK_RE = /\bclerk\b/iu;
const VILLAGE_TREASURER_RE = /\btreasurer\b/iu;
const VILLAGE_CONSTABLE_RE = /\bconstable\b/iu;
const NOTICE_ROSTER_START_RE =
  /(?:present|current)\s+incum-?\s?bents?|the\s+following\s+(?:municipal\s+)?officers?\s+are\s+to\s+be\s+elected|positions\s+are\s+up\s+for\s+election/iu;
const NOTICE_ROSTER_END_RE =
  /\b(?:done\s+in\s+the\s+|dated\s+this|given\s+under|posted\s+on|published\s+on|acceptable\s+photo\s+id|further\s+information|additional\s+information|office\s+of\s+the\s+(?:village|municipal)\s+clerk|(?:village|municipal)\s+clerk'?s?\s+office|nomination\s+papers\s+may\s+be\s+obtained)\b/iu;

function extractVillageNoticeOfficeRosterText(rawText: string): string {
  const start = NOTICE_ROSTER_START_RE.exec(rawText);
  if (start === null) return '';
  const afterStart = rawText.slice(
    start.index + start[0].length,
    start.index + start[0].length + 2200,
  );
  const end = NOTICE_ROSTER_END_RE.exec(afterStart);
  return end !== null ? afterStart.slice(0, end.index) : afterStart;
}

/**
 * Compares a Wisconsin village's Type A spring election notice against the optional statutory
 * village posts (clerk, treasurer, constable). Under Wis. Stat. §§ 61.195 and 61.197, villages
 * may appoint the clerk and treasurer and may abolish the constable. When a village's spring
 * notice lists its president or trustees without clerk, treasurer, or constable, each omitted post
 * is marked `not_confirmed_elected` with `offerFilingDay: false` (rather than deleted, since a
 * three- or four-year term can skip one cycle).
 */
export function assessVillageOptionalOffices(
  site: Pick<WiSpringNoticeSite, 'censusKey' | 'unitKind' | 'unitName'>,
  extraction: WisconsinSpringNoticeExtraction,
  rawText = '',
): readonly VillageOptionalOfficeAssessment[] {
  if (site.unitKind !== 'village') return [];
  const municipalNotices = extraction.typeANotices.filter((notice) => !notice.isSchoolNotice);
  if (municipalNotices.length === 0) return [];

  const seatOffices = municipalNotices.flatMap((notice) => notice.seats.map((seat) => seat.office));
  if (seatOffices.length === 0) return [];

  const listsPresident = seatOffices.some((office) => VILLAGE_PRESIDENT_RE.test(office));
  const listsTrustees = seatOffices.some((office) => VILLAGE_TRUSTEE_RE.test(office));
  if (!listsPresident && !listsTrustees) return [];

  const rosterSectionText = rawText === '' ? '' : extractVillageNoticeOfficeRosterText(rawText);
  const checks: readonly (readonly [VillageOptionalOffice, RegExp])[] = [
    ['clerk', VILLAGE_CLERK_RE],
    ['treasurer', VILLAGE_TREASURER_RE],
    ['constable', VILLAGE_CONSTABLE_RE],
  ];

  return checks.map(([office, pattern]) => {
    const listed =
      seatOffices.some((title) => pattern.test(title)) ||
      (rosterSectionText !== '' && pattern.test(rosterSectionText));
    if (listed) {
      return {
        censusKey: site.censusKey,
        unitName: site.unitName,
        office,
        status: 'confirmed_elected',
        offerFilingDay: true,
        reason: 'listed_on_spring_notice',
        citation: 'Wis. Stat. 61.19',
      };
    }
    return {
      censusKey: site.censusKey,
      unitName: site.unitName,
      office,
      status: 'not_confirmed_elected',
      offerFilingDay: false,
      reason: 'omitted_from_village_spring_notice',
      citation: 'Wis. Stat. 61.195, 61.197',
    };
  });
}

function normalizeUnitNameForScope(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(?:town|village|city)\s+of\s+/gu, '')
    .replace(
      /\b(?:area|unified|community|joint|union\s+high)?\s*school\s+district(?:\s+of)?\b/gu,
      '',
    )
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function siteKindToMultiBodyKind(
  kind: WiSpringNoticeSite['unitKind'],
): WiMultiBodyTypeAGovernmentKind {
  return kind === 'school' ? 'school_district' : kind;
}

function embeddedUnitMatchesSite(
  site: WiSpringNoticeSite,
  govKind: WiMultiBodyTypeAGovernmentKind | WisconsinTypeAUnit['kind'],
  govName: string,
): boolean {
  const expectedKind = siteKindToMultiBodyKind(site.unitKind);
  const actualKind = govKind === 'school' ? 'school_district' : govKind;
  if (actualKind !== expectedKind) return false;
  return normalizeUnitNameForScope(govName) === normalizeUnitNameForScope(site.unitName);
}

function scopedPositionToDirectoryRow(
  site: WiSpringNoticeSite,
  position: WiScopedTypeAPosition,
  readOn: string,
): DirectoryRow | null {
  const holder =
    position.vacant || position.incumbentName === null ? null : holderName(position.incumbentName);
  if (!position.vacant && holder === null) return null;
  const seatSummary =
    position.seatLabel !== null
      ? `${position.officeTitle} (${position.seatLabel})`
      : position.officeTitle;
  const quote = position.vacant
    ? `${seatSummary}: Vacant (Spring Election ${position.electionDate})`
    : `${seatSummary}: ${holder?.full ?? ''} (term ends ${position.termEndDate ?? '2027-04'})`;
  return directoryRow({
    directory: SOURCE_IDS[0],
    unit: {
      state: 'WI',
      county: position.county,
      kind: toDirectoryUnitKind(site.unitKind),
      name: position.governingUnit.name,
    },
    officeTitle: position.officeTitle,
    seat: position.seatLabel,
    holder,
    termEnd: position.termEndDate,
    termYears: position.termYears,
    selection: 'elected',
    electionMonth: 4,
    electionYears: [Number(position.electionDate.slice(0, 4))],
    sourceUrl: position.hostingUrl,
    quote,
    readOn,
    ...(position.vacant ? { vacant: true } : {}),
  });
}

/**
 * Parses extracted notice text (or raw HTML) for one verified Wisconsin unit into `DirectoryRow`s
 * (Type A incumbents & explicit vacant seats) plus structured EL-163 noncandidacy filings and
 * direct school candidate filing events.
 *
 * Enforces the multi-body county Type A scope guard: refuses to stamp the hosting `site`'s unit
 * onto foreign-government rows when a town or school website hosts a county-wide combined Type A
 * PDF (e.g. Brown County or Marinette County), separating publishing authority / hosting URL from
 * each seat's own governing unit.
 */
export function parseWiSpringSiteNoticeText(
  site: WiSpringNoticeSite,
  rawText: string,
  readOn: string,
): ParsedWiSpringSiteNotice {
  const fallbackUnit: WisconsinTypeAUnit = { kind: site.unitKind, name: site.unitName };
  const extraction = extractWisconsinSpringNotice(rawText, {
    fallbackUnit,
    sourceUrl: site.noticeUrl,
  });

  // Multi-body county Type A scope guard BEFORE seatToDirectoryRow attributes site's unit.
  const multiBody = detectMultiBodyCountyTypeANotice(rawText, site.county);
  if (multiBody.isMultiBody) {
    const parsedCounty = parseWiMultiBodyTypeANotice({
      text: rawText,
      countyName: multiBody.countyHint ?? site.county,
      publishingAuthority: `${multiBody.countyHint ?? site.county} County Clerk`,
      hostingUrl: site.noticeUrl,
    });
    const rows: DirectoryRow[] = [];
    let foreignScopeBlockedCount = 0;

    for (const pos of parsedCounty.positions) {
      if (embeddedUnitMatchesSite(site, pos.governingUnit.kind, pos.governingUnit.name)) {
        const row = scopedPositionToDirectoryRow(site, pos, readOn);
        if (row !== null) rows.push(row);
      } else {
        // Refuse to stamp the hosting site's unit onto foreign-government rows!
        foreignScopeBlockedCount += 1;
      }
    }

    return {
      site,
      extraction,
      rows: cleanRows(rows).rows,
      noncandidacyFilings: [],
      candidateFilings: [],
      filingCalendar: extraction.filingCalendar ?? null,
      villageOptionalOffices: [],
      isMultiBodyCountyNotice: true,
      foreignScopeBlockedCount,
      scopedPositions: parsedCounty.positions,
    };
  }

  const rows: DirectoryRow[] = [];
  let foreignScopeBlockedCount = 0;
  for (const notice of extraction.typeANotices) {
    // Guard against a municipal site inadvertently hosting a school district notice or another unit's notice
    if (notice.isSchoolNotice && site.unitKind !== 'school') {
      foreignScopeBlockedCount += notice.seats.length;
      continue;
    }
    if (
      notice.unitSure &&
      notice.unit !== null &&
      !embeddedUnitMatchesSite(site, notice.unit.kind, notice.unit.name)
    ) {
      foreignScopeBlockedCount += notice.seats.length;
      continue;
    }
    for (const seat of notice.seats) {
      const row = seatToDirectoryRow(site, seat, readOn, notice.electionDate);
      if (row !== null) rows.push(row);
    }
  }

  const noncandidacyFilings: WisconsinNoncandidacyFiling[] = [];
  for (const nc of extraction.noncandidacyNotices) {
    if (nc.isSchoolNotice && site.unitKind !== 'school') continue;
    noncandidacyFilings.push(...nc.filings);
  }

  const candidateFilings: WisconsinCandidateFilingEvent[] = [];
  for (const cf of extraction.candidateFilings ?? []) {
    if (cf.isSchoolNotice && site.unitKind !== 'school') continue;
    candidateFilings.push(cf);
  }

  return {
    site,
    extraction,
    rows: cleanRows(rows).rows,
    noncandidacyFilings,
    candidateFilings,
    filingCalendar: extraction.filingCalendar ?? null,
    villageOptionalOffices: assessVillageOptionalOffices(site, extraction, rawText),
    isMultiBodyCountyNotice: false,
    foreignScopeBlockedCount,
    scopedPositions: [],
  };
}

export type WiSpringDirectoryRead =
  | (Extract<DirectoryRead, { readonly kind: 'ok' }> & {
      readonly noncandidacyFilings: readonly ScopedWiNoncandidacyEvent[];
      readonly candidateFilings: readonly ScopedWiCandidateFilingEvent[];
      readonly foreignScopeBlockedCount: number;
    })
  | Exclude<DirectoryRead, { readonly kind: 'ok' }>;

export type WiSpringNoticesReadWithEvents = {
  readonly read: WiSpringDirectoryRead;
  readonly noncandidacyFilings: readonly ScopedWiNoncandidacyEvent[];
  readonly candidateFilings: readonly ScopedWiCandidateFilingEvent[];
  readonly filingCalendars: readonly {
    readonly censusKey: string;
    readonly unitName: string;
    readonly sourceUrl: string;
    readonly calendar: WisconsinLocalFilingCalendar;
  }[];
  readonly villageOptionalOffices: readonly VillageOptionalOfficeAssessment[];
  readonly foreignScopeBlockedCount: number;
};

/**
 * Fetches and parses the verified Wisconsin municipal and school spring-election notices,
 * returning both the directory read (with sitting incumbents intact under the empty-seat guard)
 * and forwarded noncandidacy / direct candidate filing events cleanly separated.
 */
export async function readWiSpringNoticesWithEvents(
  ctx: RunContext,
  sites?: readonly WiSpringNoticeSite[],
): Promise<WiSpringNoticesReadWithEvents> {
  const catalog = sites ?? (await loadWiSpringNoticeSites());
  const allRows: DirectoryRow[] = [];
  const allNoncandidacy: ScopedWiNoncandidacyEvent[] = [];
  const allCandidateFilings: ScopedWiCandidateFilingEvent[] = [];
  const filingCalendars: {
    readonly censusKey: string;
    readonly unitName: string;
    readonly sourceUrl: string;
    readonly calendar: WisconsinLocalFilingCalendar;
  }[] = [];
  const villageOptionalOffices: VillageOptionalOfficeAssessment[] = [];
  let foreignScopeBlockedCount = 0;
  const refused: string[] = [];
  const failed: string[] = [];
  const decoder = new TextDecoder('utf-8');
  let pagesRead = 0;

  for (const site of catalog) {
    const res = await streamTransient(ctx, site.noticeUrl, 'WI', 6_000_000);
    if (res.kind === 'refused') {
      refused.push(site.noticeUrl);
      continue;
    }
    if (res.kind !== 'ok') {
      failed.push(site.noticeUrl);
      continue;
    }
    pagesRead += 1;

    let rawContent: string;
    try {
      rawContent =
        site.format === 'pdf' || isPdfBytes(res.bytes, null)
          ? await extractPdfNoticeText(res.bytes)
          : decoder.decode(res.bytes);
    } catch {
      failed.push(site.noticeUrl);
      continue;
    }

    const parsed = parseWiSpringSiteNoticeText(site, rawContent, ctx.today);
    allRows.push(...parsed.rows);
    foreignScopeBlockedCount += parsed.foreignScopeBlockedCount;
    villageOptionalOffices.push(...parsed.villageOptionalOffices);

    for (const nc of parsed.noncandidacyFilings) {
      allNoncandidacy.push({
        ...nc,
        censusKey: site.censusKey,
        county: site.county,
        unitKind: site.unitKind,
        unitName: site.unitName,
        sourceUrl: site.noticeUrl,
      });
    }
    for (const cf of parsed.candidateFilings) {
      allCandidateFilings.push({
        ...cf,
        censusKey: site.censusKey,
        county: site.county,
        unitKind: site.unitKind,
        unitName: site.unitName,
        sourceUrl: site.noticeUrl,
      });
    }
    if (parsed.filingCalendar !== null) {
      filingCalendars.push({
        censusKey: site.censusKey,
        unitName: site.unitName,
        sourceUrl: site.noticeUrl,
        calendar: parsed.filingCalendar,
      });
    }
  }

  if (pagesRead === 0 && failed.length > 0 && refused.length === 0) {
    const failedRead = readFailure(SOURCE_IDS[0], {
      kind: 'fetch_error',
      url: catalog[0]?.noticeUrl ?? WI_TYPE_A_SPRING_NOTICES.url,
    });
    const read: WiSpringDirectoryRead =
      failedRead.kind === 'ok'
        ? {
            ...failedRead,
            noncandidacyFilings: [],
            candidateFilings: [],
            foreignScopeBlockedCount: 0,
          }
        : failedRead;
    return {
      read,
      noncandidacyFilings: [],
      candidateFilings: [],
      filingCalendars: [],
      villageOptionalOffices: [],
      foreignScopeBlockedCount: 0,
    };
  }

  const cleaned = cleanRows(allRows);
  const read: WiSpringDirectoryRead = {
    kind: 'ok',
    directory: SOURCE_IDS[0],
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pagesRead, cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
    noncandidacyFilings: allNoncandidacy,
    candidateFilings: allCandidateFilings,
    foreignScopeBlockedCount,
  };
  return {
    read,
    noncandidacyFilings: allNoncandidacy,
    candidateFilings: allCandidateFilings,
    filingCalendars,
    villageOptionalOffices,
    foreignScopeBlockedCount,
  };
}

/**
 * Fetches and parses the verified Wisconsin municipal and school spring-election notices.
 * Respects per-host robots.txt via `streamTransient`, never persists raw pages to storage,
 * skips refused or failed hosts cleanly without clearing prior data, strips personal contact
 * data in memory, and forwards extracted noncandidacy & filing events without emptying sitting seats.
 */
export async function readWiSpringNotices(
  ctx: RunContext,
  sites?: readonly WiSpringNoticeSite[],
): Promise<WiSpringDirectoryRead> {
  const result = await readWiSpringNoticesWithEvents(ctx, sites);
  return result.read;
}
