// Utah School Community Councils reader (Utah State Board of Education / School LAND Trust API).
//
// Reads Utah public school districts (`agencyType === 1`, excluding charter schools whose boards
// are not parent-elected community councils and excluding test entries), checks fall requirement
// filing status per district, and reads each filed district school's public report.
//
// Strict data rules:
// - PII DROP AT PARSE TIME: `phone`, `email`, and `submittedBy` are never retained, stored, or
//   copied into quotes or output rows.
// - VERIFIED COUNCIL SIZE: elected council size equals `plannedSize.parents + plannedSize.schoolEmployees`
//   (not `totalCouncilSize - 1`, which overcounts non-voting members).
// - COUNCIL WEBSITE: extracts normalized `sltInfoUrl` as `bodyPage`.
// - ELECTED VS APPOINTED: excludes `Principal` (ex-officio, non-expiring term), `Non-Voting Member`,
//   and appointed Parent/School Employee seats (`termStatus` starting with `Appointed`), keeping
//   only elected Parent and School Employee members (`selection: 'elected'`).
import { z } from 'zod';
import { NonCensusUnitEntrySchema, type NonCensusUnitEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';

export const UT_SCC_BASE_URL = 'https://schoollandtrust.schools.utah.gov/api';
export const UT_SCC_PUBLIC_PAGE_URL =
  'https://schoollandtrust.schools.utah.gov/publicfallrequirements';

/** Agency type code for Utah public school districts (7 = charter schools, 5 = state schools). */
export const UT_PUBLIC_DISTRICT_AGENCY_TYPE = 1;

/** Minimum public school districts expected from `/api/districtsonly`. */
export const UT_SCC_MIN_EXPECTED_DISTRICTS = 35;

const JSON_MAX_BYTES = 5_000_000;

export const UT_SCHOOL_COMMUNITY_COUNCILS: DirectorySource = {
  key: 'ut-usbe-school-councils',
  state: 'UT',
  name: 'Utah School LAND Trust School Community Councils',
  publisher: 'Utah State Board of Education',
  url: UT_SCC_PUBLIC_PAGE_URL,
  hosts: ['schoollandtrust.schools.utah.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'selection',
    'bodySize',
    'bodyPage',
    'asOf',
  ],
  notes:
    'Reads Utah public district School Community Councils from the USBE School LAND Trust JSON API. Excludes charter schools, principals, non-voting members, and appointed members; computes elected seat count as plannedSize.parents + plannedSize.schoolEmployees; extracts sltInfoUrl; and drops all phone, email, and submitter fields at parse time.',
};

const TEST_ENTRY_RE = /\b(?:test|demo|sample|dummy)\b/iu;

/** Only non-PII district fields are parsed; `phone` and email reminder metadata are dropped. */
const UtDistrictSchema = z.object({
  id: z.int().min(1),
  name: z.string().min(1),
  agencyType: z.int(),
  ending_school_year: z.int().nullable().optional(),
  ncesAgencyID: z.string().nullable().optional(),
});

const UtDistrictsResponseSchema = z.array(UtDistrictSchema);

/** Only non-PII school fields are parsed; `phone` is dropped immediately. */
const UtByDistrictEntrySchema = z.object({
  fallRequirementsStatus: z.string().nullable().optional(),
  school: z.object({
    id: z.int().min(1),
    name: z.string().min(1),
    district: z.int().min(1).optional(),
    dateClosed: z.string().nullable().optional(),
    ncesAgencyID: z.string().nullable().optional(),
    ncesSchoolID: z.string().nullable().optional(),
  }),
});

const UtByDistrictResponseSchema = z.array(UtByDistrictEntrySchema);

const UtPlannedSizeSchema = z.object({
  parents: z.int().min(0).nullable().optional(),
  schoolEmployees: z.int().min(0).nullable().optional(),
  otherVotingMembers: z.int().min(0).nullable().optional(),
  nonVoting: z.int().min(0).nullable().optional(),
  totalCouncilSize: z.int().min(0).nullable().optional(),
});

/** Only non-PII council member fields are parsed; `phone` and `email` are dropped at parse time. */
const UtCouncilMemberSchema = z.object({
  category: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  memberType: z.string().nullable().optional(),
  isChair: z.boolean().nullable().optional(),
  isViceChair: z.boolean().nullable().optional(),
  termStatus: z.string().nullable().optional(),
});

/** Only non-PII report fields are parsed; `submittedBy` is dropped immediately. */
const UtPublicReportSchema = z.object({
  status: z.string().nullable().optional(),
  submittedDate: z.string().nullable().optional(),
  schoolType: z.string().nullable().optional(),
  plannedSize: UtPlannedSizeSchema.nullable().optional(),
  councilMembers: z.array(UtCouncilMemberSchema).nullable().optional(),
  sltInfoUrl: z.string().nullable().optional(),
});

export type UtPublicDistrict = {
  readonly id: number;
  readonly name: string;
  readonly ncesAgencyId: string | null;
};

export type UtSubmittedSchool = {
  readonly id: number;
  readonly name: string;
  readonly districtId: number;
  readonly districtName: string;
  readonly ncesAgencyId: string | null;
  readonly ncesSchoolId: string | null;
};

export type UtSchoolReportParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly electedBodySize: number | null;
  readonly bodyPage: string | null;
  readonly asOf: string | null;
  readonly electedCount: number;
  readonly appointedCount: number;
  readonly principalCount: number;
  readonly nonVotingCount: number;
  readonly unknownStatusCount: number;
  readonly skippedCharter: boolean;
  readonly unread: readonly string[];
};

