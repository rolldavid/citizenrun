// Institute of Museum and Library Services (IMLS) Public Libraries Survey (PLS) FY2024
// administrative entity reader. Reads LIBNAME, STABR, ZIP, and PHONE from the PLS_FY24_AE CSV
// inside the official zip archive and matches exclusively against active Census library special
// districts (never municipal or city libraries).
import type { Readable } from 'node:stream';
import { IsoDateSchema, SafeUrlSchema, looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { PhoneObservation } from '../contacts/confirm.ts';
import {
  buildContactPoint,
  formatUsPhone,
  isWithheldContactRole,
  normaliseUsPhone,
  privateOrCampaignProblem,
} from '../contacts/schema.ts';
import type { ContactPoint } from '../contacts/schema.ts';
import { isSuspiciousPage } from '../crawlers/domain-guard.ts';
import { readDelimited } from '../lib/csv.ts';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import { DatasetUnavailableError, datasetTempFile, requireDatasetFile } from './dataset.ts';
import type { CensusUnitSummary } from './hud-housing-authorities.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  isIsoDate,
  isTermEndBeyondReaderFloor,
  parseMonthDayYear,
  readFailure,
  withoutContact,
  words,
} from './state-local-rosters/types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
} from './state-local-rosters/types.ts';

export const IMLS_PLS_SOURCE_ID = 'imls-library-districts';
export const IL_MUNICIPAL_TOWNSHIP_LIBRARIES_SOURCE_ID = 'il-municipal-township-libraries';
export const SOURCE_IDS = ['imls-library-districts', 'il-municipal-township-libraries'] as const;

export const IL_MUNICIPAL_TOWNSHIP_LIBRARIES: DirectorySource = {
  key: IL_MUNICIPAL_TOWNSHIP_LIBRARIES_SOURCE_ID,
  state: 'IL',
  name: 'Illinois Municipal & Township Public Library Boards (IMLS Crosswalk)',
  publisher: 'Illinois Municipal and Township Public Libraries & County Election Directories',
  url: 'https://www.pfpl.org/libraryboard',
  hosts: [
    'pfpl.org',
    'clarendonhillslibrary.org',
    'evergreenparklibrary.org',
    'skokielibrary.info',
    'village.rantoul.il.us',
    'oak-brook.org',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'role',
    'holder',
    'termEnd',
    'termYears',
    'selection',
    'asOf',
  ],
  notes:
    'Crosswalks IMLS PLS CI/TO/LD authorities with Illinois municipal and township library boards, twin-board pages, strict whole-label county directory reconciliation, and April 2027 election notices without creating special districts for municipal or township departments.',
};

export const IMLS_PLS = Object.freeze({
  dataset: IMLS_PLS_SOURCE_ID,
  edition: 'fy2024',
  url: 'https://www.imls.gov/sites/default/files/2026-06/pls_fy2024_csv.zip',
  file: 'pls_fy2024_csv.zip',
  entryPattern: /^PLS_FY\d{2}_AE[^/]*\.csv$/i,
} as const);

export const IMLS_REQUIRED_COLUMNS = ['LIBNAME', 'STABR', 'ZIP', 'PHONE'] as const;

export const ImlsLibraryRowSchema = z.strictObject({
  fscskey: z.string().min(1).max(32).nullable(),
  libname: z.string().min(1).max(300),
  stabr: z.string().regex(/^[A-Z]{2}$/),
  zip: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(),
  phone: z
    .string()
    .regex(/^\d{10}$/)
    .nullable(),
  c_legbas: z.string().min(1).max(16).nullable(),
});
export type ImlsLibraryRow = z.infer<typeof ImlsLibraryRowSchema>;

export class ImlsLayoutError extends Error {
  override readonly name = 'ImlsLayoutError';
}

const MISSING_IMLS_MARK = /^(?:|-1|-3|-4|-9|M|N\/?A|NULL)$/i;

function cleanCell(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.replace(/\s+/g, ' ').trim();
  if (MISSING_IMLS_MARK.test(trimmed)) return null;
  return trimmed;
}

function normaliseZip5(raw: string | null): string | null {
  if (raw === null) return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 0) return null;
  if (digits.length >= 5) return digits.slice(0, 5);
  return digits.padStart(5, '0');
}

/**
 * Streams the IMLS `PLS_FY24_AE` CSV and reads only `LIBNAME`, `STABR`, `ZIP`, `PHONE` (plus
 * optional `FSCSKEY` and `C_LEGBAS` metadata). Throws `ImlsLayoutError` if any required column is
 * absent from the header.
 */
