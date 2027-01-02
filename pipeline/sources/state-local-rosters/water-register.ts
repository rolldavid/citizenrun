// State drinking water register (SDWIS Drinking Water Watch) reader for matched municipal and
// water-board systems across Oklahoma, Illinois, Mississippi, Georgia, and Wyoming.
//
// Reads only matched system detail pages (`JSP/WaterSystemDetail.jsp?<page_query>`) at a polite
// 1-page-per-3-seconds pace, strictly in memory (`transientStream: true`). From the `Points of
// Contact` table it retains ONLY person name and qualifying elected title while discarding all
// phone numbers, street addresses, P.O. boxes, and email addresses while reading.
//
// CRITICAL GUARDS:
// - Water register pages print NO date or term end -> EVERY emitted row sets
//   `requiresSecondProof: true` and `asOf: null` (with `readOn` recorded). Names are NEVER
//   published solo; use `corroborateWaterRegisterRows` to require a matching second source.
// - On municipal pages, keeps ONLY `MAYOR` and `VILLAGE PRESIDENT` (never `CHAIRMAN`, which on a
//   town water page denotes a water trust lead rather than the town mayor). On water-board /
//   special-district pages, keeps `PRESIDENT` or `CHAIRMAN`. Excludes `VICE`, `PRO TEM`, `PAST`,
//   `SECRETARY`, `ACTING`, and staff roles.
// - In Oklahoma, also extracts `The Honorable <NAME>, Mayor` from the contact address block while
//   immediately discarding the street/box/city/zip.
// - If two distinct mayors appear on one system page, BOTH are held.
// - Oklahoma municipal boards re-select their mayor after 2027-04-06 -> Oklahoma water-register
//   mayors are dropped on/after `2027-04-06` until freshly refreshed strictly after that vote.
// - Wyoming requires warming up the start page and submitting the search form first to obtain a
//   session cookie; stops immediately after 5 consecutive detail pages with no contacts.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseRosterPerson, titleCasePlace } from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = [
  'ok-water-register',
  'il-water-register',
  'ms-water-register',
  'ga-water-register',
  'wy-water-register',
] as const;

export type WaterRegisterSourceId = (typeof SOURCE_IDS)[number];

/** Minimum delay between detail page requests to a state drinking water register (1 page / 3s). */
export const WATER_REGISTER_PACE_MS = 3_000;

/**
 * Oklahoma municipal boards re-elect / re-select their mayor after 2027-04-06. Any Oklahoma
 * water-register mayor read on or before this date is dropped on/after `2027-04-06` until
 * refreshed strictly after the vote.
 */
export const OK_WATER_REGISTER_CUTOFF = '2027-04-06';

/** Consecutive empty-contact detail pages that abort a read (protects session-gated WY DWW). */
export const WATER_REGISTER_MAX_EMPTY_STREAK = 5;

const MAX_PAGE_BYTES = 8_000_000;
const IsoDateSchema = z.iso.date();

export type WaterRegisterStateConfig = {
  readonly source: DirectorySource;
  readonly state: 'OK' | 'IL' | 'MS' | 'GA' | 'WY';
  readonly baseUrl: string;
  readonly requiresSessionWarmup: boolean;
  readonly maxEmptyStreak: number;
};

export const WATER_REGISTER_SOURCES: Readonly<
  Record<WaterRegisterStateConfig['state'], WaterRegisterStateConfig>