/**
 * Computes the ending year of the active Utah school year for `today` (`YYYY-MM-DD`).
 * School years run July–June (e.g. `2026-12-27` -> `2027`, `2027-02-15` -> `2027`, `2027-08-01` -> `2028`).
 */
export function utSchoolYearEnd(today: string): number {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return month >= 7 ? year + 1 : year;
}

/** Stable namespaced unit key for `data/added-units.yaml` (`ut-school:<schoolId>`). */
export function utSccUnitKey(schoolId: number): string {
  return `ut-school:${String(schoolId)}`;
}

/** Canonical display name for a Utah School Community Council. */
export function utCouncilFullName(schoolName: string): string {
  const base = words(schoolName);
  if (/school\s+community\s+council$/iu.test(base)) return base;
  return `${base} School Community Council`;
}

/** Converts a Utah district school into a validated `data/added-units.yaml` entry. */
export function utSccNonCensusUnitEntry(
  school: {
    readonly id: number;
    readonly name: string;
    readonly districtName?: string;
    readonly schoolYearEnd?: number;
  },
  opts: { readonly verifiedOn?: string; readonly parent?: string } = {},
): NonCensusUnitEntry {
  const year = school.schoolYearEnd ?? 2027;
  const fullName = utCouncilFullName(school.name);
  const displayName = fullName.length <= 200 ? fullName : fullName.slice(0, 200).trim();
  return NonCensusUnitEntrySchema.parse({
    key: utSccUnitKey(school.id),
    name: displayName,
    kind: 'special_district',
    state: 'UT',
    parent: opts.parent ?? 'state:UT',
    source_url: `${UT_SCC_BASE_URL}/fallrequirementspublicreport/public-report/${String(school.id)}/${String(year)}`,
    class: 'school-community-council-advisory',
    ...(opts.verifiedOn !== undefined ? { verified_on: opts.verifiedOn } : {}),
    notes:
      school.districtName !== undefined
        ? `Advisory School Community Council in ${words(school.districtName)} (Utah Code 53G-7-1202).`
        : 'Advisory School Community Council (Utah Code 53G-7-1202).',
  });
}

/** Parses `/api/districtsonly`, keeping only public school districts (`agencyType === 1`) and dropping test entries. */
export function parseUtPublicDistricts(payload: unknown): readonly UtPublicDistrict[] | null {
  const parsed = UtDistrictsResponseSchema.safeParse(payload);
  if (!parsed.success) return null;

  const out: UtPublicDistrict[] = [];
  const seen = new Set<number>();
  for (const row of parsed.data) {
    if (row.agencyType !== UT_PUBLIC_DISTRICT_AGENCY_TYPE) continue;
    const name = words(row.name);
    if (name === '' || TEST_ENTRY_RE.test(name)) continue;
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const nces = words(row.ncesAgencyID ?? '');
    out.push({
      id: row.id,
      name,
      ncesAgencyId: nces === '' ? null : nces,
    });
  }
  return out;
}

function isSchoolOpen(dateClosed: string | null | undefined, today: string): boolean {
  if (dateClosed === null || dateClosed === undefined) return true;
  const iso = dateClosed.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(iso)) return true;
  if (iso.startsWith('9999-')) return true;
  return iso >= today;
}

