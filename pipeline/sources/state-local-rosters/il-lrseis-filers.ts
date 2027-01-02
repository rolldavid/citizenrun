// Illinois County Clerks' Local Records Statement of Economic Interests (LRSEIS) public search
// reader (5 ILCS 420/4A) covering the 14 verified working counties.
//
// Strict data-minimization and accuracy guards:
// 1. Retains ONLY `body`, `title`, `name`, and `filingDate` from the public Export List CSV.
//    Every other field (home/mailing address, city/state/zip, email, phone, filer ID, statement
//    link) is dropped immediately on parse and NEVER stored or echoed in quotes.
// 2. Never opens individual economic interest statements.
// 3. Maps ONLY verified elected township and municipal titles to canonical office types; rejects
//    staff, department heads, planning/zoning/pension boards, appointed fire trustees, and blank
//    titles (e.g. Logan County blank-title rows).
// 4. Additive-only seating: seats names ONLY when `filers.length <= expectedSeats` (when more
//    people filed than seats exist, holds the office rather than guessing between outgoing and
//    incoming holders); never removes an existing holder, and a 2025 election winner beats a filer.
// 5. Never bypasses logins or CAPTCHAs; respects `robots.txt` via the browser session route hook.
import { looksPersonal, nameKey, parseName } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { cleanRows, countsOf, directoryRow, holderName, withoutContact, words } from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['il-lrseis-filers-north', 'il-lrseis-filers-south'] as const;

export const IL_LRSEIS_VOWEL_QUERIES = ['a', 'e', 'i', 'o', 'u', 'y'] as const;
export const IL_LRSEIS_DEFAULT_FILING_YEAR = '2026';

export type IlLrseisCountySpec = {
  readonly slug: string;
  readonly county: string;
  readonly group: 'north' | 'south';
  readonly hasTownships: boolean;
};

/** The 14 verified working Illinois LRSEIS counties (export succeeds cleanly). */
export const IL_LRSEIS_COUNTIES: readonly IlLrseisCountySpec[] = Object.freeze([
  { slug: 'bond', county: 'Bond County', group: 'south', hasTownships: true },
  { slug: 'clark', county: 'Clark County', group: 'south', hasTownships: true },
  { slug: 'dekalb', county: 'DeKalb County', group: 'north', hasTownships: true },
  { slug: 'douglas', county: 'Douglas County', group: 'south', hasTownships: true },
  { slug: 'grundy', county: 'Grundy County', group: 'north', hasTownships: true },
  { slug: 'hamilton', county: 'Hamilton County', group: 'south', hasTownships: true },
  { slug: 'jodaviess', county: 'Jo Daviess County', group: 'north', hasTownships: true },
  { slug: 'logan', county: 'Logan County', group: 'north', hasTownships: true },
  { slug: 'mclean', county: 'McLean County', group: 'north', hasTownships: true },
  { slug: 'pike', county: 'Pike County', group: 'south', hasTownships: true },
  { slug: 'sangamon', county: 'Sangamon County', group: 'south', hasTownships: true },
  { slug: 'will', county: 'Will County', group: 'north', hasTownships: true },
  { slug: 'williamson', county: 'Williamson County', group: 'south', hasTownships: false },
  { slug: 'winnebago', county: 'Winnebago County', group: 'north', hasTownships: true },
]);

/** Counties where the public LRSEIS page opens but CSV export fails (timed out twice). */
export const IL_LRSEIS_EXCLUDED_COUNTIES = Object.freeze(['alexander', 'shelby'] as const);

export function ilLrseisHost(slug: string): string {
  return `${slug.toLowerCase()}county.lrseis.com`;
}

export function ilLrseisSearchUrl(slug: string): string {
  return `https://${ilLrseisHost(slug)}/search`;
}

export const IL_LRSEIS_NORTH_SOURCE: DirectorySource = {
  key: 'il-lrseis-filers-north',
  state: 'IL',
  name: 'Illinois County Clerks LRSEIS Statement of Economic Interests Filers (Northern Counties)',
  publisher: 'Illinois County Clerks (DeKalb, Grundy, Jo Daviess, Logan, McLean, Will, Winnebago)',
  url: ilLrseisSearchUrl('mclean'),
  hosts: IL_LRSEIS_COUNTIES.filter((c) => c.group === 'north').map((c) => ilLrseisHost(c.slug)),
  form: 'csv',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: ilLrseisSearchUrl('mclean'),
    sentence:
      'Public Statement of Economic Interests filer lists published by Illinois county clerks under 5 ILCS 420/4A without login or automated-access challenge.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'asOf'],
  notes:
    'Exports public 2026 SEI filer lists across 7 northern Illinois LRSEIS counties via headless Chromium vowel search (a, e, i, o, u, y). Retains only body, title, name, and filing date; maps elected titles only; additive-only seating when filers <= seats; never opens individual statements.',
};