> = {
  OK: {
    state: 'OK',
    baseUrl: 'https://sdwis.deq.state.ok.us/DWW/',
    requiresSessionWarmup: false,
    maxEmptyStreak: WATER_REGISTER_MAX_EMPTY_STREAK,
    source: {
      key: 'ok-water-register',
      state: 'OK',
      name: 'Oklahoma Department of Environmental Quality — Drinking Water Watch Contacts',
      publisher: 'Oklahoma Department of Environmental Quality',
      url: 'https://sdwis.deq.state.ok.us/DWW/',
      hosts: ['sdwis.deq.state.ok.us'],
      form: 'html',
      cadence: 'monthly',
      terms: {
        decision: 'allow',
        url: 'https://oklahoma.gov/deq.html',
        sentence:
          'Public Oklahoma Drinking Water Watch register published by the Department of Environmental Quality.',
        readOn: '2026-12-29',
      },
      fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'requiresSecondProof'],
      notes:
        'Reads matched Oklahoma community water system detail pages at 1 page per 3 seconds in memory, keeping only mayor name and title (including The Honorable NAME, Mayor lines) while discarding all addresses, phones, and emails. Undated: requires second-proof corroboration and drops pre-vote mayors on/after 2027-04-06 until refreshed.',
    },
  },
  IL: {
    state: 'IL',
    baseUrl: 'https://water.epa.state.il.us/dww/',
    requiresSessionWarmup: false,
    maxEmptyStreak: WATER_REGISTER_MAX_EMPTY_STREAK,
    source: {
      key: 'il-water-register',
      state: 'IL',
      name: 'Illinois Environmental Protection Agency — Drinking Water Watch Contacts',
      publisher: 'Illinois Environmental Protection Agency',
      url: 'https://water.epa.state.il.us/dww/',
      hosts: ['water.epa.state.il.us'],
      form: 'html',
      cadence: 'monthly',
      terms: {
        decision: 'allow',
        url: 'https://epa.illinois.gov/',
        sentence:
          'Public Illinois Drinking Water Watch register published by the Illinois Environmental Protection Agency.',
        readOn: '2026-12-29',
      },
      fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'requiresSecondProof'],
      notes:
        'Reads matched Illinois municipal water system detail pages at 1 page per 3 seconds in memory, extracting only mayor or village president name and title while stripping all contact fields. Undated: requires second-proof corroboration.',
    },
  },
  MS: {
    state: 'MS',
    baseUrl: 'https://apps.msdh.ms.gov/DWW/',
    requiresSessionWarmup: false,
    maxEmptyStreak: WATER_REGISTER_MAX_EMPTY_STREAK,
    source: {
      key: 'ms-water-register',
      state: 'MS',
      name: 'Mississippi State Department of Health — Drinking Water Watch Contacts',
      publisher: 'Mississippi State Department of Health',
      url: 'https://apps.msdh.ms.gov/DWW/',
      hosts: ['apps.msdh.ms.gov'],
      form: 'html',
      cadence: 'monthly',
      terms: {
        decision: 'allow',
        url: 'https://msdh.ms.gov/',
        sentence:
          'Public Mississippi Drinking Water Watch register published by the State Department of Health.',
        readOn: '2026-12-29',
      },
      fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'requiresSecondProof'],
      notes:
        'Reads matched Mississippi municipal water system detail pages at 1 page per 3 seconds in memory, keeping only mayor name and title while stripping all contact details. Undated: requires second-proof corroboration.',
    },
  },
  GA: {
    state: 'GA',
    baseUrl: 'https://gadrinkingwater.net/DWWPUB/',
    requiresSessionWarmup: false,
    maxEmptyStreak: WATER_REGISTER_MAX_EMPTY_STREAK,
    source: {
      key: 'ga-water-register',
      state: 'GA',
      name: 'Georgia Environmental Protection Division — Drinking Water Watch Contacts',
      publisher: 'Georgia Environmental Protection Division',
      url: 'https://gadrinkingwater.net/DWWPUB/',
      hosts: ['gadrinkingwater.net'],
      form: 'html',
      cadence: 'monthly',
      terms: {
        decision: 'allow',
        url: 'https://epd.georgia.gov/',
        sentence:
          'Public Georgia Drinking Water Watch register published by the Environmental Protection Division.',
        readOn: '2026-12-29',
      },
      fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'requiresSecondProof'],
      notes:
        'Reads matched Georgia municipal water system detail pages at 1 page per 3 seconds in memory, keeping only mayor name and title while stripping all contact details and excluding acting/pro-tem contacts. Undated: requires second-proof corroboration.',
    },
  },
  WY: {
    state: 'WY',
    baseUrl: 'https://sdwisdww.epa.gov/DWWR8WY/',
    requiresSessionWarmup: true,
    maxEmptyStreak: WATER_REGISTER_MAX_EMPTY_STREAK,
    source: {
      key: 'wy-water-register',
      state: 'WY',
      name: 'U.S. EPA Region 8 — Wyoming Drinking Water Watch Contacts',
      publisher: 'U.S. Environmental Protection Agency Region 8',
      url: 'https://sdwisdww.epa.gov/DWWR8WY/',
      hosts: ['sdwisdww.epa.gov'],
      form: 'html',
      cadence: 'monthly',
      terms: {
        decision: 'allow',
        url: 'https://www.epa.gov/privacy',
        sentence:
          'Public federal EPA Region 8 Drinking Water Watch register for Wyoming water systems.',
        readOn: '2026-12-29',
      },
      fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'requiresSecondProof'],
      notes:
        'Warms up the Wyoming DWW start page and submits the search form to establish a run-scoped session before reading matched municipal and water-district detail pages at 1 page per 3 seconds in memory. Stops after 5 consecutive pages with no contacts. Undated: requires second-proof corroboration.',
    },
  },
};

export const OK_WATER_REGISTER: DirectorySource = WATER_REGISTER_SOURCES.OK.source;
export const IL_WATER_REGISTER: DirectorySource = WATER_REGISTER_SOURCES.IL.source;
export const MS_WATER_REGISTER: DirectorySource = WATER_REGISTER_SOURCES.MS.source;
export const GA_WATER_REGISTER: DirectorySource = WATER_REGISTER_SOURCES.GA.source;
export const WY_WATER_REGISTER: DirectorySource = WATER_REGISTER_SOURCES.WY.source;

