// New York State Board of Elections (NYSBOE) candidate/committee registrations adapter
// (`ny-boe-finance`): reads NYSBOE active candidate registrations from Open NY (`data.ny.gov`,
// Socrata datasets `epr8-9fny` / `7x2g-h32p`) strictly in memory (`transientStream: true`) using
// an allow-listed `$select` projection so no address, phone, email, or treasurer contact column
// is ever requested or stored. Emits `committee_registered`.
import { createHash } from 'node:crypto';
import { novemberElectionDay } from '@citizenrun/rules';
import { IsoDateSchema, looksPersonal, normaliseOfficeText } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
import {
  NY_BOE_CF_FILERS,
  NY_CANDIDATE_COMPLIANCE,
  NY_OFFICES,
  NY_STATEWIDE_OFFICE_TEXTS,
  buildSoqlUrl,
} from '../../../sources/states/ny-boe.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type {
  AdapterContext,
  FilingAdapter,
  ParseContext,
  ParseResult,
  ParsedFiling,
  RawSnapshot,
} from '../../types.ts';

export const NY_BOE_FINANCE_SOURCE_ID = 'ny-boe-finance';
export const NY_BOE_FINANCE_STATE = 'NY';

export const NY_BOE_ACTIVE_FILERS_URL = NY_BOE_CF_FILERS;
export const NY_BOE_PUBLIC_PORTAL = 'https://publicreporting.elections.ny.gov/';

/** Allow-listed Socrata columns requested from Open NY (`7x2g-h32p`); zero contact columns. */
export const NY_BOE_FILER_SELECT: readonly string[] = [
  'filer_id',
  'filer_name',
  'compliance_type_desc',
  'filer_type_desc',
  'committee_type_desc',
  'filer_status',
  'office_desc',
  'district',
  'county_desc',
  'municipality_desc_subdivision',
];

/** Private contact columns on raw filer tables that are never requested or persisted. */
export const NY_BOE_FORBIDDEN_COLUMNS: readonly string[] = [
  'street_address',
  'address',
  'city',
  'state',
  'zip',
  'phone',
  'email',
  'treasurer_name',
  'treasurer_address',
  'treasurer_phone',
  'treasurer_email',
];

const MAX_BYTES = 48_000_000;
const FILER_ID_RE = /^[0-9]{1,10}$/u;
const ISO_HEAD_RE = /^(\d{4}-\d{2}-\d{2})/u;
const YEAR_RE = /\b(20\d{2})\b/u;

/** One contact-free NY BOE candidate registration record stored in the sanitized snapshot. */
export type NyBoeCandidateRecord = {
  readonly filerId: string;
  readonly candidateName: string;
  readonly officeDesc: string;
  readonly district: string | null;
  readonly countyDesc: string | null;
  readonly municipalityDesc: string | null;
  /** Explicit election year when stated by the source; null when the active filer file omits it. */
  readonly electionYear: number | null;
  readonly registeredOn: string | null;
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly records: readonly NyBoeCandidateRecord[];
};

const STATEWIDE_UPPER: ReadonlyMap<string, string> = new Map(
  Object.entries(NY_STATEWIDE_OFFICE_TEXTS).map(([k, v]) => [k.toUpperCase(), v]),
);

