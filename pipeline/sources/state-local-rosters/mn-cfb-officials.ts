// Minnesota Campaign Finance and Public Disclosure Board: Agencies with Their Officials
// public JSON grid reader.
//
// Reads the Board's single public JSON endpoint:
// `https://cfb.mn.gov/reports/api/grid_data/%7B%22action%22%3A%22agencies-with-their-officials%22%2C%22params%22%3A%5B%22all%22%5D%2C%22type%22%3A%22current-lists%22%7D`
// (human viewer: `https://cfb.mn.gov/reports/current-lists/#/agencies-with-their-officials/all/`).
//
// Streams the JSON strictly in memory (`transientStream: true`) and never opens
// individual official pages. Keeps sitting elected Soil and Water Conservation
// District Supervisors (88 districts, 5-seat cap), County Commissioners carrying
// an explicit district seat (87 counties, 5- or 7-seat statutory cap), and
// sitting elected Minnesota appellate and district court judges (322 seats).
// Excludes unmatchable districtless commissioners and all appointed state boards,
// watershed districts, metropolitan agencies, authorities, and staff. Records
// Minn. Stat. § 10A.35 non-commercial notice in source metadata.
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  joinMnJudgesWithBallots,
  mnJoinedJudgesToDirectoryRows,
  readMnJudicialBallotFiles,
} from './mn-judges-ballot.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['mn-cfb-officials'] as const;

export const MN_CFB_VIEWER_URL =
  'https://cfb.mn.gov/reports/current-lists/#/agencies-with-their-officials/all/';

export const MN_CFB_GRID_URL =
  'https://cfb.mn.gov/reports/api/grid_data/%7B%22action%22%3A%22agencies-with-their-officials%22%2C%22params%22%3A%5B%22all%22%5D%2C%22type%22%3A%22current-lists%22%7D';

export const MN_CFB_OFFICIALS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MN',
  name: 'Minnesota Campaign Finance Board Agencies with Their Officials',
  publisher: 'Minnesota Campaign Finance and Public Disclosure Board',
  url: MN_CFB_GRID_URL,
  hosts: ['cfb.mn.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://cfb.mn.gov/reports-and-data/self-help/data-downloads/campaign-finance/',
    sentence:
      'Public agency and official roster published under Minn. Stat. Ch. 10A; subject to Minn. Stat. § 10A.35 prohibition on commercial sale or solicitation.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection', 'asOf'],
  notes:
    'Streams the Minnesota Campaign Finance Board public JSON grid strictly in memory (`transientStream: true`), keeping elected Soil and Water Conservation District supervisors, County Commissioners, and Minnesota judges while enforcing statutory board and judicial district seat caps and excluding all appointed agencies and contact details.',
};

const MAX_JSON_BYTES = 12_000_000;

/** Minnesota counties authorized seven county commissioners rather than five. */
const MN_SEVEN_SEAT_COUNTIES: ReadonlySet<string> = new Set([
  'anoka',
  'dakota',
  'hennepin',
  'olmsted',
  'ramsey',
  'st. louis',
  'saint louis',
]);

/** Statutory active seat counts for Minnesota's elected courts (296 district + 19 appeals + 7 supreme = 322). */
export const MN_COURT_SEAT_CAPS: Readonly<Record<string, number>> = {
  'Minnesota Supreme Court': 7,
  'Minnesota Court of Appeals': 19,
  '1st Judicial District': 36,
  '2nd Judicial District': 29,
  '3rd Judicial District': 24,
  '4th Judicial District': 63,
  '5th Judicial District': 18,
  '6th Judicial District': 16,
  '7th Judicial District': 30,
  '8th Judicial District': 11,
  '9th Judicial District': 24,
  '10th Judicial District': 45,
};

const ORDINAL_WORDS: Readonly<Record<string, string>> = {
  '1st': 'First',
  '2nd': 'Second',
  '3rd': 'Third',
  '4th': 'Fourth',
  '5th': 'Fifth',
  '6th': 'Sixth',
  '7th': 'Seventh',
  '8th': 'Eighth',
  '9th': 'Ninth',
  '10th': 'Tenth',
};