export const IL_LRSEIS_SOUTH_SOURCE: DirectorySource = {
  key: 'il-lrseis-filers-south',
  state: 'IL',
  name: 'Illinois County Clerks LRSEIS Statement of Economic Interests Filers (Central & Southern Counties)',
  publisher: 'Illinois County Clerks (Bond, Clark, Douglas, Hamilton, Pike, Sangamon, Williamson)',
  url: ilLrseisSearchUrl('sangamon'),
  hosts: IL_LRSEIS_COUNTIES.filter((c) => c.group === 'south').map((c) => ilLrseisHost(c.slug)),
  form: 'csv',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: ilLrseisSearchUrl('sangamon'),
    sentence:
      'Public Statement of Economic Interests filer lists published by Illinois county clerks under 5 ILCS 420/4A without login or automated-access challenge.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'asOf'],
  notes:
    'Exports public 2026 SEI filer lists across 7 central/southern Illinois LRSEIS counties via headless Chromium vowel search (a, e, i, o, u, y), excluding Shelby and Alexander where export fails. Retains only body, title, name, and filing date; never opens individual statements.',
};

/** Minimized public filer record — strictly body, title, name, and filingDate ONLY. */
export type IlLrseisFilerRecord = {
  readonly body: string;
  readonly title: string;
  readonly name: string;
  readonly filingDate: string | null;
};

export type IlMappedOfficeType =
  'mayor' | 'city-council' | 'city-officer' | 'township-board' | 'township-officer';

export type IlTitleMapping =
  | {
      readonly ok: true;
      readonly officeTypeId: IlMappedOfficeType;
      readonly canonicalTitle: string;
      readonly unitKind: DirectoryUnitKind;
    }
  | {
      readonly ok: false;
      readonly reason:
        'blank_title' | 'non_elected_or_staff' | 'appointed_fire_trustee' | 'unmapped_title';
    };

export type IlLrseisParsedFiler = IlLrseisFilerRecord & {
  readonly county: string;
  readonly countySlug: string;
  readonly holder: HolderName;
  readonly mapping: Extract<IlTitleMapping, { readonly ok: true }>;
};

export type IlLrseisParseSummary = {
  readonly county: string;
  readonly countySlug: string;
  readonly rawRowCount: number;
  readonly deduplicatedCount: number;
  readonly mappedFilers: readonly IlLrseisParsedFiler[];
  readonly skippedBlankTitle: number;
  readonly skippedNonElected: number;
  readonly skippedFireTrustee: number;
  readonly skippedUnmapped: number;
  readonly skippedInvalidNameOrContact: number;
};

const NON_ELECTED_TITLE_RE =
  /\b(?:planning|plan commission|zoning|appeals|pension|police pension|fire pension|employee|staff|department head|director|administrator|manager|attorney|counsel|solicitor|engineer|chief|marshal|inspector|building|superintendent|principal|teacher|professor|secretary|deputy|assistant|coordinator|specialist|analyst|consultant|committee member|advisory|commissioner of public works|public works|human resources|finance director|budget|procurement|librarian|fire chief|police chief|code enforcement|economic development)\b/i;

const FIRE_DISTRICT_BODY_RE = /\bfire\s+protection\b|\bfire\s+district\b/i;
const TOWNSHIP_BODY_RE = /\btownship\b|\btwp\.?\b|\broad\s+district\b/i;
const VILLAGE_BODY_RE = /\bvillage\b/i;
const CITY_BODY_RE = /\bcity\b|\btown\s+of\b/i;

/** Splits a combined LRSEIS `body - title` or `body / title` field when no separate title exists. */
export function splitIlLrseisBodyAndTitle(
  rawBody: string,
  rawTitle: string,
): { readonly body: string; readonly title: string } {
  const body = words(rawBody);
  const title = words(rawTitle);
  if (body !== '' && title !== '') {
    return { body, title };
  }
  const combined = body !== '' ? body : title;
  if (combined === '') return { body: '', title: '' };

  const sep = /\s+(?:-|–|—|\/|:|\|)\s+/.exec(combined);
  if (sep !== null && sep.index > 0) {
    return {
      body: words(combined.slice(0, sep.index)),
      title: words(combined.slice(sep.index + sep[0].length)),
    };
  }
  return { body, title };
}