function clean(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseIsoHead(raw: string): string | null {
  const match = ISO_HEAD_RE.exec(raw.trim());
  if (match === null) return null;
  const iso = match[1] ?? '';
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

/** Resolves a NY BOE candidate registration to a single `ParseContext` office slug, or null. */
export function resolveNyBoeOffice(
  record: Pick<NyBoeCandidateRecord, 'officeDesc' | 'district' | 'countyDesc' | 'municipalityDesc'>,
  parse: ParseContext,
): string | null {
  const upper = record.officeDesc.trim().toUpperCase();
  const active = parse.offices.filter((o) => !o.placeholder);

  const statewideType = STATEWIDE_UPPER.get(upper);
  if (statewideType !== undefined) {
    const matches = active.filter((o) => {
      if (o.officeTypeId !== statewideType) return false;
      if (statewideType === 'statewide-executive-other') {
        return normaliseOfficeText(o.title).includes('lieutenant');
      }
      return true;
    });
    return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
  }

  const chamber = Object.hasOwn(NY_OFFICES, upper) ? NY_OFFICES[upper] : undefined;
  if (chamber !== undefined) {
    const distNum = (record.district ?? '').replace(/\D+/gu, '');
    if (distNum === '') return null;
    const officeTypeId = chamber === 'senate' ? 'state-senate' : 'state-house';
    const districtKey = `tiger:${chamber === 'senate' ? 'sldu' : 'sldl'}:36${distNum.padStart(3, '0')}`;
    const matches = active.filter(
      (o) => o.officeTypeId === officeTypeId && o.districtKey === districtKey,
    );
    return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
  }

  const jurLabel = record.municipalityDesc ?? record.countyDesc;
  if (jurLabel !== null) {
    const normJur = normaliseOfficeText(jurLabel);
    const jurKeys = new Set(
      parse.jurisdictions
        .filter((j) => {
          const n = normaliseOfficeText(j.name);
          return n === normJur || n === `${normJur} county`;
        })
        .map((j) => j.key),
    );
    if (jurKeys.size > 0) {
      const normOffice = normaliseOfficeText(record.officeDesc);
      const localType = /\bmayor\b/iu.test(normOffice)
        ? 'mayor'
        : /\bcounty\s+executive\b/iu.test(normOffice)
          ? 'county-executive'
          : /\bdistrict\s+attorney\b/iu.test(normOffice)
            ? 'district-attorney'
            : /\bsheriff\b/iu.test(normOffice)
              ? 'sheriff'
              : /\bcounty\s+clerk\b/iu.test(normOffice)
                ? 'county-clerk'
                : /\bcouncil\b/iu.test(normOffice)
                  ? 'city-council'
                  : /\bcounty\s+legislat|board\s+of\s+supervisors\b/iu.test(normOffice)
                    ? 'county-commission'
                    : null;
      if (localType !== null) {
        const matches = active.filter(
          (o) => o.officeTypeId === localType && jurKeys.has(o.jurisdictionKey),
        );
        if (matches.length === 1) return matches[0]?.slug ?? null;
      }
    }
  }

  return null;
}

/**
 * Sanitizes raw NYSBOE Socrata JSON rows strictly in memory, keeping only active candidate
 * registrations with a stated office and stripping every contact/address/treasurer column.
 */
export function sanitizeNyBoeRows(
  rows: readonly unknown[],
  minYear: number,
): NyBoeCandidateRecord[] {
  const byId = new Map<string, NyBoeCandidateRecord>();

  for (const raw of rows) {
    const obj = asRecord(raw);
    if (obj === null) continue;
    const status = clean(obj['filer_status']).toUpperCase();
    if (status !== '' && status !== 'ACTIVE') continue;

    const compliance = clean(obj['compliance_type_desc']).toUpperCase();
    if (compliance !== '' && compliance !== NY_CANDIDATE_COMPLIANCE) continue;

    const filerId = clean(obj['filer_id']);
    const candidateName = clean(obj['filer_name']);
    const officeDesc = clean(obj['office_desc']);
    if (!FILER_ID_RE.test(filerId) || candidateName === '' || officeDesc === '') continue;
    if (looksPersonal(candidateName)) continue;

    const district = clean(obj['district']) || null;
    const countyDesc = clean(obj['county_desc']) || null;
    const municipalityDesc =
      clean(obj['municipality_subdivision_desc']) ||
      clean(obj['municipality_desc_subdivision']) ||
      null;
    const registeredOn = parseIsoHead(clean(obj['registration_date']));

    // Never fabricate an election year from `minYear` when the active filer file omits both
    // `election_year` and `registration_date`: active NYSBOE IDs span back to 1974 and must be
    // held as unresolved-cycle until joined to a dated county petition or ballot edition.
    const yearMatch =
      YEAR_RE.exec(clean(obj['election_year'])) ??
      (registeredOn !== null ? YEAR_RE.exec(registeredOn) : null);
    const electionYear = yearMatch !== null ? Number(yearMatch[1]) : null;
    if (electionYear !== null && electionYear < minYear) continue;

    const key = `${filerId}|${electionYear === null ? 'unresolved' : String(electionYear)}`;
    if (!byId.has(key)) {
      byId.set(key, {
        filerId,
        candidateName,
        officeDesc,
        district,
        countyDesc,
        municipalityDesc,
        electionYear,
        registeredOn,
      });
    }
  }

  return [...byId.values()].sort(
    (a, b) =>
      (a.electionYear ?? Number.MAX_SAFE_INTEGER) - (b.electionYear ?? Number.MAX_SAFE_INTEGER) ||
      byteOrder(a.filerId, b.filerId) ||
      byteOrder(a.candidateName, b.candidateName),
  );
}

/** Parses sanitized NY BOE candidate records into allow-listed `ParsedFiling` rows. */
export function parseNyBoeRecords(
  records: readonly NyBoeCandidateRecord[],
  parse: ParseContext,
): ParseResult {
  const filings = new Map<string, ParsedFiling>();
  const statusLabels = new Set<string>(['committee_registered']);
  let errors = 0;
  let withheld = 0;

  for (const rec of records) {
    if (rec.officeDesc.trim() === '' || rec.electionYear === null) {
      withheld += 1;
      continue;
    }
    const electionDate = novemberElectionDay(rec.electionYear);
    if (electionDate < parse.today) {
      withheld += 1;
      continue;
    }

    const nameFormat: 'last_first' | 'first_last' = rec.candidateName.includes(',')
      ? 'last_first'
      : 'first_last';
    const jurisdictionText = rec.municipalityDesc ?? rec.countyDesc;
    const officeText = [
      rec.officeDesc.trim(),
      rec.district !== null ? `District ${rec.district}` : null,
      jurisdictionText !== null ? jurisdictionText : null,
    ]
      .filter((part): part is string => part !== null)
      .join(', ');

    const row: AllowedFilingRow = {
      name: rec.candidateName,
      ...nameParts(rec.candidateName, nameFormat),
      office_text: officeText,
      district_text: rec.district,
      jurisdiction_text: jurisdictionText,
      party: null,
      filed_on: rec.registeredOn,
      status: 'committee_registered',
      election_date: electionDate,
      source_url: NY_BOE_PUBLIC_PORTAL,
    };

    if (Object.values(row).some((v) => typeof v === 'string' && looksPersonal(v))) {
      errors += 1;
      continue;
    }

    const officeHint = resolveNyBoeOffice(rec, parse);
    const electionKind: ElectionKind = 'general';
    const key = filingKey({
      state: NY_BOE_FINANCE_STATE,
      source: NY_BOE_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, { row, electionKind, officeHint, facts: [] });
    } else if (JSON.stringify(seen.row) !== JSON.stringify(row)) {
      errors += 1;
    }
  }

  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [],
    statusLabels: [...statusLabels].sort(byteOrder),
    withheld,
    ...(filings.size === 0 && errors === 0 && withheld === 0 ? { listedEmpty: true } : {}),
  };
}

/** Parses the sanitized v1 JSON snapshot written by `fetchNyBoeFinance`. */
export function parseNyBoeFinance(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('NY BOE finance snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('NY BOE finance snapshot does not match version 1 schema');
  }
  return parseNyBoeRecords((parsed as SanitizedSnapshot).records, parse);
}

function streamError(result: Exclude<StreamResult, { kind: 'streamed' }>): FilingFetchError {
  switch (result.kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

/**
 * Fetches NY BOE active candidate registrations from Open NY strictly in memory using an
 * allow-listed `$select` projection and persists only a contact-free v1 JSON snapshot.
 */
export async function fetchNyBoeFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const minYear = Number(ctx.parse.today.slice(0, 4));
  const queryUrl = buildSoqlUrl(NY_BOE_ACTIVE_FILERS_URL, {
    $select: NY_BOE_FILER_SELECT.join(','),
    $where: `compliance_type_desc='${NY_CANDIDATE_COMPLIANCE}' AND filer_status='ACTIVE'`,
    $limit: '50000',
  });
  const chunks: Uint8Array[] = [];
  let responseMeta: StreamMeta | null = null;
  const result = await fetcher.stream(
    {
      url: queryUrl,
      class: 'api',
      state: NY_BOE_FINANCE_STATE,
      purpose: `stream:${NY_BOE_FINANCE_SOURCE_ID}`,
      maxBytes: MAX_BYTES,
      transientStream: true,
    },
    async (body, meta) => {
      responseMeta = meta;
      if (meta.status !== 200) return 'abort';
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw streamError(result);
  }
  if (result.aborted || (responseMeta as StreamMeta | null)?.status !== 200) {
    throw new FilingFetchError('fetch_failed');
  }

  let rawRows: unknown;
  try {
    rawRows = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new FilingFormatError('NY BOE Open NY response is not valid JSON');
  }
  if (!Array.isArray(rawRows)) {
    throw new FilingFormatError('NY BOE Open NY response is not a JSON array');
  }

  const records = sanitizeNyBoeRows(rawRows, minYear);
  const payload: SanitizedSnapshot = { version: 1, records };
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: NY_BOE_FINANCE_STATE,
    source: NY_BOE_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: NY_BOE_ACTIVE_FILERS_URL,
    status: 200,
  });
}

export function createNyBoeFinance(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: NY_BOE_FINANCE_SOURCE_ID,
    state: NY_BOE_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchNyBoeFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseNyBoeFinance,
  };
}