export async function readImlsPlsAdministrativeEntities(
  body: Readable,
): Promise<readonly ImlsLibraryRow[]> {
  let headerIdx: Readonly<Record<string, number>> | null = null;
  const rows: ImlsLibraryRow[] = [];

  for await (const { record } of readDelimited(body, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (headerIdx === null) {
      const map: Record<string, number> = {};
      record.forEach((col, idx) => {
        const key = col.trim().toUpperCase();
        if (key !== '' && map[key] === undefined) {
          map[key] = idx;
        }
      });
      for (const required of IMLS_REQUIRED_COLUMNS) {
        if (map[required] === undefined) {
          throw new ImlsLayoutError(`IMLS PLS AE header is missing required column ${required}`);
        }
      }
      headerIdx = map;
      continue;
    }

    const get = (name: string): string | null => {
      const idx = headerIdx?.[name];
      return idx === undefined ? null : cleanCell(record[idx]);
    };

    const libname = get('LIBNAME');
    const stabrRaw = get('STABR');
    if (libname === null || stabrRaw === null) continue;
    const stabr = stabrRaw.toUpperCase();
    if (!/^[A-Z]{2}$/.test(stabr)) continue;

    const rawPhone = get('PHONE');
    const phone = rawPhone === null ? null : normaliseUsPhone(rawPhone);
    const zip = normaliseZip5(get('ZIP'));

    rows.push({
      fscskey: get('FSCSKEY'),
      libname,
      stabr,
      zip,
      phone,
      c_legbas: get('C_LEGBAS')?.toUpperCase() ?? null,
    });
  }

  return rows;
}

/**
 * Downloads (or confirms cached) `pls_fy2024_csv.zip` and reads its `PLS_FY24_AE` CSV entry.
 * Returns null if the dataset is unavailable in this run.
 */
export async function loadImlsLibraryRows(
  ctx: RunContext,
): Promise<readonly ImlsLibraryRow[] | null> {
  let key: string;
  try {
    key = await requireDatasetFile(ctx, {
      dataset: IMLS_PLS.dataset,
      edition: IMLS_PLS.edition,
      url: IMLS_PLS.url,
      file: IMLS_PLS.file,
      expectContentType: /zip/i,
    });
  } catch (error) {
    if (error instanceof DatasetUnavailableError) {
      ctx.log.warn('imls.unavailable', { dataset: IMLS_PLS.dataset, reason: error.reason });
      return null;
    }
    throw error;
  }
  const temp = await datasetTempFile(ctx, key, '.zip');
  try {
    const entries = await listZip(temp.path);
    const aeEntry = entries.find((entry) =>
      IMLS_PLS.entryPattern.test(entry.name.split('/').pop() ?? ''),
    );
    if (aeEntry === undefined) {
      throw new ImlsLayoutError('IMLS PLS zip archive contains no PLS_FY*_AE CSV entry');
    }
    const stream = await openZipEntry(temp.path, aeEntry.name);
    return await readImlsPlsAdministrativeEntities(stream);
  } finally {
    await temp.remove();
  }
}

/**
 * True strictly for active Census special districts that are library districts. Excludes general
 * purpose cities, counties, townships, and school districts so municipal libraries never match.
 */
export function isCensusLibraryDistrict(unit: CensusUnitSummary): boolean {
  if (unit.active === false) return false;
  if (unit.tab !== undefined && unit.tab !== 'Special District') return false;
  if (unit.function_name !== undefined && unit.function_name !== null) {
    if (/\blibrar/i.test(unit.function_name)) return true;
  }
  return /\blibrary\s+(?:district|system|authority|board)\b/i.test(unit.unit_name);
}

function normaliseLibraryName(raw: string): string {
  return raw
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[.'\u2019,]/g, '')
    .replace(/\b(?:the|of)\b/g, ' ')
    .replace(/\bdist\.?\b/g, 'district')
    .replace(/\bpub\.?\b/g, 'public')
    .replace(/\blib\.?\b/g, 'library')
    .replace(/\bco\.?\b/g, 'county')
    .replace(/\bst\.?\b/g, 'saint')
    .replace(/\b(?:free\s+)?public\s+library\s+district\b/g, 'library district')
    .replace(/\bcommunity\s+library\s+district\b/g, 'library district')
    .replace(/\bmemorial\s+library\s+district\b/g, 'library district')
    .replace(/\b(?:free\s+)?public\s+library\b/g, 'library')
    .replace(/\blibrary\s+district\b/g, 'library')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type ImlsLibraryMatchResult = {
  readonly contacts: readonly ContactPoint[];
  readonly phoneObservations: readonly PhoneObservation[];
  readonly matchedDistricts: number;
  readonly skippedNonDistricts: number;
};

/**
 * Matches IMLS PLS administrative entities exclusively against active Census library districts.
 * City, county, and municipal libraries that do not correspond to a Census library special
 * district are skipped.
 */
export function matchImlsToCensusLibraryDistricts(
  rows: readonly ImlsLibraryRow[],
  censusUnits: readonly CensusUnitSummary[],
  options: { readonly checkedAt: string; readonly sourceUrl?: string },
): ImlsLibraryMatchResult {
  if (!IsoDateSchema.safeParse(options.checkedAt).success) {
    throw new RangeError('checkedAt must be an ISO date (YYYY-MM-DD)');
  }
  const sourceUrl = options.sourceUrl ?? IMLS_PLS.url;
  if (!SafeUrlSchema.safeParse(sourceUrl).success) {
    throw new RangeError('sourceUrl must be a safe https URL');
  }

  const byStateAndName = new Map<string, CensusUnitSummary[]>();
  for (const unit of censusUnits) {
    if (!isCensusLibraryDistrict(unit) || unit.state === null) continue;
    const key = `${unit.state}|${normaliseLibraryName(unit.unit_name)}`;
    const list = byStateAndName.get(key) ?? [];
    list.push(unit);
    byStateAndName.set(key, list);
  }

  const contacts: ContactPoint[] = [];
  const phoneObservations: PhoneObservation[] = [];
  const matchedPids = new Set<string>();
  let skippedNonDistricts = 0;

  for (const row of rows) {
    if (row.phone === null) {
      skippedNonDistricts += 1;
      continue;
    }
    const candidates = byStateAndName.get(`${row.stabr}|${normaliseLibraryName(row.libname)}`);
    if (candidates === undefined || candidates.length === 0) {
      skippedNonDistricts += 1;
      continue;
    }

    let unit: CensusUnitSummary | undefined;
    if (candidates.length === 1) {
      const only = candidates[0];
      // If the IMLS row is not explicitly coded as a library district (LD) and does not say
      // "district" in its name, require ZIP3 alignment to avoid matching a municipal library of
      // the same name in a different part of the state.
      const explicitlyDistrict = row.c_legbas === 'LD' || /\bdistrict\b/i.test(row.libname);
      if (
        only !== undefined &&
        (explicitlyDistrict ||
          row.zip === null ||
          only.zip === null ||
          row.zip.slice(0, 3) === only.zip.slice(0, 3))
      ) {
        unit = only;
      }
    } else if (row.zip !== null) {
      const exactZip = candidates.filter((c) => c.zip === row.zip);
      if (exactZip.length === 1) {
        unit = exactZip[0];
      } else {
        const zip3 = candidates.filter(
          (c) => c.zip !== null && c.zip.slice(0, 3) === row.zip?.slice(0, 3),
        );
        if (zip3.length === 1) unit = zip3[0];
      }
    }

    if (unit === undefined || matchedPids.has(unit.pid6)) {
      skippedNonDistricts += 1;
      continue;
    }
    matchedPids.add(unit.pid6);

    const ownerKey = `census:${unit.pid6}`;
    if (
      isWithheldContactRole(row.libname, unit.unit_name) ||
      privateOrCampaignProblem(row.libname, unit.unit_name) !== null
    ) {
      continue;
    }
    const formatted = formatUsPhone(row.phone);
    const quote = `${row.libname}, ${formatted}`.trim();

    contacts.push(
      buildContactPoint({
        owner_kind: 'unit',
        owner_key: ownerKey,
        official_role: null,
        kind: 'phone',
        value: formatted,
        label: 'public library',
        source_id: IMLS_PLS_SOURCE_ID,
        source_url: sourceUrl,
        quote,
        checked_at: options.checkedAt,
        confirmation: 'single_source',
        agreeing_sources: [IMLS_PLS_SOURCE_ID],
        recipient_title: null,
      }),
    );
    phoneObservations.push({
      owner_kind: 'unit',
      owner_key: ownerKey,
      raw_phone: row.phone,
      source_id: IMLS_PLS_SOURCE_ID,
      source_url: sourceUrl,
      quote,
      checked_at: options.checkedAt,
      label: 'public library',
      source_tier: 'federal_register',
      unit_name: unit.unit_name,
    });
  }

  return {
    contacts,
    phoneObservations,
    matchedDistricts: matchedPids.size,
    skippedNonDistricts,
  };
}

// ============================================================================
// CR-47: IL Municipal & Township Library Authority Crosswalk, Twin-Board Parser,
// Whole-Label County Reconciliation, Supporting Facts & April 6, 2027 Notices
// ============================================================================

export type IlLibraryMethodClassification =
  | 'board_rule_elected'
  | 'county_directory_corroborated'
  | 'clerk_packet_corroborated'
  | 'excluded_appointed'
  | 'method_unknown';

export type IlLibraryCrosswalkEntry = {
  readonly fscskey: string | null;
  readonly libname: string;
  readonly c_legbas: string | null;
  readonly parentUnitKind: DirectoryUnitKind;
  /** Municipal (`CI`) and township (`TO`) library boards NEVER create a new special district. */
  readonly createsNewSpecialDistrict: boolean;
  readonly identityReview: boolean;
  readonly methodClass: IlLibraryMethodClassification;
  /** Board-level election evidence NEVER by itself proves election of a particular person. */
  readonly provesIndividualElection: false;
  readonly emitActiveRows: boolean;
  readonly reason: string;
};

export type IlLibraryCrosswalkInputItem = {
  readonly imlsRow: ImlsLibraryRow;
  readonly hasBoardOrRuleElectionProof?: boolean;
  readonly hasCountyDirectoryCorroboration?: boolean;
  readonly hasClerkPacketCorroboration?: boolean;
  readonly isAppointedOrCommission?: boolean;
  readonly hasCensusDistrictEquivalent?: boolean;
};

/**
 * Crosswalks Illinois IMLS PLS `CI` (municipal), `TO` (township), and `LD` (library district)
 * authorities against county directories, board rules, and clerk packets:
 * - Never creates a new special district for municipal (`CI`) or township (`TO`) departments.
 * - Flags possible Census district equivalents for identity review.
 * - Classifies election method holds (`board_rule_elected`, `county_directory_corroborated`,
 *   `clerk_packet_corroborated`, `excluded_appointed`, `method_unknown`).
 */
export function crosswalkIlMunicipalTownshipLibraries(
  items: readonly IlLibraryCrosswalkInputItem[],
): readonly IlLibraryCrosswalkEntry[] {
  return items.map((item) => {
    const legbas = item.imlsRow.c_legbas?.toUpperCase() ?? null;
    const parentUnitKind: DirectoryUnitKind =
      legbas === 'CI'
        ? 'municipality'
        : legbas === 'TO'
          ? 'township'
          : legbas === 'LD'
            ? 'special_district'
            : 'municipality';
    const createsNewSpecialDistrict = legbas === 'LD';
    const identityReview = item.hasCensusDistrictEquivalent === true;

    let methodClass: IlLibraryMethodClassification = 'method_unknown';
    let reason = 'held pending election method, term, and electorate verification';

    if (item.isAppointedOrCommission === true) {
      methodClass = 'excluded_appointed';
      reason = 'appointed municipal library board or commission excluded from elected offices';
    } else if (item.hasBoardOrRuleElectionProof === true) {
      methodClass = 'board_rule_elected';
      reason = 'board page or linked official rule supports elected trustee route';
    } else if (item.hasCountyDirectoryCorroboration === true) {
      methodClass = 'county_directory_corroborated';
      reason = 'corroborated by county election directory';
    } else if (item.hasClerkPacketCorroboration === true) {
      methodClass = 'clerk_packet_corroborated';
      reason = 'corroborated by clerk election packet';
    }

    const emitActiveRows =
      methodClass === 'board_rule_elected' ||
      methodClass === 'county_directory_corroborated' ||
      methodClass === 'clerk_packet_corroborated';

    return {
      fscskey: item.imlsRow.fscskey,
      libname: item.imlsRow.libname,
      c_legbas: legbas,
      parentUnitKind,
      createsNewSpecialDistrict,
      identityReview,
      methodClass,
      provesIndividualElection: false,
      emitActiveRows,
      reason,
    };
  });
}

export type TwinBoardMemberEntry = {
  readonly rawLabel: string;
  readonly name: string;
  readonly role: string | null;
  readonly termEnd: string | null;
};

export type TwinLibraryBoardSection = {
  readonly authorityName: string;
  readonly governance: 'elected' | 'appointed_or_commission';
  readonly excluded: boolean;
  readonly members: readonly TwinBoardMemberEntry[];
  readonly vacancyConflict: boolean;
  readonly vacancyNoticeText: string | null;
};

const IL_APPOINTED_COMMISSION_RE =
  /\b(?:appointed\s+(?:by\s+(?:the\s+)?(?:mayor|village\s+president|village\s+board|city\s+council)|board|trustees|commissioners?)|library\s+commission|advisory\s+commission)\b/iu;

const IL_STOP_SUBSECTION_RE =
  /\b(?:library\s+director|executive\s+director|administrative\s+staff|staff\s+directory|committee(?:s)?|foundation|friends\s+of)\b/iu;

const IL_MULTI_TRUSTEE_PREFIX_RE = /^(?:trustees?|board\s+members?|members?)\s*[:–—-]\s*(.+)$/iu;

const IL_MONTH_NUM: Readonly<Record<string, string>> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

function parseIlBoardTermEnd(raw: string): string | null {
  const cleaned = words(raw);
  const ym = /\b(20\d{2}-(?:0[1-9]|1[0-2]))\b/u.exec(cleaned);
  if (ym?.[1]) return ym[1];
  const monthYear =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?)\s+(20\d{2})\b/iu.exec(
      cleaned,
    );
  if (monthYear?.[1] && monthYear[2]) {
    const m = IL_MONTH_NUM[monthYear[1].slice(0, 3).toLowerCase()];
    if (m) return `${monthYear[2]}-${m}`;
  }
  const bareYear = /\b(20\d{2})\b/u.exec(cleaned);
  return bareYear?.[1] ?? null;
}

function stripLeadingHonorificOrRole(raw: string): {
  readonly name: string;
  readonly role: string | null;
} {
  let text = words(raw)
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .trim();
  let role: string | null = null;
  const leadingRole =
    /^(President|Vice[- ]?President|Secretary|Treasurer|Trustee|Chair(?:person|man|woman)?)\s*[:–—-]\s*(.+)$/iu.exec(
      text,
    );
  if (leadingRole?.[1] && leadingRole[2]) {
    role = words(leadingRole[1]);
    text = words(leadingRole[2]);
  } else {
    const trailingRole =
      /^(.+?)\s*(?:,|\s+[-–—]\s+)\s*(President|Vice[- ]?President|Secretary|Treasurer|Trustee|Chair(?:person|man|woman)?)(?:\s*[,(].*)?$/iu.exec(
        text,
      );
    if (trailingRole?.[1] && trailingRole[2]) {
      text = words(trailingRole[1]);
      role = words(trailingRole[2]);
    }
  }
  text = text.replace(/^(?:Mr\.?|Mrs\.?|Ms\.?|Dr\.?|Hon\.?)\s+/iu, '').trim();
  return { name: text, role };
}

/**
 * Parses HTML pages hosting one or two library boards (e.g. Park Forest + Olympia Fields at
 * `pfpl.org/libraryboard`):
 * - Resets authority strictly at the second board heading, retaining both separate lists.
 * - Flags vacancy conflicts when vacancy wording coexists with board cards (Olympia Fields).
 * - Excludes appointed boards & commissions (Downers Grove, Oak Brook Library Commission).
 * - Splits ONLY actual multi-trustee lists (e.g. Divernon `"Trustees: A, B, C"`).
 */
export function parseTwinLibraryBoardsHtml(html: string): readonly TwinLibraryBoardSection[] {
  if (isSuspiciousPage(html)) return [];
  const $ = load(html);
  $('script, style, noscript, nav, footer, aside, form, template').remove();

  type MutableSection = {
    authorityName: string;
    governance: 'elected' | 'appointed_or_commission';
    members: TwinBoardMemberEntry[];
    seenLabels: Set<string>;
    vacancyNoticeText: string | null;
    stopped: boolean;
  };

  const sections: MutableSection[] = [];
  let current: MutableSection | null = null;

  const container = $('main').length > 0 ? $('main').first() : $('body').first();
  const nodes = container.find('h1, h2, h3, h4, .board-card, .trustee-card, li, tr, p').toArray();

  for (const el of nodes) {
    const tag = 'tagName' in el && typeof el.tagName === 'string' ? el.tagName.toLowerCase() : '';
    const text = words($(el).text());
    if (text === '') continue;

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
      if (IL_STOP_SUBSECTION_RE.test(text)) {
        if (current !== null) current.stopped = true;
        continue;
      }
      if (/\b(?:board|trustees?|commission|library)\b/iu.test(text)) {
        current = {
          authorityName: text,
          governance: IL_APPOINTED_COMMISSION_RE.test(text) ? 'appointed_or_commission' : 'elected',
          members: [],
          seenLabels: new Set(),
          vacancyNoticeText: null,
          stopped: false,
        };
        sections.push(current);
      }
      continue;
    }

    if (current === null || current.stopped) continue;
    if (tag === 'p' && $(el).closest('.board-card, .trustee-card, li, tr').length > 0) continue;

    if (IL_APPOINTED_COMMISSION_RE.test(text)) {
      current.governance = 'appointed_or_commission';
    }
    if (IL_STOP_SUBSECTION_RE.test(text)) continue;

    if (
      /\b(?:vacan(?:t|cy)|open\s+(?:seat|position)|seeking\s+applicants?\s+to\s+fill)\b/iu.test(
        text,
      )
    ) {
      current.vacancyNoticeText = text;
      continue;
    }

    // Split ONLY actual multi-trustee lines (e.g. Divernon: "Trustees: Alice Rivera, Devon Carter, Jordan Patel").
    const multiMatch = IL_MULTI_TRUSTEE_PREFIX_RE.exec(text);
    const rawItems: string[] = multiMatch?.[1]
      ? multiMatch[1]
          .split(/\s*(?:,|;|and)\s*/iu)
          .map(words)
          .filter(Boolean)
      : [text];

    for (const rawItem of rawItems) {
      if (looksPersonal(rawItem)) continue;
      const termEnd = parseIlBoardTermEnd(rawItem);
      const withoutTerm = words(
        rawItem
          .replace(
            /\b(?:term\s*(?:ends?|expires?)?|expires?|through|thru)?\s*(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z.]*\s+)?20\d{2}\b.*$/iu,
            '',
          )
          .replace(/[,;:\s-]+$/u, ''),
      );
      const { name, role } = stripLeadingHonorificOrRole(withoutTerm);
      const parsed = holderName(name);
      if (parsed === null || !parsed.first || !parsed.last) continue;
      const labelKey = normalizeWholePersonLabel(parsed.full);
      if (labelKey === '' || current.seenLabels.has(labelKey)) continue;
      current.seenLabels.add(labelKey);
      current.members.push({
        rawLabel: rawItem,
        name: parsed.full,
        role,
        termEnd,
      });
    }
  }

  return sections.map((s) => ({
    authorityName: s.authorityName,
    governance: s.governance,
    excluded: s.governance === 'appointed_or_commission',
    members: s.members,
    vacancyConflict: s.vacancyNoticeText !== null && s.members.length > 0,
    vacancyNoticeText: s.vacancyNoticeText,
  }));
}

/**
 * Normalizes a whole person label for strict comparison within one confirmed board:
 * strips leading honorific/role prefixes, folds diacritics/accents, case, and punctuation, while
 * preserving generational suffixes (`Jr`, `Sr`, `II`, `III`, `IV`) and all given-name differences.
 */
export function normalizeWholePersonLabel(raw: string): string {
  const { name } = stripLeadingHonorificOrRole(raw);
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[.'’,-]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function firstLastSuffixKey(raw: string): string | null {
  const norm = normalizeWholePersonLabel(raw);
  const parts = norm.split(' ').filter(Boolean);
  if (parts.length < 2) return null;
  const suffixes = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v', 'vi']);
  let suffix = '';
  const lastToken = parts.at(-1) ?? '';
  const body = suffixes.has(lastToken) ? ((suffix = lastToken), parts.slice(0, -1)) : parts;
  if (body.length < 2) return null;
  return `${body[0] ?? ''} ${body.at(-1) ?? ''}${suffix ? ` ${suffix}` : ''}`;
}

export type BoardLabelRecord = {
  readonly label: string;
  readonly termEnd?: string | null;
};

export type CountyDirectoryRecord = {
  readonly label: string;
  readonly status?: 'election' | 'appointment' | 'review';
  readonly termEnd?: string | null;
};

export type LibraryBoardReconciliationResult = {
  readonly exactMatches: readonly {
    readonly boardLabel: string;
    readonly countyLabel: string;
    readonly normalizedLabel: string;
    readonly status: 'election' | 'appointment' | 'review';
    readonly termEnd: string | null;
  }[];
  readonly middleNameReviewLeads: readonly {
    readonly boardLabel: string;
    readonly countyLabel: string;
    readonly reason: string;
  }[];
  readonly unlinkedBoardRows: readonly BoardLabelRecord[];
  readonly unlinkedCountyRows: readonly CountyDirectoryRecord[];
  /** County rows without a board counterpart NEVER infer departures. */
  readonly inferredDepartures: 0;
};

/**
 * Reconciles a confirmed board's labels against a county election directory or separate term-end
 * PDF (e.g. Cook County reconciliation, Clarendon Hills term-end PDF):
 * - Compares normalized whole labels preserving suffixes and given-name differences.
 * - Requires 1-to-1 uniqueness on BOTH sides.
 * - Separates exact matches (election/appointment/review), middle-name review leads, unlinked
 *   board rows (never matching by surname/order alone!), and unlinked county rows (never inferring
 *   departures). Preserves month-only term precision (never manufacturing day of month).
 */
export function reconcileLibraryBoardWithCountyDirectory(
  boardRows: readonly BoardLabelRecord[],
  countyRows: readonly CountyDirectoryRecord[],
): LibraryBoardReconciliationResult {
  const boardByExact = new Map<string, number[]>();
  boardRows.forEach((row, idx) => {
    const key = normalizeWholePersonLabel(row.label);
    if (!key) return;
    const list = boardByExact.get(key) ?? [];
    list.push(idx);
    boardByExact.set(key, list);
  });

  const countyByExact = new Map<string, number[]>();
  countyRows.forEach((row, idx) => {
    const key = normalizeWholePersonLabel(row.label);
    if (!key) return;
    const list = countyByExact.get(key) ?? [];
    list.push(idx);
    countyByExact.set(key, list);
  });

  const matchedBoardIdx = new Set<number>();
  const matchedCountyIdx = new Set<number>();
  const exactMatches: {
    readonly boardLabel: string;
    readonly countyLabel: string;
    readonly normalizedLabel: string;
    readonly status: 'election' | 'appointment' | 'review';
    readonly termEnd: string | null;
  }[] = [];

  for (const [key, bIndices] of boardByExact.entries()) {
    const cIndices = countyByExact.get(key);
    // Strict 1-to-1 uniqueness on BOTH sides.
    if (bIndices.length !== 1 || cIndices === undefined || cIndices.length !== 1) continue;
    const bIdx = bIndices[0];
    const cIdx = cIndices[0];
    if (bIdx === undefined || cIdx === undefined) continue;
    const bRow = boardRows[bIdx];
    const cRow = countyRows[cIdx];
    if (bRow === undefined || cRow === undefined) continue;

    matchedBoardIdx.add(bIdx);
    matchedCountyIdx.add(cIdx);
    const termRaw = cRow.termEnd ?? bRow.termEnd ?? null;
    exactMatches.push({
      boardLabel: bRow.label,
      countyLabel: cRow.label,
      normalizedLabel: key,
      status: cRow.status ?? 'election',
      termEnd: termRaw !== null ? parseIlBoardTermEnd(termRaw) : null,
    });
  }

  // Conservative middle-name-only review leads on remaining unmatched rows (1-to-1 unique on both sides).
  const remBoardByFl = new Map<string, number[]>();
  boardRows.forEach((row, idx) => {
    if (matchedBoardIdx.has(idx)) return;
    const fl = firstLastSuffixKey(row.label);
    if (!fl) return;
    const list = remBoardByFl.get(fl) ?? [];
    list.push(idx);
    remBoardByFl.set(fl, list);
  });

  const remCountyByFl = new Map<string, number[]>();
  countyRows.forEach((row, idx) => {
    if (matchedCountyIdx.has(idx)) return;
    const fl = firstLastSuffixKey(row.label);
    if (!fl) return;
    const list = remCountyByFl.get(fl) ?? [];
    list.push(idx);
    remCountyByFl.set(fl, list);
  });

  const middleNameReviewLeads: {
    readonly boardLabel: string;
    readonly countyLabel: string;
    readonly reason: string;
  }[] = [];

  for (const [fl, bIndices] of remBoardByFl.entries()) {
    const cIndices = remCountyByFl.get(fl);
    if (bIndices.length !== 1 || cIndices === undefined || cIndices.length !== 1) continue;
    const bIdx = bIndices[0];
    const cIdx = cIndices[0];
    if (bIdx === undefined || cIdx === undefined) continue;
    const bRow = boardRows[bIdx];
    const cRow = countyRows[cIdx];
    if (bRow === undefined || cRow === undefined) continue;

    // Only emit middle-name lead when one side has a middle name/initial and first/last/suffix match identically.
    const bTokens = normalizeWholePersonLabel(bRow.label).split(' ');
    const cTokens = normalizeWholePersonLabel(cRow.label).split(' ');
    if (bTokens.length !== cTokens.length) {
      matchedBoardIdx.add(bIdx);
      matchedCountyIdx.add(cIdx);
      middleNameReviewLeads.push({
        boardLabel: bRow.label,
        countyLabel: cRow.label,
        reason: 'unique middle-name variant within same board; held for manual review',
      });
    }
  }

  return {
    exactMatches,
    middleNameReviewLeads,
    unlinkedBoardRows: boardRows.filter((_r, idx) => !matchedBoardIdx.has(idx)),
    unlinkedCountyRows: countyRows.filter((_r, idx) => !matchedCountyIdx.has(idx)),
    inferredDepartures: 0,
  };
}

export type IlLibraryNoticePosition = {
  readonly count: number;
  readonly termYears: number;
};

export type IlLibraryFactsAndNoticesResult = {
  readonly libraryName: string;
  readonly preferredTermYears: number | null;
  readonly localRulePreferredOverTemplate: boolean;
  readonly internalOfficerTermYears: number | null;
  readonly unpaid: boolean | null;
  readonly expensesOnlyClause: boolean;
  readonly salaryAmount: null;
  readonly vacancyInvitationConflict: boolean;
  readonly electionDate: string | null;
  readonly nonpartisan: boolean;
  readonly noPrimary: boolean;
  readonly libraryPositions: readonly IlLibraryNoticePosition[];
  /** Non-library municipal contests (e.g. Northbrook village terms, Rantoul village districts 2/4/6) kept separate. */
  readonly excludedMunicipalContestMention: boolean;
  /** Ballot presence NEVER implies a current seat is vacant. */
  readonly impliesCurrentVacancy: false;
};

const SMALL_NUM: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

function smallNum(tok: string): number {
  return SMALL_NUM[tok.toLowerCase()] ?? Number.parseInt(tok, 10);
}

/**
 * Parses Illinois municipal/township library supporting facts & April 6, 2027 election notices:
 * - Prefers dated local term reductions over statewide template (Evergreen Park).
 * - Sets unpaid flag while ensuring expenses-reimbursement clauses (Itasca) NEVER set a salary.
 * - Keeps internal 2-year officer terms strictly separate from trustee terms.
 * - Flags vacancy invitations coexisting with full board cards (Bellwood).
 * - Extracts library trustee positions separately from village trustee contests (Northbrook,
 *   Rantoul) with nonpartisan/no-primary flags (Morton Grove) and `impliesCurrentVacancy: false`.
 */
export function parseIlLibraryFactsAndNotices(input: {
  readonly libraryName: string;
  readonly text: string;
  readonly templateTermYears?: number | null;
  readonly listedCardCount?: number;
}): IlLibraryFactsAndNoticesResult {
  const cleaned = words(input.text);

  // Local term reduction rule (e.g. Evergreen Park reduced trustee terms from 6 to 4 years).
  const localReduction =
    /\b(?:reduced\s+(?:(?:trustee\s+)?terms?\s+)?(?:from\s+\d+\s+years?\s+)?to|local\s+(?:ordinance|rule|referendum)[^.\n]{0,50}?(?:to|of))\s+(\d+|four|six)[- ]?years?\b/iu.exec(
      cleaned,
    );
  const localTermYears = localReduction?.[1] ? smallNum(localReduction[1]) : null;
  const preferredTermYears = localTermYears ?? input.templateTermYears ?? null;
  const localRulePreferredOverTemplate =
    localTermYears !== null &&
    input.templateTermYears !== undefined &&
    input.templateTermYears !== null &&
    localTermYears !== input.templateTermYears;

  // Internal officer term (e.g. "officers are elected for a two-year term") kept strictly separate!
  const officerTermMatch =
    /\b(?:officers?|president|secretary|treasurer)\b[^.\n]{0,50}?\b(\d+|one|two|three)[- ]?year\s+terms?\b/iu.exec(
      cleaned,
    );
  const internalOfficerTermYears = officerTermMatch?.[1] ? smallNum(officerTermMatch[1]) : null;

  const expensesOnlyClause =
    /\b(?:actual\s+and\s+necessary\s+expenses|reimbursed\s+for\s+(?:actual\s+)?expenses|expenses\s+only)\b/iu.test(
      cleaned,
    );
  const unpaid =
    /\b(?:serve\s+without\s+(?:pay|compensation)|unpaid|no\s+compensation|without\s+salary)\b/iu.test(
      cleaned,
    )
      ? true
      : expensesOnlyClause
        ? true
        : null;

  const hasVacancyInvitation =
    /\b(?:invitation\s+to\s+fill|seeking\s+applicants?\s+to\s+fill|apply\s+to\s+fill\s+(?:a\s+)?(?:vacancy|term))\b/iu.test(
      cleaned,
    );
  const vacancyInvitationConflict = hasVacancyInvitation && (input.listedCardCount ?? 0) >= 7;

  // Election date (April 6, 2027)
  let electionDate: string | null = null;
  const dateMatch =
    /\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2})\b/iu.exec(
      cleaned,
    );
  if (dateMatch?.[1]) {
    electionDate = parseMonthDayYear(dateMatch[1]);
  }

  const nonpartisan = /\bnon[- ]?partisan\b/iu.test(cleaned);
  const noPrimary = /\bno\s+primary\b/iu.test(cleaned);

  // Extract ONLY library trustee positions, splitting sentences so village trustee/district contests
  // (Northbrook village terms, Rantoul village districts 2, 4, 6) are NEVER merged into library seats.
  const libraryPositions: IlLibraryNoticePosition[] = [];
  let excludedMunicipalContestMention = false;

  const clauses = cleaned.split(/[.;]+/u).map(words).filter(Boolean);
  for (const clause of clauses) {
    const mentionsVillageContest =
      /\b(?:village\s+trustees?|village\s+terms?|village\s+districts?\s+\d|municipal\s+trustees?|alder(?:man|person))\b/iu.test(
        clause,
      );
    const mentionsLibraryContest =
      /\blibrary\s+trustees?\b|\blibrary\s+(?:board|positions?)\b/iu.test(clause);
    if (mentionsVillageContest) {
      excludedMunicipalContestMention = true;
    }

    // Extract library-scoped segment if a sentence mentions both library and village contests.
    let targetSegment = clause;
    if (mentionsVillageContest && mentionsLibraryContest) {
      const idx = clause.search(/\bvillage\s+(?:trustees?|terms?|districts?)\b/iu);
      if (idx > 0) targetSegment = clause.slice(0, idx);
    } else if (mentionsVillageContest && !mentionsLibraryContest) {
      continue;
    }

    const posPattern =
      /\b(\d+|one|two|three|four|five|six)\s+(?:full\s+)?(\d+|two|four|six)[- ]year\s+(?:library\s+)?(?:trustee\s+)?(?:positions?|terms?|seats?)\b/giu;
    for (const m of targetSegment.matchAll(posPattern)) {
      if (!m[1] || !m[2]) continue;
      // Ignore internal officer term phrase if it appears in the same sentence.
      if (/\bofficers?\b/iu.test(targetSegment) && !mentionsLibraryContest) continue;
      const count = smallNum(m[1]);
      const termYears = smallNum(m[2]);
      if (Number.isInteger(count) && count > 0 && Number.isInteger(termYears) && termYears > 0) {
        libraryPositions.push({ count, termYears });
      }
    }
  }

  return {
    libraryName: words(input.libraryName),
    preferredTermYears,
    localRulePreferredOverTemplate,
    internalOfficerTermYears,
    unpaid,
    expensesOnlyClause,
    salaryAmount: null,
    vacancyInvitationConflict,
    electionDate,
    nonpartisan,
    noPrimary,
    libraryPositions,
    excludedMunicipalContestMention,
    impliesCurrentVacancy: false,
  };
}