const ORDINALS: Readonly<Record<string, string>> = {
  '1': '1st',
  '2': '2nd',
  '3': '3rd',
  '4': '4th',
  '5': '5th',
  '6': '6th',
  '7': '7th',
  '8': '8th',
  '9': '9th',
  '10': '10th',
  first: '1st',
  second: '2nd',
  third: '3rd',
  fourth: '4th',
  fifth: '5th',
  sixth: '6th',
  seventh: '7th',
  eighth: '8th',
  ninth: '9th',
  tenth: '10th',
};

const VACANT_OR_INACTIVE_RE =
  /\b(?:vacant|vacancy|retired|senior\s+judge|former|resigned|deceased|acting|interim|pending|tbd|unknown|none|unfilled)\b/iu;

const NON_ELECTED_ROLE_RE =
  /\b(?:referee|magistrate|hearing\s+officer|administrative\s+law\s+judge|compensation\s+judge|tax\s+court|workers['’]?\s+compensation|administrator|director|manager|clerk|secretary|attorney|counsel|engineer|coordinator|treasurer|auditor|staff|executive|assistant|deputy|planner|specialist|technician|watershed|housing|redevelopment|port\s+authority|metropolitan\s+council|hospital|transit|airport|commission\s+on|board\s+of\s+(?:regents|trustees|bar|medical|nursing|pharmacy|teaching|water\s+and\s+soil))\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstString(rec: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === 'string') {
      const cleaned = words(val);
      if (cleaned !== '') return cleaned;
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return null;
}

function flipLastFirst(raw: string): string {
  const cleaned = words(raw);
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx < 0) return cleaned;
  const before = words(cleaned.slice(0, commaIdx));
  const after = words(cleaned.slice(commaIdx + 1));
  if (/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(after)) {
    return cleaned;
  }
  if (before === '' || after === '') return cleaned;
  return `${after} ${before}`;
}

function normalizeCountyName(rawAgency: string): string | null {
  const cleaned = words(rawAgency)
    .replace(/\s+Board\s+of\s+Commissioners$/iu, '')
    .replace(/\s+County\s+Board$/iu, '')
    .replace(/\s+County$/iu, '')
    .replace(/^County\s+of\s+/iu, '')
    .trim();
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(cleaned)) return null;
  return cleaned;
}

const SWCD_AREA_SUFFIX_RE = /\s+\(?(?:NW|NC|NE|SE|SW|SC|WC|EC|Metro)\)?\s*\/\s*Area\s+\d+\s*$/iu;

function normalizeSwcdName(rawAgency: string): string | null {
  const cleaned = words(rawAgency)
    .replace(SWCD_AREA_SUFFIX_RE, '')
    .replace(/\bSWCD\b/iu, 'Soil and Water Conservation District')
    .replace(/\bS\.?W\.?C\.?D\.?\b/iu, 'Soil and Water Conservation District')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!/Soil\s+and\s+Water\s+Conservation\s+District/iu.test(cleaned)) return null;
  return cleaned;
}