export const nyBoeFinance: FilingAdapter = createNyBoeFinance({ fetcher: null });

// ---------------------------------------------------------------------------
// County election-specific petition & ballot certification reconciliation
// ---------------------------------------------------------------------------

export type NyCountyPetitionKind =
  'designating' | 'independent' | 'general_ballot' | 'ballot_certification';

export type NyCountyPetitionRow = {
  readonly county: string;
  readonly municipality: string | null;
  readonly officeTitle: string;
  readonly termKind: 'full' | 'partial';
  readonly termYears: number | null;
  readonly ballotSeatsUp: number | null;
  readonly partyLine: string | null;
  /** Explicitly labeled candidate enrollment party (strictly separate from `partyLine`). */
  readonly candidateParty: string | null;
  readonly candidateName: string | null;
  readonly editionDate: string;
  readonly editionKind: NyCountyPetitionKind;
  readonly isConventionDelegate?: boolean;
};

export type NyCountyReconciledContest = {
  readonly contestKey: string;
  readonly county: string;
  readonly municipality: string | null;
  readonly officeTitle: string;
  readonly termKind: 'full' | 'partial';
  readonly termYears: number | null;
  readonly ballotSeatsUp: number | null;
  /** Ballot positions up in one cycle never establish full board size. */
  readonly establishesFullBoardSize: false;
  readonly namedCandidates: readonly {
    readonly candidateName: string;
    readonly partyLines: readonly string[];
    readonly candidateParty: string | null;
    readonly partyLineMismatch: boolean;
  }[];
  /** Count of explicit blank ballot lines (preserved as unresolved, never invented names or vacancies). */
  readonly blankBallotLines: number;
  readonly excludedDelegateLines: number;
};