export type WaterRegisterSystemTarget = {
  readonly state: WaterRegisterStateConfig['state'];
  readonly waterSystemNo: string;
  readonly pageQuery: string;
  readonly systemName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly unitName: string;
  readonly county: string | null;
  readonly unitKey?: string | null;
  readonly officeType?: string | null;
};

export type ParsedWaterSystemDetail = {
  readonly rows: readonly DirectoryRow[];
  readonly totalContactsSeen: number;
  readonly heldMultipleHeads: readonly string[];
  readonly ignoredTownChairmen: readonly string[];
  readonly droppedByOkCutoff: boolean;
};

export type WaterRegisterCorroborationResult = {
  /** Rows confirmed by a second independent source (never solo). */
  readonly corroborated: readonly DirectoryRow[];
  /** Water-register rows without a matching second source (held, never published solo). */
  readonly heldUnconfirmed: readonly DirectoryRow[];
  /** Pairs where water register and second source disagree on who holds the office (both held). */
  readonly heldConflict: readonly {
    readonly registerRow: DirectoryRow;
    readonly secondProofRow: DirectoryRow;
  }[];
  /** Oklahoma rows dropped because the pre-vote 2027-04-06 cutoff has passed without a post-vote refresh. */
  readonly droppedExpiredOk: readonly DirectoryRow[];
};

const EXCLUDED_TITLE_RE =
  /\b(?:vice|pro[\s-]*tem(?:pore)?|past|secretary|acting|deputy|assistant|former|interim|clerk|operator|engineer|manager|superintendent|director|treasurer|administrator|attorney|counsel|coordinator|supervisor)\b/iu;

const MUNICIPAL_MAYOR_RE = /\bmayor\b/iu;
const VILLAGE_PRESIDENT_RE = /\bvillage\s+president\b/iu;
const BOARD_HEAD_RE = /\b(?:president|chair(?:man|person)?)\b/iu;
const CHAIRMAN_ONLY_RE = /\bchair(?:man|person)?\b/iu;

const HONORABLE_MAYOR_RE =
  /\b(?:the\s+honorable|honorable|hon\.?)\s+([A-Za-z][A-Za-z.'’-]+(?:\s+[A-Za-z][A-Za-z.'’-]+){1,4})\s*,\s*mayor\b/iu;

const PHONE_OR_EMAIL_OR_ADDR_RE =
  /(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b|\bP\.?\s*O\.?\s*Box\b|\b\d{1,6}\s+[A-Za-z0-9.\s]+\b(?:st|street|ave|avenue|rd|road|blvd|ln|lane|dr|drive|hwy|highway|way|ct|court|pl|place)\b)/iu;

function formatSlashDateForSearch(isoDate: string): string {
  const [y = '2026', m = '01', d = '01'] = isoDate.split('-');
  return `${String(Number(m))}/${String(Number(d))}/${y}`;
}

function twoYearsBefore(isoDate: string): string {
  const [y = '2026', m = '01', d = '01'] = isoDate.split('-');
  const prevYear = String(Number(y) - 2);
  const candidate = `${prevYear}-${m}-${d}`;
  if (IsoDateSchema.safeParse(candidate).success) return candidate;
  return `${prevYear}-${m}-28`;
}

/**
 * Builds the Drinking Water Watch `JSP/SearchDispatch` list query URL for active community water
 * systems over a two-year window ending on `endDate` (`MM/DD/YYYY`).
 */