export type IlMunicipalTownshipLibraryTarget = {
  readonly imlsRow: ImlsLibraryRow;
  readonly unitName: string;
  readonly county: string | null;
  readonly url: string;
  readonly hasBoardOrRuleElectionProof?: boolean;
  readonly hasCountyDirectoryCorroboration?: boolean;
  readonly hasClerkPacketCorroboration?: boolean;
  readonly isAppointedOrCommission?: boolean;
  readonly asOf?: string | null;
};

/** Verified Illinois municipal and township public library board targets. */
export const IL_MUNICIPAL_TOWNSHIP_LIBRARY_TARGETS: readonly IlMunicipalTownshipLibraryTarget[] = [
  {
    imlsRow: {
      fscskey: 'IL0417',
      libname: 'Park Forest Public Library',
      stabr: 'IL',
      zip: '60466',
      phone: null,
      c_legbas: 'CI',
    },
    unitName: 'Park Forest',
    county: 'Cook',
    url: 'https://www.pfpl.org/libraryboard',
    hasBoardOrRuleElectionProof: true,
  },
];

/**
 * Live networked reader for verified Illinois municipal & township public library boards.
 * Enforces IMLS authority crosswalk first (holding `method_unknown` and excluding appointed boards)
 * and parses twin-board pages cleanly without creating special districts for `CI`/`TO` libraries.
 * Calling with no targets fails instead of returning `ok` with 0 rows.
 */