function normalizeCourt(
  rawAgency: string,
  rawTitle: string,
): {
  readonly groupKey: string;
  readonly unitName: string;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly maxSeats: number;
} | null {
  const combined = `${rawAgency} ${rawTitle}`;
  if (NON_ELECTED_ROLE_RE.test(combined)) return null;

  if (/\bSupreme\s+Court\b/iu.test(combined)) {
    const isChief = /\bChief\s+Justice\b/iu.test(rawTitle);
    return isChief
      ? {
          groupKey: 'court:supreme:chief',
          unitName: 'Minnesota',
          officeTitle: 'Chief Justice of the Minnesota Supreme Court',
          bodyName: 'Minnesota Supreme Court',
          maxSeats: 1,
        }
      : {
          groupKey: 'court:supreme:associate',
          unitName: 'Minnesota',
          officeTitle: 'Associate Justice of the Minnesota Supreme Court',
          bodyName: 'Minnesota Supreme Court',
          maxSeats: 6,
        };
  }
  if (/\bCourt\s+of\s+Appeals\b/iu.test(combined)) {
    return {
      groupKey: 'court:appeals',
      unitName: 'Minnesota',
      officeTitle: 'Judge of the Minnesota Court of Appeals',
      bodyName: 'Minnesota Court of Appeals',
      maxSeats: MN_COURT_SEAT_CAPS['Minnesota Court of Appeals'] ?? 19,
    };
  }

  const distMatch =
    /\b(10|[1-9]|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)(?:st|nd|rd|th)?\s+Judicial\s+District\b/iu.exec(
      combined,
    ) ??
    /\bJudicial\s+District\s+(10|[1-9])\b/iu.exec(combined) ??
    /\bDistrict\s+Court\s+(?:-\s*)?(10|[1-9])(?:st|nd|rd|th)?\b/iu.exec(combined);
  if (distMatch?.[1]) {
    const ord = ORDINALS[distMatch[1].toLowerCase()];
    if (ord !== undefined) {
      const capKey = `${ord} Judicial District`;
      const maxSeats = MN_COURT_SEAT_CAPS[capKey];
      const wordOrd = ORDINAL_WORDS[ord];
      if (maxSeats !== undefined && wordOrd !== undefined) {
        return {
          groupKey: `court:district:${ord}`,
          unitName: 'Minnesota',
          officeTitle: `Judge of the District Court, ${wordOrd} Judicial District`,
          bodyName: `${wordOrd} Judicial District Court`,
          maxSeats,
        };
      }
    }
  }
  return null;
}

type ClassifiedMnEntry = {
  readonly holder: NonNullable<ReturnType<typeof holderName>>;
  readonly groupKey: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind | null;
  readonly county: string | null;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string | null;
  readonly maxSeats: number;
  readonly fullName: string;
  readonly asOf: string | null;
};