/**
 * Strictly maps an Illinois LRSEIS body + title pair to an elected local office type.
 * Staff, advisory/planning/zoning/pension boards, appointed fire trustees, and blank titles are
 * explicitly rejected.
 */
export function mapIlLrseisTitleToOffice(body: string, title: string): IlTitleMapping {
  const cleanTitle = words(title);
  const cleanBody = words(body);
  if (cleanTitle === '') {
    return { ok: false, reason: 'blank_title' };
  }
  if (NON_ELECTED_TITLE_RE.test(cleanTitle)) {
    return { ok: false, reason: 'non_elected_or_staff' };
  }
  if (FIRE_DISTRICT_BODY_RE.test(cleanBody) && /\btrustee\b/i.test(cleanTitle)) {
    return { ok: false, reason: 'appointed_fire_trustee' };
  }

  const isTownship = TOWNSHIP_BODY_RE.test(cleanBody) || /\btownship\b/i.test(cleanTitle);
  const isVillage = VILLAGE_BODY_RE.test(cleanBody) || /\bvillage\b/i.test(cleanTitle);
  const isCity = CITY_BODY_RE.test(cleanBody) || /\bcity\b/i.test(cleanTitle);

  if (isTownship) {
    if (/^(?:township\s+)?supervisor$/i.test(cleanTitle)) {
      return {
        ok: true,
        officeTypeId: 'township-officer',
        canonicalTitle: 'Township Supervisor',
        unitKind: 'township',
      };
    }
    if (/^(?:township\s+)?clerk$/i.test(cleanTitle)) {
      return {
        ok: true,
        officeTypeId: 'township-officer',
        canonicalTitle: 'Township Clerk',
        unitKind: 'township',
      };
    }
    if (/^(?:township\s+)?(?:highway|road)\s+commissioner$/i.test(cleanTitle)) {
      return {
        ok: true,
        officeTypeId: 'township-officer',
        canonicalTitle: 'Highway Commissioner',
        unitKind: 'township',
      };
    }
    if (/^(?:(?:township|multi-?township)\s+)?assessor$/i.test(cleanTitle)) {
      return {
        ok: true,
        officeTypeId: 'township-officer',
        canonicalTitle: 'Township Assessor',
        unitKind: 'township',
      };
    }
    if (/^(?:township\s+)?collector$/i.test(cleanTitle)) {
      return {
        ok: true,
        officeTypeId: 'township-officer',
        canonicalTitle: 'Township Collector',
        unitKind: 'township',
      };
    }
    if (/^(?:township\s+)?trustee(?:\s+of\s+township)?$/i.test(cleanTitle)) {
      return {
        ok: true,
        officeTypeId: 'township-board',
        canonicalTitle: 'Township Trustee',
        unitKind: 'township',
      };
    }
  }

  if (/^(?:city\s+)?mayor$/i.test(cleanTitle) || /^village\s+president$/i.test(cleanTitle)) {
    return {
      ok: true,
      officeTypeId: 'mayor',
      canonicalTitle: isVillage ? 'Village President' : 'Mayor',
      unitKind: isVillage ? 'village' : 'city',
    };
  }
  if (
    /^(?:city|village|municipal)\s+clerk$/i.test(cleanTitle) ||
    (!isTownship && /^clerk$/i.test(cleanTitle) && (isCity || isVillage))
  ) {
    return {
      ok: true,
      officeTypeId: 'city-officer',
      canonicalTitle: isVillage ? 'Village Clerk' : 'City Clerk',
      unitKind: isVillage ? 'village' : 'city',
    };
  }
  if (
    /^(?:city|village|municipal)\s+treasurer$/i.test(cleanTitle) ||
    (!isTownship && /^treasurer$/i.test(cleanTitle) && (isCity || isVillage))
  ) {
    return {
      ok: true,
      officeTypeId: 'city-officer',
      canonicalTitle: isVillage ? 'Village Treasurer' : 'City Treasurer',
      unitKind: isVillage ? 'village' : 'city',
    };
  }
  if (
    /^(?:alderman|alderwoman|alderperson|city\s+council(?:\s+member)?|council\s*(?:member|man|woman)|councilperson)(?:\s+(?:ward|dist(?:rict)?)\s*\d+)?$/i.test(
      cleanTitle,
    ) ||
    (/^commissioner$/i.test(cleanTitle) && isCity)
  ) {
    return {
      ok: true,
      officeTypeId: 'city-council',
      canonicalTitle: 'Alderperson',
      unitKind: 'city',
    };
  }
  if (/^(?:village\s+)?trustee$/i.test(cleanTitle) && isVillage) {
    return {
      ok: true,
      officeTypeId: 'city-council',
      canonicalTitle: 'Village Trustee',
      unitKind: 'village',
    };
  }

  return { ok: false, reason: 'unmapped_title' };
}