export async function readIlMunicipalTownshipLibraries(
  ctx: RunContext,
  targets: readonly IlMunicipalTownshipLibraryTarget[] = [],
): Promise<DirectoryRead> {
  const directory = IL_MUNICIPAL_TOWNSHIP_LIBRARIES.key;
  if (targets.length === 0) {
    ctx.log.warn('roster.empty_targets', { directory, state: 'IL' });
    return { kind: 'failed', directory };
  }
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let docs = 0;

  for (const target of targets) {
    const [xwalk] = crosswalkIlMunicipalTownshipLibraries([target]);
    if (xwalk === undefined || !xwalk.emitActiveRows) {
      unread.push(`${target.unitName} | ${xwalk?.methodClass ?? 'method_unknown'}`);
      continue;
    }

    const page = await fetchBody(ctx, target.url, {
      class: 'crawl',
      maxBytes: 1_500_000,
      state: 'IL',
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'deferred') return readFailure(directory, page);
      if (page.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    docs += 1;
    const html = new TextDecoder('utf-8').decode(page.bytes);
    const sections = parseTwinLibraryBoardsHtml(html).filter((s) => !s.excluded);
    const targetLower = words(target.unitName).toLowerCase();
    const matchedSection =
      sections.find((s) => s.authorityName.toLowerCase().includes(targetLower)) ?? sections[0];
    if (matchedSection === undefined || matchedSection.members.length === 0) {
      unread.push(`${target.unitName} | empty`);
      continue;
    }

    const seenKeys = new Set<string>();
    for (const member of matchedSection.members) {
      if (isTermEndBeyondReaderFloor(member.termEnd, ctx.today)) continue;
      const parsed = holderName(member.name);
      if (parsed === null || !parsed.first || !parsed.last) continue;
      const pk = nameKey(parsed.first, parsed.last);
      if (!pk || seenKeys.has(pk)) continue;
      seenKeys.add(pk);

      rows.push(
        directoryRow({
          directory,
          unit: {
            state: 'IL',
            name: target.unitName,
            kind: xwalk.parentUnitKind,
            county: target.county,
          },
          officeTitle: 'Library Trustee',
          bodyName: 'Library Board of Trustees',
          role: member.role,
          holder: parsed,
          termEnd: member.termEnd,
          selection: 'elected',
          asOf: target.asOf && isIsoDate(target.asOf) ? target.asOf : null,
          sourceUrl: page.finalUrl,
          quote: words(
            `${target.unitName} | ${parsed.full}${member.role ? ` | ${member.role}` : ''}${member.termEnd ? ` | Term ends ${member.termEnd}` : ''}`,
          ),
          readOn: ctx.today,
        }),
      );
    }
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, docs, cleaned.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