export function buildWaterRegisterSearchUrl(
  baseUrl: string,
  endDate: string,
  beginDate: string = twoYearsBefore(endDate),
): string {
  const params = new URLSearchParams({
    number: '',
    name: '',
    county: 'All',
    WaterSystemType: 'C',
    SourceWaterType: 'All',
    PointOfContactType: 'AC',
    SampleType: 'null',
    begin_date: formatSlashDateForSearch(beginDate),
    end_date: formatSlashDateForSearch(endDate),
    action: 'Search For Water Systems',
  });
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${base}JSP/SearchDispatch?${params.toString()}`;
}

/** Builds a matched system's `JSP/WaterSystemDetail.jsp` URL from its `pageQuery`. */
export function buildWaterSystemDetailUrl(baseUrl: string, pageQuery: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const cleanQuery = pageQuery.replace(/^\?/u, '');
  return `${base}JSP/WaterSystemDetail.jsp?${cleanQuery}`;
}

/**
 * Extracts `JSP/WaterSystemDetail.jsp?...` query strings from a DWW `SearchDispatch` listing page,
 * keyed by normalized water system number (`wsnumber`).
 */
export function parseWaterRegisterSearchResults(html: string): ReadonlyMap<string, string> {
  const $ = load(html);
  const bySystemNo = new Map<string, string>();
  for (const anchor of $('a[href*="WaterSystemDetail.jsp"]').toArray()) {
    const href = $(anchor).attr('href') ?? '';
    const qIdx = href.indexOf('?');
    if (qIdx < 0) continue;
    const query = href.slice(qIdx + 1).trim();
    const params = new URLSearchParams(query);
    const wsno = words(params.get('wsnumber') ?? '').toUpperCase();
    if (wsno !== '' && !bySystemNo.has(wsno)) {
      bySystemNo.set(wsno, query);
    }
  }
  return bySystemNo;
}

/**
 * True when an Oklahoma water-register mayor row is still current on `today`.
 * Oklahoma boards re-select their mayor after `2027-04-06`, so any pre-vote read
 * (`rowReadOn <= '2027-04-06'`) is dropped once `today >= '2027-04-06'`.
 */
export function isOkWaterRegisterMayorCurrent(rowReadOn: string, today: string): boolean {
  if (!IsoDateSchema.safeParse(rowReadOn).success || !IsoDateSchema.safeParse(today).success) {
    return false;
  }
  if (today >= OK_WATER_REGISTER_CUTOFF && rowReadOn <= OK_WATER_REGISTER_CUTOFF) {
    return false;
  }
  return true;
}

function isMunicipalKind(kind: DirectoryUnitKind): boolean {
  return (
    kind === 'city' ||
    kind === 'town' ||
    kind === 'village' ||
    kind === 'borough' ||
    kind === 'municipality'
  );
}

function normalizeUnitName(raw: string, kind: DirectoryUnitKind): string {
  let cleaned = words(raw)
    .replace(/^(?:City|Town|Village)\s+of\s+/iu, '')
    .trim();
  if (isMunicipalKind(kind)) {
    cleaned = cleaned.replace(/\s+(?:city|town|village|borough)$/iu, '').trim();
  }
  return titleCasePlace(cleaned);
}

function classifyWaterContactTitle(
  rawTitle: string,
  unitKind: DirectoryUnitKind,
): {
  readonly accepted: 'Mayor' | 'Village President' | 'President' | 'Chairman' | null;
  readonly townChairmanIgnored: boolean;
} {
  const title = words(rawTitle);
  if (title === '' || EXCLUDED_TITLE_RE.test(title)) {
    return { accepted: null, townChairmanIgnored: false };
  }

  if (isMunicipalKind(unitKind)) {
    if (VILLAGE_PRESIDENT_RE.test(title)) {
      return { accepted: 'Village President', townChairmanIgnored: false };
    }
    if (MUNICIPAL_MAYOR_RE.test(title)) {
      return { accepted: 'Mayor', townChairmanIgnored: false };
    }
    if (CHAIRMAN_ONLY_RE.test(title)) {
      // On a town page, Chairman is the head of a water trust — never the town mayor.
      return { accepted: null, townChairmanIgnored: true };
    }
    return { accepted: null, townChairmanIgnored: false };
  }

  if (unitKind === 'special_district' && BOARD_HEAD_RE.test(title)) {
    return {
      accepted: /\bpresident\b/iu.test(title) ? 'President' : 'Chairman',
      townChairmanIgnored: false,
    };
  }

  return { accepted: null, townChairmanIgnored: false };
}

function stripContactNoiseFromName(raw: string): string {
  let text = words(raw);
  // Strip any accidental phone, email, or street address tail immediately in memory.
  const cut = PHONE_OR_EMAIL_OR_ADDR_RE.exec(text);
  if (cut?.index !== undefined) {
    text = words(text.slice(0, cut.index));
  }
  // Handle "LAST, FIRST" format when comma is not a generational suffix.
  const commaMatch = /^([^,]+),\s*([^,]+)$/u.exec(text);
  if (
    commaMatch?.[1] &&
    commaMatch[2] &&
    !/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(commaMatch[2].trim())
  ) {
    text = `${commaMatch[2].trim()} ${commaMatch[1].trim()}`;
  }
  return text.replace(/\s*,\s*mayor\b.*$/iu, '').trim();
}

function extractNameAndTitleFromCellBlock(
  cells: readonly string[],
  headers: ReadonlyMap<string, number>,
  state: WaterRegisterStateConfig['state'],
  unitKind: DirectoryUnitKind,
): {
  readonly rawName: string | null;
  readonly rawTitle: string | null;
  readonly fromHonorableAddress: boolean;
} {
  const nameIdx = headers.get('name') ?? -1;
  const titleIdx = headers.get('title') ?? -1;
  const addressIdx = headers.get('address') ?? -1;

  let rawName = nameIdx >= 0 ? (cells[nameIdx] ?? '') : '';
  let rawTitle = titleIdx >= 0 ? (cells[titleIdx] ?? '') : '';
  let fromHonorableAddress = false;

  // Some DWW portals pack "Name / Title / Street / City / Phone" inside one contact cell when
  // dedicated Name/Title columns are absent.
  if (nameIdx < 0 && titleIdx < 0 && cells.length >= 2) {
    // Column 0 is typically Contact Type (e.g. AC - Administrative Contact); column 1 holds name/details.
    const lines = (cells[1] ?? '')
      .split(/\r?\n/u)
      .map((line) => words(line))
      .filter((line) => line !== '');
    if (lines.length > 0) {
      rawName = lines[0] ?? '';
      if (lines.length > 1) {
        rawTitle = lines[1] ?? '';
      }
    }
  }

  // Oklahoma special case: "The Honorable <NAME>, Mayor" often appears in the address line while
  // the Name/Title cells are blank or generic. Extract ONLY <NAME> and discard street/box/zip.
  if (state === 'OK' && isMunicipalKind(unitKind)) {
    const addressSources = [addressIdx >= 0 ? (cells[addressIdx] ?? '') : '', ...cells];
    for (const block of addressSources) {
      const m = HONORABLE_MAYOR_RE.exec(block);
      if (m?.[1]) {
        const candidateName = words(m[1]);
        if (rawName === '' || !classifyWaterContactTitle(rawTitle, unitKind).accepted) {
          rawName = candidateName;
          rawTitle = 'Mayor';
          fromHonorableAddress = true;
        }
        break;
      }
    }
  }

  return {
    rawName: rawName !== '' ? rawName : null,
    rawTitle: rawTitle !== '' ? rawTitle : null,
    fromHonorableAddress,
  };
}

/**
 * Parses one Drinking Water Watch `WaterSystemDetail.jsp` HTML page strictly in memory.
 * Finds the `Points of Contact` table, keeps only qualifying name + title (dropping phone,
 * address, and email while reading), holds both if two distinct heads appear on one page, and
 * emits every row with `requiresSecondProof: true` and `asOf: null`.
 */
export function parseWaterSystemDetailHtml(
  html: string,
  target: WaterRegisterSystemTarget,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly today?: string;
  },
): ParsedWaterSystemDetail {
  const effectiveToday = opts.today ?? opts.readOn;
  if (
    !IsoDateSchema.safeParse(opts.readOn).success ||
    !IsoDateSchema.safeParse(effectiveToday).success
  ) {
    return {
      rows: [],
      totalContactsSeen: 0,
      heldMultipleHeads: [],
      ignoredTownChairmen: [],
      droppedByOkCutoff: false,
    };
  }

  const config = WATER_REGISTER_SOURCES[target.state];
  if (target.state === 'OK' && isMunicipalKind(target.unitKind)) {
    if (!isOkWaterRegisterMayorCurrent(opts.readOn, effectiveToday)) {
      return {
        rows: [],
        totalContactsSeen: 0,
        heldMultipleHeads: [],
        ignoredTownChairmen: [],
        droppedByOkCutoff: true,
      };
    }
  }

  const $ = load(html);
  // Locate the table belonging to `Points of Contact`.
  const contactTables: ReturnType<typeof $>[] = [];
  for (const table of $('table').toArray()) {
    const $table = $(table);
    const tableText = words($table.text());
    const prevText = words(
      $table.prevAll('h1, h2, h3, h4, p, div, b, strong, font').first().text(),
    );
    if (
      /\bPoints?\s+of\s+Contact\b/iu.test(tableText) ||
      /\bPoints?\s+of\s+Contact\b/iu.test(prevText)
    ) {
      // Skip outer wrapper tables that contain nested tables with Points of Contact.
      if (
        $table
          .find('table')
          .toArray()
          .some((nested) => /\bPoints?\s+of\s+Contact\b/iu.test($(nested).text()))
      ) {
        continue;
      }
      contactTables.push($table);
    }
  }

  let totalContactsSeen = 0;
  const ignoredTownChairmen: string[] = [];
  const qualifyingByPerson = new Map<
    string,
    {
      readonly full: string;
      readonly holder: NonNullable<ReturnType<typeof parseRosterPerson>>;
      readonly title: 'Mayor' | 'Village President' | 'President' | 'Chairman';
    }
  >();

  for (const $table of contactTables) {
    const headers = new Map<string, number>();
    const rows = $table.find('tr').toArray();
    for (const tr of rows) {
      const $tr = $(tr);
      const ths = $tr.find('th').toArray();
      if (ths.length > 0) {
        ths.forEach((th, idx) => {
          const label = words($(th).text()).toLowerCase();
          if (/\bname\b/u.test(label) && !/\btype\b/u.test(label)) headers.set('name', idx);
          else if (/\btitle\b/u.test(label)) headers.set('title', idx);
          else if (/\baddress\b/u.test(label)) headers.set('address', idx);
          else if (/\btype\b/u.test(label)) headers.set('type', idx);
        });
        continue;
      }

      const tds = $tr.find('td').toArray();
      if (tds.length === 0) continue;

      // Detect header-like first `<td>` row when the DWW page uses `<td>` instead of `<th>`.
      const rawCellTexts = tds.map((td) => {
        const clone = $(td).clone();
        clone.find('br').replaceWith('\n');
        return clone.text();
      });
      const flatTexts = rawCellTexts.map((t) => words(t));
      if (
        headers.size === 0 &&
        flatTexts.some((t) => /^name$/iu.test(t) || /^contact\s+name$/iu.test(t)) &&
        flatTexts.some((t) => /^title$/iu.test(t) || /^contact\s+type$/iu.test(t))
      ) {
        flatTexts.forEach((t, idx) => {
          const lower = t.toLowerCase();
          if (/\bname\b/u.test(lower) && !/\btype\b/u.test(lower)) headers.set('name', idx);
          else if (/\btitle\b/u.test(lower)) headers.set('title', idx);
          else if (/\baddress\b/u.test(lower)) headers.set('address', idx);
          else if (/\btype\b/u.test(lower)) headers.set('type', idx);
        });
        continue;
      }

      if (flatTexts.every((t) => t === '')) continue;
      if (flatTexts.length === 1 && /\bPoints?\s+of\s+Contact\b/iu.test(flatTexts[0] ?? '')) {
        continue;
      }

      totalContactsSeen += 1;

      const extracted = extractNameAndTitleFromCellBlock(
        rawCellTexts,
        headers,
        target.state,
        target.unitKind,
      );
      if (extracted.rawName === null || extracted.rawTitle === null) continue;

      const classification = classifyWaterContactTitle(extracted.rawTitle, target.unitKind);
      if (classification.townChairmanIgnored) {
        ignoredTownChairmen.push(target.waterSystemNo);
        continue;
      }
      if (classification.accepted === null) continue;

      const cleanName = stripContactNoiseFromName(extracted.rawName);
      const holder = parseRosterPerson(cleanName);
      if (holder === null) continue;

      const pKey = nameKey(holder.first, holder.last);
      if (pKey === null) continue;

      if (!qualifyingByPerson.has(pKey)) {
        qualifyingByPerson.set(pKey, {
          full: holder.full,
          holder,
          title: classification.accepted,
        });
      }
    }
  }

  // Two distinct mayors/heads on one system page -> hold BOTH (emit nothing for this system).
  if (qualifyingByPerson.size > 1) {
    return {
      rows: [],
      totalContactsSeen,
      heldMultipleHeads: [...qualifyingByPerson.values()]
        .map((entry) => entry.full)
        .sort(byteOrder),
      ignoredTownChairmen,
      droppedByOkCutoff: false,
    };
  }

  const single = [...qualifyingByPerson.values()][0];
  if (single === undefined) {
    return {
      rows: [],
      totalContactsSeen,
      heldMultipleHeads: [],
      ignoredTownChairmen,
      droppedByOkCutoff: false,
    };
  }

  const unitName = normalizeUnitName(target.unitName, target.unitKind);
  const county =
    target.county !== null && words(target.county) !== '' ? titleCasePlace(target.county) : null;
  const isMuni = isMunicipalKind(target.unitKind);
  const officeTitle = isMuni ? single.title : 'Board of Directors';
  const bodyName = isMuni ? null : 'Board of Directors';

  const row = directoryRow({
    directory: config.source.key,
    unit: {
      state: target.state,
      name: unitName,
      kind: target.unitKind,
      county,
    },
    officeTitle,
    bodyName,
    holder: single.holder,
    role: single.title,
    selection: 'elected',
    requiresSecondProof: true,
    sourceUrl: opts.sourceUrl,
    quote: words(`${target.waterSystemNo} | ${unitName} | ${single.title} | ${single.holder.full}`),
    readOn: opts.readOn,
    asOf: null,
  });

  const clean = cleanRows([row]);
  return {
    rows: clean.rows,
    totalContactsSeen,
    heldMultipleHeads: [],
    ignoredTownChairmen,
    droppedByOkCutoff: false,
  };
}

function unitCorroborationKey(row: DirectoryRow): string {
  const name = row.unit.name
    .toLowerCase()
    .replace(/^(?:city|town|village)\s+of\s+/gu, '')
    .replace(/\s+(?:city|town|village|borough)$/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  const kindGroup = isMunicipalKind(row.unit.kind ?? 'municipality') ? 'muni' : 'district';
  return `${row.unit.state.toUpperCase()}|${kindGroup}|${name}`;
}

/**
 * Second-proof corroboration gate for drinking water register rows.
 * - Never publishes a water-register name without a matching second source (`heldUnconfirmed`).
 * - Drops Oklahoma municipal water-register mayors on/after `2027-04-06` unless refreshed
 *   strictly after the vote (`droppedExpiredOk`).
 * - When a second source names a different person for the same unit, holds BOTH (`heldConflict`).
 */
export function corroborateWaterRegisterRows(input: {
  readonly registerRows: readonly DirectoryRow[];
  readonly secondProofRows: readonly DirectoryRow[];
  readonly today: string;
}): WaterRegisterCorroborationResult {
  const secondByUnit = new Map<string, DirectoryRow[]>();
  for (const row of input.secondProofRows) {
    if (row.holder === null) continue;
    const key = unitCorroborationKey(row);
    const list = secondByUnit.get(key) ?? [];
    list.push(row);
    secondByUnit.set(key, list);
  }

  const corroborated: DirectoryRow[] = [];
  const heldUnconfirmed: DirectoryRow[] = [];
  const heldConflict: {
    readonly registerRow: DirectoryRow;
    readonly secondProofRow: DirectoryRow;
  }[] = [];
  const droppedExpiredOk: DirectoryRow[] = [];

  for (const regRow of input.registerRows) {
    if (regRow.holder === null) continue;
    if (
      regRow.unit.state === 'OK' &&
      isMunicipalKind(regRow.unit.kind ?? 'municipality') &&
      !isOkWaterRegisterMayorCurrent(regRow.readOn, input.today)
    ) {
      droppedExpiredOk.push(regRow);
      continue;
    }

    const regPersonKey = nameKey(regRow.holder.first, regRow.holder.last);
    if (regPersonKey === null) continue;

    const candidates = secondByUnit.get(unitCorroborationKey(regRow)) ?? [];
    if (candidates.length === 0) {
      heldUnconfirmed.push(regRow);
      continue;
    }

    const matchingSecond = candidates.find(
      (candidate) =>
        candidate.holder !== null &&
        nameKey(candidate.holder.first, candidate.holder.last) === regPersonKey,
    );
    const firstCandidate = candidates[0];
    if (matchingSecond !== undefined) {
      corroborated.push({
        ...regRow,
        requiresSecondProof: false,
        quote: words(`${regRow.quote} [corroborated by ${matchingSecond.directory}]`),
      });
    } else if (firstCandidate !== undefined) {
      heldConflict.push({ registerRow: regRow, secondProofRow: firstCandidate });
    }
  }

  return { corroborated, heldUnconfirmed, heldConflict, droppedExpiredOk };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const WaterRegisterTargetSchema = z.strictObject({
  state: z.enum(['OK', 'IL', 'MS', 'GA', 'WY']),
  waterSystemNo: z.string().min(1),
  pageQuery: z.string().min(1),
  systemName: z.string().min(1),
  unitKind: z.enum([
    'county',
    'city',
    'town',
    'village',
    'township',
    'borough',
    'municipality',
    'school_district',
    'special_district',
  ]),
  unitName: z.string().min(1),
  county: z.string().nullable(),
  unitKey: z.string().nullable().optional(),
  officeType: z.string().nullable().optional(),
});

const WaterRegisterTargetsFileSchema = z.strictObject({
  targets: z.array(WaterRegisterTargetSchema),
});

const waterRegisterTargetsCache = new Map<string, readonly WaterRegisterSystemTarget[]>();

/** Loads matched drinking-water system targets for `state` from `data/water-register-targets.json`. */
export function loadWaterRegisterTargets(
  state: WaterRegisterStateConfig['state'],
  dir: string = dataDir(),
): readonly WaterRegisterSystemTarget[] {
  let all = waterRegisterTargetsCache.get(dir);
  if (all === undefined) {
    const raw = readFileSync(join(dir, 'water-register-targets.json'), 'utf8');
    const parsed = WaterRegisterTargetsFileSchema.parse(JSON.parse(raw));
    all = parsed.targets.map((item): WaterRegisterSystemTarget => ({
      state: item.state,
      waterSystemNo: item.waterSystemNo,
      pageQuery: item.pageQuery,
      systemName: item.systemName,
      unitKind: item.unitKind,
      unitName: item.unitName,
      county: item.county,
      ...(item.unitKey !== undefined ? { unitKey: item.unitKey } : {}),
      ...(item.officeType !== undefined ? { officeType: item.officeType } : {}),
    }));
    waterRegisterTargetsCache.set(dir, all);
  }
  return all.filter((target) => target.state === state);
}

/**
 * Reads matched drinking water systems for one state (`OK`, `IL`, `MS`, `GA`, or `WY`) at a
 * 1-page-per-3-seconds pace, strictly in memory. Warms up Wyoming's session form first and aborts
 * after 5 consecutive pages with no contacts. All returned rows carry `requiresSecondProof: true`
 * so no name is ever published solo. Calling with no targets for the state fails instead of
 * returning `ok` with 0 rows.
 */
export async function readWaterRegisterState(
  ctx: RunContext,
  state: WaterRegisterStateConfig['state'],
  opts?: {
    readonly targets?: readonly WaterRegisterSystemTarget[];
    readonly paceMs?: number;
    readonly sleep?: (ms: number) => Promise<void>;
    readonly sessionCookie?: string;
    readonly maxEmptyStreak?: number;
  },
): Promise<DirectoryRead> {
  const config = WATER_REGISTER_SOURCES[state];
  const directory = config.source.key;
  const targets = (opts?.targets ?? []).filter((t) => t.state === state);

  if (targets.length === 0) {
    ctx.log.warn('roster.empty_targets', { directory, state });
    return { kind: 'failed', directory };
  }

  const paceMs = opts?.paceMs ?? WATER_REGISTER_PACE_MS;
  const sleep = opts?.sleep ?? defaultSleep;
  const maxEmptyStreak = opts?.maxEmptyStreak ?? config.maxEmptyStreak;

  let documents = 0;
  const sessionHeaders: Record<string, string> = opts?.sessionCookie
    ? { cookie: opts.sessionCookie }
    : {};

  // Wyoming requires visiting the start page and submitting the search form before reading detail
  // pages, otherwise every detail page returns an empty body with HTTP 200.
  if (config.requiresSessionWarmup) {
    const startRes = await readInMemory(
      ctx.fetcher,
      {
        url: config.baseUrl,
        class: 'adapter',
        state,
        transientStream: true,
        ...(Object.keys(sessionHeaders).length > 0 ? { headers: sessionHeaders } : {}),
      },
      MAX_PAGE_BYTES,
    );
    if (startRes.kind !== 'read') {
      return readFailure(directory, failureOf(config.baseUrl, startRes));
    }
    documents += 1;

    const searchUrl = buildWaterRegisterSearchUrl(config.baseUrl, ctx.today);
    const searchRes = await readInMemory(
      ctx.fetcher,
      {
        url: searchUrl,
        class: 'adapter',
        state,
        transientStream: true,
        ...(Object.keys(sessionHeaders).length > 0 ? { headers: sessionHeaders } : {}),
      },
      MAX_PAGE_BYTES,
    );
    if (searchRes.kind !== 'read') {
      return readFailure(directory, failureOf(searchUrl, searchRes));
    }
    documents += 1;
  }

  const collected: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let consecutiveEmpty = 0;
  let consecutiveFailures = 0;
  let abortedEmptyStreak = false;
  let successfulPages = 0;

  for (let i = 0; i < targets.length; i += 1) {
    const target = targets[i];
    if (target === undefined) continue;
    if (i > 0 && paceMs > 0) {
      await sleep(paceMs);
    }

    const detailUrl = buildWaterSystemDetailUrl(config.baseUrl, target.pageQuery);
    const res = await readInMemory(
      ctx.fetcher,
      {
        url: detailUrl,
        class: 'adapter',
        state,
        transientStream: true,
        ...(Object.keys(sessionHeaders).length > 0 ? { headers: sessionHeaders } : {}),
      },
      MAX_PAGE_BYTES,
    );
    if (res.kind !== 'read') {
      const failure = failureOf(detailUrl, res);
      if (failure.kind === 'deferred') return { kind: 'deferred', directory };
      if (failure.kind === 'refused') refused.push(detailUrl);
      else failed.push(detailUrl);
      consecutiveFailures += 1;
      if (
        (successfulPages === 0 && res.kind === 'error' && res.reason === 'network') ||
        consecutiveFailures >= maxEmptyStreak
      ) {
        break;
      }
      continue;
    }

    consecutiveFailures = 0;
    documents += 1;
    successfulPages += 1;

    const html = new TextDecoder().decode(res.bytes);
    const parsed = parseWaterSystemDetailHtml(html, target, {
      sourceUrl: res.finalUrl,
      readOn: ctx.today,
      today: ctx.today,
    });

    if (parsed.totalContactsSeen === 0) {
      consecutiveEmpty += 1;
      if (consecutiveEmpty >= maxEmptyStreak) {
        abortedEmptyStreak = true;
        break;
      }
    } else {
      consecutiveEmpty = 0;
    }

    collected.push(...parsed.rows);
    for (const ignored of parsed.ignoredTownChairmen) {
      unreadLines.push(`${ignored} | town chairman ignored`);
    }
  }

  if (abortedEmptyStreak && collected.length === 0) {
    return { kind: 'format', directory, url: config.baseUrl };
  }

  if (successfulPages === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return readFailure(directory, { kind: 'refused', url: config.baseUrl, status: null });
    }
    return readFailure(directory, { kind: 'fetch_error', url: config.baseUrl });
  }

  collected.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) || byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(collected);
  const safeUnread = withoutContact(unreadLines);

  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, safeUnread.length),
    refused,
    failed,
    unreadLines: safeUnread,
  };
}