/**
 * Parses `/api/schools/bydistrict?districtId=...`, returning open district schools whose
 * `fallRequirementsStatus` is `SUBMITTED` (excluding closed schools and test entries).
 */
export function parseUtSubmittedSchools(
  payload: unknown,
  district: { readonly id: number; readonly name: string },
  today: string,
): readonly UtSubmittedSchool[] | null {
  const parsed = UtByDistrictResponseSchema.safeParse(payload);
  if (!parsed.success) return null;

  const out: UtSubmittedSchool[] = [];
  const seen = new Set<number>();
  for (const entry of parsed.data) {
    if (entry.fallRequirementsStatus?.toUpperCase() !== 'SUBMITTED') continue;
    if (!isSchoolOpen(entry.school.dateClosed, today)) continue;
    const name = words(entry.school.name);
    if (name === '' || TEST_ENTRY_RE.test(name)) continue;
    if (seen.has(entry.school.id)) continue;
    seen.add(entry.school.id);
    const ncesAgency = words(entry.school.ncesAgencyID ?? '');
    const ncesSchool = words(entry.school.ncesSchoolID ?? '');
    out.push({
      id: entry.school.id,
      name,
      districtId: district.id,
      districtName: district.name,
      ncesAgencyId: ncesAgency === '' ? null : ncesAgency,
      ncesSchoolId: ncesSchool === '' ? null : ncesSchool,
    });
  }
  return out;
}

/** Computes the verified elected seat count (`parents + schoolEmployees`) from `plannedSize`. */
export function utElectedCouncilSize(
  plannedSize: z.infer<typeof UtPlannedSizeSchema> | null | undefined,
): number | null {
  if (plannedSize === null || plannedSize === undefined) return null;
  const parents = plannedSize.parents ?? 0;
  const employees = plannedSize.schoolEmployees ?? 0;
  const sum = parents + employees;
  return sum > 0 ? sum : null;
}

function formatUtRole(
  memberType: 'Parent' | 'School Employee',
  isChair: boolean,
  isViceChair: boolean,
): string {
  if (isChair) return `${memberType} (Chair)`;
  if (isViceChair) return `${memberType} (Vice Chair)`;
  return memberType;
}

function classifyTermSelection(
  termStatus: string | null | undefined,
): 'elected' | 'appointed' | 'unknown' {
  const s = words(termStatus ?? '');
  if (/^elected\b/iu.test(s)) return 'elected';
  if (/^appointed\b/iu.test(s)) return 'appointed';
  return 'unknown';
}

/**
 * Parses one Utah School LAND Trust public fall-requirements report JSON payload.
 * Drops `phone`, `email`, and `submittedBy` at parse time, computes verified elected size as
 * `plannedSize.parents + plannedSize.schoolEmployees`, extracts `sltInfoUrl`, excludes charter
 * schools, principals, non-voting members, and appointed members, and emits advisory `DirectoryRow`s
 * for elected Parent and School Employee members (plus a council-level metadata row if all seats
 * were appointed so verified size and URL are still preserved).
 */