/** Parses an RFC-4180 CSV string into string rows (handles BOM and quoted fields). */
export function parseCsvRows(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === undefined) continue;
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleaned[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) {
      rows.push(row);
    }
  }

  return rows;
}

function normalizeIsoDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso?.[1] && iso[2] && iso[3]) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(trimmed);
  if (mdy?.[1] && mdy[2] && mdy[3]) {
    return `${mdy[3]}-${String(Number(mdy[1])).padStart(2, '0')}-${String(Number(mdy[2])).padStart(2, '0')}`;
  }
  return null;
}

function findColumn(headers: readonly string[], patterns: readonly RegExp[]): number {
  for (const pat of patterns) {
    const idx = headers.findIndex((h) => pat.test(h));
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * Parses one or more exported LRSEIS CSV payloads for an Illinois county.
 * Strips EVERY field except `body`, `title`, `name`, and `filingDate` immediately on read,
 * deduplicates across vowel-query exports, and maps strictly to elected local offices.
 */
export function parseIlLrseisCsv(
  csvPayloads: string | readonly string[],
  countySpec: IlLrseisCountySpec,
): IlLrseisParseSummary {
  const payloads = typeof csvPayloads === 'string' ? [csvPayloads] : csvPayloads;
  const deduped = new Map<string, IlLrseisFilerRecord>();
  let rawRowCount = 0;

  for (const csv of payloads) {
    const rows = parseCsvRows(csv);
    const headerRow = rows[0];
    if (headerRow === undefined) continue;
    const headers = headerRow.map((h) => words(h).toLowerCase());

    const firstCol = findColumn(headers, [/^first\s*name$/, /^first$/]);
    const middleCol = findColumn(headers, [/^middle\s*(?:name|initial)?$/, /^mi$/]);
    const lastCol = findColumn(headers, [/^last\s*name$/, /^last$/]);
    const fullNameCol = findColumn(headers, [/^filer\s*name$/, /^full\s*name$/, /^name$/]);
    const bodyCol = findColumn(headers, [
      /^unit\s+of\s+government$/,
      /^agency$/,
      /^government\s+unit$/,
      /^body$/,
      /^entity$/,
      /^jurisdiction$/,
    ]);
    const titleCol = findColumn(headers, [
      /^office\s*\/?\s*position$/,
      /^position$/,
      /^title$/,
      /^office$/,
    ]);
    const dateCol = findColumn(headers, [
      /^date\s+filed$/,
      /^filing\s+date$/,
      /^filed\s+date$/,
      /^filed$/,
    ]);

    for (const cells of rows.slice(1)) {
      rawRowCount += 1;

      // Read ONLY name, body, title, and filingDate — ignore all address/email/phone/URL columns.
      let rawName = '';
      if (fullNameCol !== -1) {
        rawName = words(cells[fullNameCol] ?? '');
      } else if (firstCol !== -1 || lastCol !== -1) {
        const parts = [
          firstCol !== -1 ? words(cells[firstCol] ?? '') : '',
          middleCol !== -1 ? words(cells[middleCol] ?? '') : '',
          lastCol !== -1 ? words(cells[lastCol] ?? '') : '',
        ].filter((p) => p !== '');
        rawName = parts.join(' ');
      }

      const rawBody = bodyCol !== -1 ? (cells[bodyCol] ?? '') : '';
      const rawTitle = titleCol !== -1 ? (cells[titleCol] ?? '') : '';
      const { body, title } = splitIlLrseisBodyAndTitle(rawBody, rawTitle);
      const filingDate = dateCol !== -1 ? normalizeIsoDate(cells[dateCol] ?? '') : null;

      if (rawName === '' || body === '') continue;

      const key = `${body.toLowerCase()}|${title.toLowerCase()}|${
        (() => {
          const p = parseName(rawName, 'auto');
          return nameKey(p.first, p.last);
        })() ?? rawName.toLowerCase()
      }|${filingDate ?? ''}`;
      if (!deduped.has(key)) {
        deduped.set(key, {
          body,
          title,
          name: rawName,
          filingDate,
        });
      }
    }
  }

  const mappedFilers: IlLrseisParsedFiler[] = [];
  let skippedBlankTitle = 0;
  let skippedNonElected = 0;
  let skippedFireTrustee = 0;
  let skippedUnmapped = 0;
  let skippedInvalidNameOrContact = 0;

  for (const record of deduped.values()) {
    if (looksPersonal(record.name) || looksPersonal(record.body) || looksPersonal(record.title)) {
      skippedInvalidNameOrContact += 1;
      continue;
    }

    const mapping = mapIlLrseisTitleToOffice(record.body, record.title);
    if (!mapping.ok) {
      if (mapping.reason === 'blank_title') skippedBlankTitle += 1;
      else if (mapping.reason === 'non_elected_or_staff') skippedNonElected += 1;
      else if (mapping.reason === 'appointed_fire_trustee') skippedFireTrustee += 1;
      else skippedUnmapped += 1;
      continue;
    }

    const parsedHolder = holderName(record.name);
    if (parsedHolder === null) {
      skippedInvalidNameOrContact += 1;
      continue;
    }

    mappedFilers.push({
      ...record,
      county: countySpec.county,
      countySlug: countySpec.slug,
      holder: parsedHolder,
      mapping,
    });
  }

  return {
    county: countySpec.county,
    countySlug: countySpec.slug,
    rawRowCount,
    deduplicatedCount: deduped.size,
    mappedFilers,
    skippedBlankTitle,
    skippedNonElected,
    skippedFireTrustee,
    skippedUnmapped,
    skippedInvalidNameOrContact,
  };
}

export type IlSeatTarget = {
  readonly body: string;
  readonly officeTypeId: IlMappedOfficeType;
  readonly canonicalTitle?: string;
  readonly expectedSeats: number | null;
  /** True when a 2025 election winner already holds this office (beats any filer). */
  readonly has2025ElectionWinner?: boolean;
  /** True when the target office is a ward- or district-specific seat (refuse unwarded filers). */
  readonly isWardSeat?: boolean;
  /** True when filers must be corroborated by a second official proof (e.g. April canvass or yearbook). */
  readonly requiresSecondProof?: boolean;
  /** Normalized `nameKey` values corroborated by an independent official source for this target. */
  readonly corroboratedNameKeys?: ReadonlySet<string>;
};

const EXPLICIT_WARD_OR_DISTRICT_RE = /\b(?:ward|dist(?:rict)?)\s*#?\s*\d+\b/i;

export type IlSeatingOutcome = {
  readonly seated: readonly IlLrseisParsedFiler[];
  readonly heldMoreFilersThanSeats: readonly {
    readonly body: string;
    readonly officeTypeId: IlMappedOfficeType;
    readonly canonicalTitle: string | null;
    readonly expectedSeats: number;
    readonly filerCount: number;
  }[];
  readonly skippedElectionWinnerPrecedence: number;
  readonly heldUnwardedOnWardSeat: number;
  readonly heldAwaitingSecondProof: number;
  readonly proposedBoardSizes: readonly {
    readonly body: string;
    readonly officeTypeId: IlMappedOfficeType;
    readonly proposedSeats: number;
    readonly confirmed: false;
  }[];
  readonly additiveOnly: true;
};

/**
 * Applies Illinois LRSEIS seating safety rules:
 * - Additive only: never removes an existing holder.
 * - A 2025 election winner beats a filer.
 * - Never matches an unwarded filer row onto a ward- or district-specific seat.
 * - When `requiresSecondProof` is set, seats only filers corroborated by an independent official
 *   record (e.g. April 2025 canvass, county yearbook, or township directory).
 * - Seats names ONLY when distinct filers <= expectedSeats (never guesses when filers > seats).
 * - Never infers board size from filer counts (`confirmed: false` lead only).
 */
export function seatIlLrseisFilers(
  filers: readonly IlLrseisParsedFiler[],
  targets: readonly IlSeatTarget[],
): IlSeatingOutcome {
  const byType = new Map<string, IlLrseisParsedFiler[]>();
  const byTitle = new Map<string, IlLrseisParsedFiler[]>();
  for (const filer of filers) {
    const typeKey = `${filer.body.toLowerCase()}|${filer.mapping.officeTypeId}`;
    const typeList = byType.get(typeKey) ?? [];
    if (
      !typeList.some(
        (existing) =>
          nameKey(existing.holder.first, existing.holder.last) ===
          nameKey(filer.holder.first, filer.holder.last),
      )
    ) {
      typeList.push(filer);
    }
    byType.set(typeKey, typeList);

    const titleKey = `${typeKey}|${filer.mapping.canonicalTitle.toLowerCase()}`;
    const titleList = byTitle.get(titleKey) ?? [];
    if (
      !titleList.some(
        (existing) =>
          nameKey(existing.holder.first, existing.holder.last) ===
          nameKey(filer.holder.first, filer.holder.last),
      )
    ) {
      titleList.push(filer);
    }
    byTitle.set(titleKey, titleList);
  }

  const seated: IlLrseisParsedFiler[] = [];
  const heldMoreFilersThanSeats: {
    body: string;
    officeTypeId: IlMappedOfficeType;
    canonicalTitle: string | null;
    expectedSeats: number;
    filerCount: number;
  }[] = [];
  const proposedBoardSizes: {
    body: string;
    officeTypeId: IlMappedOfficeType;
    proposedSeats: number;
    confirmed: false;
  }[] = [];
  let skippedElectionWinnerPrecedence = 0;
  let heldUnwardedOnWardSeat = 0;
  let heldAwaitingSecondProof = 0;

  for (const target of targets) {
    const baseKey = `${target.body.toLowerCase()}|${target.officeTypeId}`;
    let group =
      target.canonicalTitle !== undefined
        ? (byTitle.get(`${baseKey}|${target.canonicalTitle.toLowerCase()}`) ?? [])
        : (byType.get(baseKey) ?? []);
    if (group.length === 0) continue;

    if (target.has2025ElectionWinner) {
      skippedElectionWinnerPrecedence += group.length;
      continue;
    }

    if (target.isWardSeat) {
      const warded = group.filter((f) => EXPLICIT_WARD_OR_DISTRICT_RE.test(f.title));
      heldUnwardedOnWardSeat += group.length - warded.length;
      group = warded;
      if (group.length === 0) continue;
    }

    if (target.requiresSecondProof) {
      const corroborated = target.corroboratedNameKeys;
      const verified =
        corroborated === undefined
          ? []
          : group.filter((f) => {
              const k = nameKey(f.holder.first, f.holder.last);
              return k !== null && corroborated.has(k);
            });
      heldAwaitingSecondProof += group.length - verified.length;
      group = verified;
      if (group.length === 0) continue;
    }

    if (target.expectedSeats === null) {
      if (group.length >= 1 && group.length <= 9) {
        proposedBoardSizes.push({
          body: target.body,
          officeTypeId: target.officeTypeId,
          proposedSeats: group.length,
          confirmed: false,
        });
      }
      continue;
    }

    if (group.length > target.expectedSeats) {
      heldMoreFilersThanSeats.push({
        body: target.body,
        officeTypeId: target.officeTypeId,
        canonicalTitle: target.canonicalTitle ?? null,
        expectedSeats: target.expectedSeats,
        filerCount: group.length,
      });
      continue;
    }

    seated.push(...group);
  }

  return {
    seated,
    heldMoreFilersThanSeats,
    skippedElectionWinnerPrecedence,
    heldUnwardedOnWardSeat,
    heldAwaitingSecondProof,
    proposedBoardSizes,
    additiveOnly: true,
  };
}

/** Converts seated Illinois LRSEIS filers into clean `DirectoryRow` values with zero contact PII. */
export function toIlLrseisDirectoryRows(
  seated: readonly IlLrseisParsedFiler[],
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = seated.map((filer) => {
    const spec = IL_LRSEIS_COUNTIES.find((c) => c.slug === filer.countySlug);
    const directory = spec?.group === 'north' ? 'il-lrseis-filers-north' : 'il-lrseis-filers-south';
    return directoryRow({
      directory,
      unit: {
        state: 'IL',
        name: filer.body,
        kind: filer.mapping.unitKind,
        county: filer.county,
      },
      officeTitle: filer.mapping.canonicalTitle,
      bodyName: filer.body,
      holder: filer.holder,
      selection: 'elected',
      sourceUrl: ilLrseisSearchUrl(filer.countySlug),
      quote: `${filer.body} | ${filer.title} | ${filer.holder.full}`,
      readOn,
      asOf: filer.filingDate,
    });
  });

  return cleanRows(rows).rows;
}

/** Minimal injectable browser session interface matching headless Chromium LRSEIS export flow. */
export type IlLrseisBrowserDriver = {
  gotoSearch(url: string): Promise<void>;
  selectFilingYear(preferredYear: string): Promise<string>;
  exportLastNameQuery(letter: string): Promise<string>;
  close(): Promise<void>;
};

export type IlLrseisCountyFetchResult = {
  readonly county: string;
  readonly countySlug: string;
  readonly filingYear: string;
  readonly summary: IlLrseisParseSummary;
};

/**
 * Executes the public LRSEIS vowel-query export workflow (`a, e, i, o, u, y`) for one verified
 * county via an injectable Playwright browser driver (respects `robots.txt`; never bypasses
 * logins or CAPTCHAs; rejects excluded counties Alexander and Shelby).
 */
export async function fetchIlLrseisCountyFilers(
  countySlug: string,
  driver: IlLrseisBrowserDriver,
  opts: { readonly filingYear?: string } = {},
): Promise<IlLrseisCountyFetchResult> {
  const slug = countySlug.toLowerCase();
  const spec = IL_LRSEIS_COUNTIES.find((c) => c.slug === slug);
  if (spec === undefined) {
    throw new Error(`Unsupported or excluded Illinois LRSEIS county: ${countySlug}`);
  }

  const preferredYear = opts.filingYear ?? IL_LRSEIS_DEFAULT_FILING_YEAR;
  const csvPayloads: string[] = [];

  try {
    await driver.gotoSearch(ilLrseisSearchUrl(spec.slug));
    const filingYear = await driver.selectFilingYear(preferredYear);
    for (const letter of IL_LRSEIS_VOWEL_QUERIES) {
      const csv = await driver.exportLastNameQuery(letter);
      if (csv.trim() !== '') {
        csvPayloads.push(csv);
      }
    }
    const summary = parseIlLrseisCsv(csvPayloads, spec);
    return {
      county: spec.county,
      countySlug: spec.slug,
      filingYear,
      summary,
    };
  } finally {
    await driver.close();
  }
}

/**
 * Standard `DirectoryRead` entrypoint for Illinois LRSEIS north/south county groups:
 * reads saved county CSV exports from `datasets/il-lrseis-filers/<slug>.csv` in the run bucket
 * (or runs an optional injectable browser driver factory) and emits zero-PII DirectoryRows.
 */
export async function readIlLrseisFilers(
  ctx: RunContext,
  group: 'north' | 'south',
  opts: {
    readonly driverFactory?: (spec: IlLrseisCountySpec) => IlLrseisBrowserDriver;
    readonly filingYear?: string;
  } = {},
): Promise<DirectoryRead> {
  const source = group === 'north' ? IL_LRSEIS_NORTH_SOURCE : IL_LRSEIS_SOUTH_SOURCE;
  const counties = IL_LRSEIS_COUNTIES.filter((c) => c.group === group);
  const allRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let documents = 0;

  for (const spec of counties) {
    let summary: IlLrseisParseSummary | null = null;
    if (opts.driverFactory !== undefined) {
      const driver = opts.driverFactory(spec);
      const fetched = await fetchIlLrseisCountyFilers(spec.slug, driver, {
        ...(opts.filingYear === undefined ? {} : { filingYear: opts.filingYear }),
      });
      summary = fetched.summary;
      documents += 1;
    } else {
      const key = `datasets/il-lrseis-filers/${spec.slug}.csv`;
      const raw = await ctx.bucket.getBytes(key);
      if (raw !== null) {
        summary = parseIlLrseisCsv([new TextDecoder('utf-8').decode(raw)], spec);
        documents += 1;
      }
    }
    if (summary === null || summary.mappedFilers.length === 0) continue;
    allRows.push(...toIlLrseisDirectoryRows(summary.mappedFilers, ctx.today));
  }

  if (documents === 0 || allRows.length === 0) {
    return { kind: 'not_found', directory: source.key, url: source.url };
  }
  const clean = cleanRows(allRows);
  const safeUnread = withoutContact(unreadLines);
  return {
    kind: 'ok',
    directory: source.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}