function parseIsoDate(raw: string | null): string | null {
  if (raw === null) return null;
  const iso = /^(\d{4}-\d{2}-\d{2})/u.exec(raw);
  if (iso?.[1]) return iso[1];
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(raw);
  if (mdy?.[1] && mdy[2] && mdy[3]) {
    return `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }
  return null;
}

function classifyMnOfficial(
  agency: string,
  title: string,
  rawName: string,
  status: string | null,
  asOf: string | null,
): ClassifiedMnEntry | null {
  if (
    status !== null &&
    /\b(?:terminated|inactive|former|retired|resigned|expired)\b/iu.test(status)
  ) {
    return null;
  }
  if (VACANT_OR_INACTIVE_RE.test(rawName) || VACANT_OR_INACTIVE_RE.test(title)) {
    return null;
  }

  const normalizedName = flipLastFirst(rawName)
    .replace(/^(?:Hon\.?|Judge|Justice|Commissioner|Supervisor)\s+/iu, '')
    .trim();
  const parsedHolder = holderName(normalizedName);
  if (parsedHolder === null || hasUnsafeComma(normalizedName, parsedHolder)) return null;

  const seatMatch = /\b((?:District|Seat)\s+\d+[A-Z]?)\b/iu.exec(title);
  const seat = seatMatch?.[1] ? words(seatMatch[1]) : null;

  // 1. Soil and Water Conservation District Supervisors (88 districts, 5 seats each).
  if (
    (/\b(?:Soil\s+and\s+Water\s+Conservation\s+District|SWCD)\b/iu.test(agency) ||
      /\bSoil\s+(?:&|and)\s+Water\b/iu.test(agency)) &&
    /\b(?:Supervisor|Board\s+Member|Chair|Vice\s+Chair|Treasurer|Secretary)\b/iu.test(title) &&
    !/\b(?:Administrator|Manager|Director|Staff|Technician|Coordinator|Clerk)\b/iu.test(title)
  ) {
    const swcdName = normalizeSwcdName(agency);
    if (swcdName === null) return null;
    return {
      holder: parsedHolder,
      groupKey: `swcd:${swcdName.toLowerCase()}`,
      unitName: swcdName,
      unitKind: 'special_district',
      county: null,
      officeTitle: 'Soil and Water Conservation District Supervisor',
      bodyName: swcdName,
      seat,
      maxSeats: 5,
      fullName: parsedHolder.full,
      asOf,
    };
  }

  // 2. County Commissioners (87 counties, 5 seats or 7 in metro/St. Louis counties).
  // Every Minnesota county board elects by district: exclude districtless rows cleanly
  // rather than emitting unseatably districtless commissioners.
  if (
    seat !== null &&
    /\bCounty\b/iu.test(agency) &&
    !/\b(?:Soil|Water|Watershed|Housing|Regional|Rail|Hospital|Library|Park|Fair|Agricultural|Board\s+of\s+Adjustment)\b/iu.test(
      agency,
    ) &&
    /\bCounty\s+Commissioner\b|\bCommissioner\b/iu.test(title) &&
    !NON_ELECTED_ROLE_RE.test(title)
  ) {
    const countyName = normalizeCountyName(agency);
    if (countyName === null) return null;
    const maxSeats = MN_SEVEN_SEAT_COUNTIES.has(countyName.toLowerCase()) ? 7 : 5;
    return {
      holder: parsedHolder,
      groupKey: `county:${countyName.toLowerCase()}`,
      unitName: countyName,
      unitKind: 'county',
      county: countyName,
      officeTitle: 'County Commissioner',
      bodyName: 'Board of County Commissioners',
      seat,
      maxSeats,
      fullName: parsedHolder.full,
      asOf,
    };
  }

  // 3. Minnesota elected judges (Supreme Court, Court of Appeals, 1st–10th Judicial Districts).
  // Emits state-level judicial rows matching `data/templates/mn/courts.yaml` with no contact PII.
  if (
    /\b(?:Supreme\s+Court|Court\s+of\s+Appeals|Judicial\s+District|District\s+Court)\b/iu.test(
      `${agency} ${title}`,
    ) &&
    /\b(?:Judge|Justice|Chief\s+Judge|Chief\s+Justice|Associate\s+Justice)\b/iu.test(title)
  ) {
    const court = normalizeCourt(agency, title);
    if (court === null) return null;
    return {
      holder: parsedHolder,
      groupKey: court.groupKey,
      unitName: court.unitName,
      unitKind: null,
      county: null,
      officeTitle: court.officeTitle,
      bodyName: court.bodyName,
      seat,
      maxSeats: court.maxSeats,
      fullName: parsedHolder.full,
      asOf,
    };
  }

  return null;
}

function zipColsRows(cols: readonly string[], rawRows: readonly unknown[]): readonly unknown[] {
  const out: Record<string, unknown>[] = [];
  for (const row of rawRows) {
    if (!Array.isArray(row)) continue;
    const entry: Record<string, unknown> = {};
    for (let i = 0; i < cols.length; i += 1) {
      const col = cols[i];
      if (col !== undefined) entry[col] = row[i];
    }
    out.push(entry);
  }
  return out;
}

function extractRawRecords(payload: unknown): readonly unknown[] | null {
  if (Array.isArray(payload)) return payload as readonly unknown[];
  const rec = asRecord(payload);
  if (rec === null) return null;

  // Live CFB grid shape: `{ cols: string[], data: { [bodyId]: unknown[][] } }`
  // (or `{ cols: string[], data: unknown[][] }`).
  const rawCols = rec['cols'];
  if (
    Array.isArray(rawCols) &&
    rawCols.length > 0 &&
    rawCols.every((c): c is string => typeof c === 'string')
  ) {
    const dataVal = rec['data'];
    if (Array.isArray(dataVal)) {
      if (dataVal.length === 0 || Array.isArray(dataVal[0])) {
        return zipColsRows(rawCols, dataVal);
      }
      return dataVal as readonly unknown[];
    }
    const dataMap = asRecord(dataVal);
    if (dataMap !== null) {
      const flat: unknown[] = [];
      for (const bucket of Object.values(dataMap)) {
        if (Array.isArray(bucket)) {
          for (const entry of bucket as readonly unknown[]) flat.push(entry);
        }
      }
      return zipColsRows(rawCols, flat);
    }
  }

  for (const key of ['data', 'rows', 'items', 'results', 'records', 'aaData']) {
    const val = rec[key];
    if (Array.isArray(val)) return val as readonly unknown[];
  }
  return null;
}

export type ParseMnCfbOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
};

export type ParsedMnCfb = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
};

/**
 * Parses the Minnesota Campaign Finance Board `agencies-with-their-officials` JSON grid,
 * retaining only elected SWCD supervisors, County Commissioners, and Minnesota judges
 * while holding any board or judicial district exceeding its statutory seat cap.
 */
export function parseMnCfbOfficialsJson(
  payload: unknown,
  opts: ParseMnCfbOptions,
): ParsedMnCfb | null {
  const rawList = extractRawRecords(payload);
  if (rawList === null) return null;

  const grouped = new Map<
    string,
    {
      readonly unitName: string;
      readonly unitKind: DirectoryUnitKind | null;
      readonly county: string | null;
      readonly officeTitle: string;
      readonly bodyName: string;
      readonly maxSeats: number;
      readonly members: Map<string, ClassifiedMnEntry>;
    }
  >();

  for (const item of rawList) {
    const rec = asRecord(item);
    if (rec === null) continue;

    const agency = firstString(rec, [
      'agency_name',
      'agencyName',
      'AgencyName',
      'Agency',
      'agency',
      'entity_name',
      'EntityName',
      'Entity',
      'entity',
      'body_name',
      'BodyName',
      'organization',
    ]);
    const title = firstString(rec, [
      'office_title',
      'officeTitle',
      'OfficeTitle',
      'title',
      'Title',
      'position',
      'Position',
      'position_name',
      'PositionName',
      'office',
      'Office',
    ]);
    let name = firstString(rec, [
      'official_name',
      'officialName',
      'OfficialName',
      'public_official_name',
      'PublicOfficialName',
      'public_official',
      'PublicOfficial',
      'full_name',
      'fullName',
      'FullName',
      'name',
      'Name',
      'filer_name',
      'FilerName',
    ]);
    if (name === null) {
      const first = firstString(rec, ['first_name', 'firstName', 'FirstName']);
      const last = firstString(rec, ['last_name', 'lastName', 'LastName']);
      if (first !== null && last !== null) name = `${first} ${last}`;
    }

    if (agency === null || title === null || name === null) continue;

    const status = firstString(rec, ['status', 'Status', 'active_status', 'ActiveStatus']);
    const asOf = parseIsoDate(
      firstString(rec, [
        'as_of',
        'asOf',
        'updated_date',
        'UpdatedDate',
        'filing_date',
        'FilingDate',
      ]),
    );

    const classified = classifyMnOfficial(agency, title, name, status, asOf);
    if (classified === null) continue;

    let bucket = grouped.get(classified.groupKey);
    if (bucket === undefined) {
      bucket = {
        unitName: classified.unitName,
        unitKind: classified.unitKind,
        county: classified.county,
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        maxSeats: classified.maxSeats,
        members: new Map(),
      };
      grouped.set(classified.groupKey, bucket);
    }

    const personKey =
      nameKey(classified.holder.first, classified.holder.last) ?? classified.fullName.toLowerCase();
    if (!bucket.members.has(personKey)) {
      bucket.members.set(personKey, classified);
    }
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  const sortedGroups = [...grouped.entries()].sort(([a], [b]) => byteOrder(a, b));
  for (const [, group] of sortedGroups) {
    if (group.members.size > group.maxSeats) {
      unread.push(
        `MN CFB ${group.unitName} ${group.officeTitle}: held over-capacity roster (${String(group.members.size)} > ${String(group.maxSeats)})`,
      );
      continue;
    }

    const sortedMembers = [...group.members.values()].sort((a, b) =>
      byteOrder(a.fullName, b.fullName),
    );
    for (const member of sortedMembers) {
      const parsedHolder = holderName(member.fullName);
      if (parsedHolder === null) continue;
      rows.push(
        directoryRow({
          directory: MN_CFB_OFFICIALS.key,
          unit: {
            state: 'MN',
            name: group.unitName,
            kind: group.unitKind,
            county: group.county,
          },
          officeTitle: group.officeTitle,
          bodyName: group.bodyName,
          seat: member.seat,
          holder: parsedHolder,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote: `${group.unitName} | ${group.officeTitle} | ${parsedHolder.full}`,
          readOn: opts.readOn,
          asOf: member.asOf,
        }),
      );
    }
  }

  return { rows, unread };
}

function seatCapForJudgeOffice(officeTitle: string): number | null {
  if (officeTitle === 'Chief Justice of the Minnesota Supreme Court') return 1;
  if (officeTitle === 'Associate Justice of the Minnesota Supreme Court') return 6;
  if (officeTitle === 'Judge of the Minnesota Court of Appeals') {
    return MN_COURT_SEAT_CAPS['Minnesota Court of Appeals'] ?? 19;
  }
  const distMatch =
    /^Judge of the District Court, (First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth) Judicial District$/u.exec(
      officeTitle,
    );
  if (distMatch?.[1]) {
    const ord = ORDINALS[distMatch[1].toLowerCase()];
    if (ord !== undefined) {
      return MN_COURT_SEAT_CAPS[`${ord} Judicial District`] ?? null;
    }
  }
  return null;
}

/**
 * Streams the Minnesota Campaign Finance Board `agencies-with-their-officials` JSON endpoint
 * strictly in memory and enriches sitting Minnesota judges with seat numbers and statutory
 * six-year term dates from the 2022, 2024, and 2026 Minnesota Secretary of State judicial ballot
 * files (`judicialdst.txt` and `judicial.txt`).
 */
export async function readMnCfbOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MN_CFB_OFFICIALS.key;
  const chunks: Uint8Array[] = [];

  const res = await ctx.fetcher.stream(
    {
      url: MN_CFB_GRID_URL,
      class: 'adapter',
      state: 'MN',
      maxBytes: MAX_JSON_BYTES,
      transientStream: true,
      headers: { accept: 'application/json' },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );

  if (res.kind !== 'streamed') {
    return readFailure(directory, failureOf(MN_CFB_GRID_URL, res));
  }
  if (res.aborted || res.status !== 200) {
    return { kind: 'fetch_error', directory, url: MN_CFB_GRID_URL };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return { kind: 'format', directory, url: res.finalUrl };
  }

  const parsed = parseMnCfbOfficialsJson(payload, {
    sourceUrl: MN_CFB_VIEWER_URL,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory, url: res.finalUrl };
  }

  const nonJudgeRows = parsed.rows.filter((row) => row.unit.kind !== null);
  const judgeRows = parsed.rows.filter((row) => row.unit.kind === null);
  const unread: string[] = [...parsed.unread];
  let finalJudgeRows: readonly DirectoryRow[] = judgeRows;
  let documents = 1;

  if (judgeRows.length > 0) {
    const ballotResult = await readMnJudicialBallotFiles(ctx);
    documents += ballotResult.pagesRead;
    if (ballotResult.files.length > 0) {
      const joined = joinMnJudgesWithBallots({
        cfbRows: judgeRows,
        ballotFiles: ballotResult.files,
        today: ctx.today,
      });
      const enriched = mnJoinedJudgesToDirectoryRows(joined, directory, ctx.today);
      // Enforce per-court seat caps cleanly: hold any single over-capacity court without dropping others.
      const byOffice = new Map<string, DirectoryRow[]>();
      for (const row of enriched) {
        if (row.officeTitle === null) continue;
        const list = byOffice.get(row.officeTitle) ?? [];
        list.push(row);
        byOffice.set(row.officeTitle, list);
      }
      const cappedJudges: DirectoryRow[] = [];
      for (const [officeTitle, officeRows] of [...byOffice.entries()].sort(([a], [b]) =>
        byteOrder(a, b),
      )) {
        const cap = seatCapForJudgeOffice(officeTitle);
        if (cap !== null && officeRows.length > cap) {
          unread.push(
            `MN CFB Minnesota ${officeTitle}: held over-capacity joined court (${String(officeRows.length)} > ${String(cap)})`,
          );
          continue;
        }
        cappedJudges.push(...officeRows);
      }
      finalJudgeRows = cappedJudges;
    }
  }

  const cleaned = cleanRows([...nonJudgeRows, ...finalJudgeRows]);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory, url: res.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: unread,
  };
}