export function parseUtSchoolCouncilReport(
  payload: unknown,
  meta: {
    readonly schoolId: number;
    readonly schoolName: string;
    readonly districtName: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): UtSchoolReportParseResult | null {
  const parsed = UtPublicReportSchema.safeParse(payload);
  if (!parsed.success) return null;

  const report = parsed.data;
  // Charter schools list governing board members rather than parent-elected community councils.
  if (
    report.schoolType !== undefined &&
    report.schoolType !== null &&
    report.schoolType.toUpperCase() !== 'DISTRICT'
  ) {
    return {
      rows: [],
      electedBodySize: null,
      bodyPage: null,
      asOf: null,
      electedCount: 0,
      appointedCount: 0,
      principalCount: 0,
      nonVotingCount: 0,
      unknownStatusCount: 0,
      skippedCharter: true,
      unread: [],
    };
  }

  const electedBodySize = utElectedCouncilSize(report.plannedSize);
  const bodyPage = officialUrl(report.sltInfoUrl);
  const submittedIso = report.submittedDate?.slice(0, 10) ?? null;
  const asOf =
    submittedIso !== null && /^\d{4}-\d{2}-\d{2}$/u.test(submittedIso) ? submittedIso : null;

  const fullCouncil = utCouncilFullName(meta.schoolName);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenNames = new Set<string>();

  let electedCount = 0;
  let appointedCount = 0;
  let principalCount = 0;
  let nonVotingCount = 0;
  let unknownStatusCount = 0;

  for (const member of report.councilMembers ?? []) {
    const rawType = words(member.memberType ?? member.category ?? '');
    const lowerType = rawType.toLowerCase();

    if (lowerType === 'principal') {
      principalCount += 1;
      continue;
    }
    if (lowerType.includes('non-voting') || lowerType.includes('nonvoting')) {
      nonVotingCount += 1;
      continue;
    }

    let memberType: 'Parent' | 'School Employee' | null = null;
    if (lowerType === 'parent') memberType = 'Parent';
    else if (lowerType === 'school employee' || lowerType === 'employee') {
      memberType = 'School Employee';
    } else {
      continue;
    }

    const selectionKind = classifyTermSelection(member.termStatus);
    if (selectionKind === 'appointed') {
      appointedCount += 1;
      continue;
    }
    if (selectionKind !== 'elected') {
      unknownStatusCount += 1;
      continue;
    }

    const rawName = words(member.name ?? '');
    const holder = holderName(rawName);
    if (holder === null) {
      if (rawName !== '') unread.push(`${fullCouncil} | ${memberType} | ${rawName}`);
      continue;
    }

    const dedupeKey = `${memberType}|${holder.full.toLowerCase()}`;
    if (seenNames.has(dedupeKey)) continue;
    seenNames.add(dedupeKey);

    electedCount += 1;
    const role = formatUtRole(memberType, member.isChair === true, member.isViceChair === true);
    const termLabel = words(member.termStatus ?? 'Elected');

    rows.push(
      directoryRow({
        directory: UT_SCHOOL_COMMUNITY_COUNCILS.key,
        unit: {
          state: 'UT',
          name: fullCouncil,
          kind: 'special_district',
          county: null,
          key: utSccUnitKey(meta.schoolId),
        },
        officeTitle: 'School Community Council Member (Advisory)',
        bodyName: `${fullCouncil} (Advisory)`,
        holder,
        role,
        selection: 'elected',
        bodySize: electedBodySize,
        bodyPage,
        sourceUrl: meta.sourceUrl,
        quote: words(
          `${meta.districtName} | ${fullCouncil} | ${role} | ${holder.full} | ${termLabel}`,
        ),
        readOn: meta.readOn,
        asOf,
      }),
    );
  }

  // If a filed district school has verified council size or website URL but 0 elected members
  // (all seats filled by appointment), preserve the council-level facts with holder: null.
  if (rows.length === 0 && (electedBodySize !== null || bodyPage !== null)) {
    rows.push(
      directoryRow({
        directory: UT_SCHOOL_COMMUNITY_COUNCILS.key,
        unit: {
          state: 'UT',
          name: fullCouncil,
          kind: 'special_district',
          county: null,
          key: utSccUnitKey(meta.schoolId),
        },
        officeTitle: 'School Community Council Member (Advisory)',
        bodyName: `${fullCouncil} (Advisory)`,
        holder: null,
        bodySize: electedBodySize,
        bodyPage,
        sourceUrl: meta.sourceUrl,
        quote: words(
          `${meta.districtName} | ${fullCouncil} | elected seats: ${String(electedBodySize ?? 0)}`,
        ),
        readOn: meta.readOn,
        asOf,
      }),
    );
  }

  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    electedBodySize,
    bodyPage,
    asOf,
    electedCount,
    appointedCount,
    principalCount,
    nonVotingCount,
    unknownStatusCount,
    skippedCharter: false,
    unread,
  };
}

function preserveOrFail(
  fallback: DirectoryRead,
  lastGood: readonly DirectoryRow[] | null | undefined,
): DirectoryRead {
  if (lastGood !== null && lastGood !== undefined && lastGood.length > 0) {
    return {
      kind: 'ok',
      directory: UT_SCHOOL_COMMUNITY_COUNCILS.key,
      rows: lastGood,
      counts: countsOf(lastGood, 0, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }
  return fallback;
}

async function streamUtJsonBytes(
  ctx: RunContext,
  url: string,
): Promise<{ readonly kind: 'ok'; readonly bytes: Uint8Array } | FetchFailure> {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'api',
      maxBytes: JSON_MAX_BYTES,
      state: 'UT',
      transientStream: true,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        chunks.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return failureOf(url, result);
  }
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', url };
  }
  return { kind: 'ok', bytes: Buffer.concat(chunks) };
}