/**
 * Reconciles election-specific NY county petition / general ballot / certification rows
 * (e.g. Broome County March 30 / April 7 / June 1 / October 6 editions and Colesville two
 * four-year town assessor + Surrogate certification):
 * - excludes convention delegate/alternate lines from civic office candidate sets;
 * - collapses multi-party fusion lines per candidate while retaining every party line AND
 *   keeping explicit `candidateParty` strictly separate (flagging mismatches without overwriting);
 * - preserves explicit blank ballot lines (Lisle Justice, Sanford Council, Triangle partial-term
 *   Council) without inventing a person or declaring a vacancy;
 * - keeps partial-term contests separate from full-term contests and never infers full board size
 *   from ballot seats up.
 */
export function reconcileNyCountyPetitionEditions(
  rows: readonly NyCountyPetitionRow[],
): readonly NyCountyReconciledContest[] {
  const byContest = new Map<
    string,
    {
      sample: NyCountyPetitionRow;
      ballotSeatsUp: number | null;
      candidates: Map<
        string,
        {
          candidateName: string;
          partyLines: Set<string>;
          candidateParty: string | null;
        }
      >;
      blankBallotLines: number;
      excludedDelegateLines: number;
    }
  >();

  for (const row of rows) {
    const normOffice = normaliseOfficeText(row.officeTitle);
    const normMuni = row.municipality !== null ? normaliseOfficeText(row.municipality) : '';
    const key = [normaliseOfficeText(row.county), normMuni, normOffice, row.termKind].join('|');

    let bucket = byContest.get(key);
    if (bucket === undefined) {
      bucket = {
        sample: row,
        ballotSeatsUp: row.ballotSeatsUp,
        candidates: new Map(),
        blankBallotLines: 0,
        excludedDelegateLines: 0,
      };
      byContest.set(key, bucket);
    }
    if (
      row.ballotSeatsUp !== null &&
      (bucket.ballotSeatsUp === null || row.editionKind === 'ballot_certification')
    ) {
      bucket.ballotSeatsUp = row.ballotSeatsUp;
    }

    if (row.isConventionDelegate === true || /\b(?:delegate|alternate)\b/iu.test(row.officeTitle)) {
      bucket.excludedDelegateLines += 1;
      continue;
    }

    const name = row.candidateName?.replace(/\s+/gu, ' ').trim() ?? '';
    if (name === '') {
      bucket.blankBallotLines += 1;
      continue;
    }
    if (looksPersonal(name)) continue;

    const nameKeyNorm = name.toLowerCase();
    let cand = bucket.candidates.get(nameKeyNorm);
    if (cand === undefined) {
      cand = {
        candidateName: name,
        partyLines: new Set(),
        candidateParty: row.candidateParty,
      };
      bucket.candidates.set(nameKeyNorm, cand);
    }
    if (row.partyLine !== null && row.partyLine.trim() !== '') {
      cand.partyLines.add(row.partyLine.trim());
    }
    if (cand.candidateParty === null && row.candidateParty !== null) {
      cand.candidateParty = row.candidateParty;
    }
  }

  const out: NyCountyReconciledContest[] = [];
  for (const [contestKey, bucket] of byContest) {
    const namedCandidates = [...bucket.candidates.values()]
      .map((c) => {
        const partyLines = [...c.partyLines].sort(byteOrder);
        const partyLineMismatch =
          c.candidateParty !== null &&
          partyLines.some((line) => line.toLowerCase() !== c.candidateParty?.toLowerCase());
        return {
          candidateName: c.candidateName,
          partyLines,
          candidateParty: c.candidateParty,
          partyLineMismatch,
        };
      })
      .sort((a, b) => byteOrder(a.candidateName, b.candidateName));

    out.push({
      contestKey,
      county: bucket.sample.county,
      municipality: bucket.sample.municipality,
      officeTitle: bucket.sample.officeTitle,
      termKind: bucket.sample.termKind,
      termYears: bucket.sample.termYears,
      ballotSeatsUp: bucket.ballotSeatsUp,
      establishesFullBoardSize: false,
      namedCandidates,
      blankBallotLines: bucket.blankBallotLines,
      excludedDelegateLines: bucket.excludedDelegateLines,
    });
  }

  return out.sort((a, b) => byteOrder(a.contestKey, b.contestKey));
}