/**
 * Reads Utah public school district School Community Councils via the USBE School LAND Trust
 * JSON API: streams `/api/districtsonly`, then `/api/schools/bydistrict` for each public district,
 * then `/api/fallrequirementspublicreport/public-report/{schoolId}/{schoolYearEnd}` strictly in
 * memory (`transientStream: true`) so parent emails and phones are never stored. Preserves
 * `deps.lastGood` on failure or unexpected district drops.
 */
export async function readUtSchoolCommunityCouncils(
  ctx: RunContext,
  deps: {
    readonly lastGood?: readonly DirectoryRow[] | null;
    readonly minDistricts?: number;
    readonly schoolYearEnd?: number;
  } = {},
): Promise<DirectoryRead> {
  const directory = UT_SCHOOL_COMMUNITY_COUNCILS.key;
  const minDistricts = deps.minDistricts ?? UT_SCC_MIN_EXPECTED_DISTRICTS;
  const yearEnd = deps.schoolYearEnd ?? utSchoolYearEnd(ctx.today);

  const districtsUrl = `${UT_SCC_BASE_URL}/districtsonly`;
  const distBody = await streamUtJsonBytes(ctx, districtsUrl);
  if (distBody.kind !== 'ok') {
    return preserveOrFail(readFailure(directory, distBody), deps.lastGood);
  }

  let distJson: unknown;
  try {
    distJson = JSON.parse(Buffer.from(distBody.bytes).toString('utf8'));
  } catch {
    return preserveOrFail({ kind: 'format', directory, url: districtsUrl }, deps.lastGood);
  }

  const districts = parseUtPublicDistricts(distJson);
  if (districts === null || districts.length < minDistricts) {
    return preserveOrFail({ kind: 'format', directory, url: districtsUrl }, deps.lastGood);
  }

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unread: string[] = [];
  let documents = 1;
  let droppedContact = 0;

  for (const district of districts) {
    const byDistrictUrl = `${UT_SCC_BASE_URL}/schools/bydistrict?districtId=${String(district.id)}`;
    const byDistBody = await streamUtJsonBytes(ctx, byDistrictUrl);
    if (byDistBody.kind === 'deferred') {
      return preserveOrFail(readFailure(directory, byDistBody), deps.lastGood);
    }
    if (byDistBody.kind === 'refused') {
      refused.push(byDistrictUrl);
      continue;
    }
    if (byDistBody.kind === 'fetch_error') {
      failed.push(byDistrictUrl);
      continue;
    }
    documents += 1;

    let schoolsJson: unknown;
    try {
      schoolsJson = JSON.parse(Buffer.from(byDistBody.bytes).toString('utf8'));
    } catch {
      failed.push(byDistrictUrl);
      continue;
    }

    const schools = parseUtSubmittedSchools(schoolsJson, district, ctx.today);
    if (schools === null) {
      failed.push(byDistrictUrl);
      continue;
    }

    for (const school of schools) {
      const reportUrl = `${UT_SCC_BASE_URL}/fallrequirementspublicreport/public-report/${String(school.id)}/${String(yearEnd)}`;
      const reportBody = await streamUtJsonBytes(ctx, reportUrl);
      if (reportBody.kind === 'deferred') {
        return preserveOrFail(readFailure(directory, reportBody), deps.lastGood);
      }
      if (reportBody.kind === 'refused') {
        refused.push(reportUrl);
        continue;
      }
      if (reportBody.kind === 'fetch_error') {
        // Schools that have not yet filed return 404; record as failed and continue.
        failed.push(reportUrl);
        continue;
      }
      documents += 1;

      let reportJson: unknown;
      try {
        reportJson = JSON.parse(Buffer.from(reportBody.bytes).toString('utf8'));
      } catch {
        failed.push(reportUrl);
        continue;
      }

      const parsed = parseUtSchoolCouncilReport(reportJson, {
        schoolId: school.id,
        schoolName: school.name,
        districtName: district.name,
        sourceUrl: reportUrl,
        readOn: ctx.today,
      });
      if (parsed === null) {
        failed.push(reportUrl);
        continue;
      }
      allRows.push(...parsed.rows);
      unread.push(...parsed.unread);
    }
  }

  const cleaned = cleanRows(allRows);
  droppedContact += cleaned.droppedContact;

  if (cleaned.rows.length === 0) {
    return preserveOrFail(
      { kind: 'format', directory, url: UT_SCC_PUBLIC_PAGE_URL },
      deps.lastGood,
    );
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
