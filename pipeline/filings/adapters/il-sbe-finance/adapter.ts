// Illinois State Board of Elections (ISBE) campaign-disclosure candidate registration adapter:
// joins `CanElections.txt` (`ElectionType` CP or CE for upcoming odd-year consolidated cycles)
// to `Candidates.txt` on `CandidateID === ID`.
//
// Privacy: `Candidates.txt` carries street addresses (`Address1`, `Address2`, `City`, `State`,
// `Zip`). Those columns are NEVER mapped, read into output rows, logged, or persisted to bucket
// storage. `fetchIlSbeFinance` streams both latin1 TSV files in memory (`transientStream: true`),
// discards all address columns before building the contact-free joined JSON snapshot, and writes
// only the sanitized joined records to `raw/filings/IL/il-sbe-finance/`.
//
// Status: every row is labeled `committee_registered` because ISBE campaign disclosure records
// committees raising money, not certified ballot qualification (withdrawals and disqualifications
// do not appear in these files).
import { createHash } from 'node:crypto';
import { TUESDAY, nthWeekdayOfMonth } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fetcher, StreamMeta, StreamResult } from '../../../lib/fetch/types.ts';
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
import { resolveIlSbeOffice } from './contest-map.ts';

export const IL_SBE_FINANCE_SOURCE_ID = 'il-sbe-finance';
export const IL_SBE_FINANCE_STATE = 'IL';

export const IL_SBE_CANDIDATES_URL =
  'https://www.elections.il.gov/campaigndisclosuredatafiles/Candidates.txt';
export const IL_SBE_CAN_ELECTIONS_URL =
  'https://www.elections.il.gov/campaigndisclosuredatafiles/CanElections.txt';
export const IL_SBE_DISCLOSURE_PAGE = 'https://www.elections.il.gov/CampaignDisclosure/';

/** Address columns present in `Candidates.txt` that must never be mapped or stored. */
export const IL_SBE_FORBIDDEN_COLUMNS: readonly string[] = [
  'Address1',
  'Address2',
  'City',
  'State',
  'Zip',
];

const MAX_BYTES = 80_000_000;

/** Contact-free joined record written to the adapter's sanitized snapshot. */
export type IlSbeJoinedRecord = {
  readonly candidateId: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly office: string;
  readonly districtType: string;
  readonly district: string;
  readonly residenceCounty: string;
  readonly partyAffiliation: string;
  readonly electionType: 'CP' | 'CE';
  readonly electionYear: number;
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly records: readonly IlSbeJoinedRecord[];
};

const PARTY_MAP: Readonly<Record<string, string | null>> = {
  democratic: 'democratic',
  democrat: 'democratic',
  dem: 'democratic',
  republican: 'republican',
  rep: 'republican',
  independent: 'independent',
  libertarian: 'libertarian',
  green: 'green',
  'non partisan': null,
  nonpartisan: null,
  'non-partisan': null,
  '': null,
};

function mapIlParty(raw: string): string | null {
  const key = raw.trim().toLowerCase();
  return key in PARTY_MAP ? (PARTY_MAP[key] ?? null) : null;
}

/**
 * Computes the Illinois Consolidated Primary (`CP`, last Tuesday in February) or Consolidated
 * Election (`CE`, first Tuesday in April) date for an odd-numbered election year (10 ILCS 5/2A-1.1).
 */
export function ilConsolidatedDate(
  electionYear: number,
  electionType: 'CP' | 'CE',
): { readonly date: string; readonly kind: ElectionKind } {
  if (electionType === 'CP') {
    return { date: nthWeekdayOfMonth(electionYear, 2, TUESDAY, -1), kind: 'primary' };
  }
  return { date: nthWeekdayOfMonth(electionYear, 4, TUESDAY, 1), kind: 'general' };
}

function decodeLatin1(bytes: Uint8Array): string {
  // Node supports `latin1` via Buffer; strip optional UTF-8/latin1 BOM if present.
  const text = Buffer.from(bytes).toString('latin1');
  return text.startsWith('\u00ef\u00bb\u00bf') ? text.slice(3) : text;
}

function parseTsvLines(raw: string): { readonly header: string[]; readonly rows: string[][] } {
  const lines = raw.split(/\r?\n/u).filter((line) => line.trim() !== '');
  if (lines.length === 0) {
    throw new FilingFormatError('empty ISBE tab-delimited file');
  }
  const first = lines[0] ?? '';
  if (first.trimStart().startsWith('<')) {
    throw new FilingFormatError('expected ISBE tab-delimited file, received HTML');
  }
  const header = first.split('\t').map((h) => h.trim());
  const rows = lines.slice(1).map((line) => line.split('\t').map((cell) => cell.trim()));
  return { header, rows };
}

function requiredCol(header: readonly string[], name: string): number {
  const idx = header.indexOf(name);
  if (idx === -1) {
    throw new FilingFormatError(`ISBE file missing required column ${name}`);
  }
  return idx;
}

function isRedacted(raw: string): boolean {
  const v = raw.trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'y' || v === 'yes';
}

/**
 * Joins raw latin1 `Candidates.txt` and `CanElections.txt` bytes in memory, discarding all address
 * columns (`Address1`, `Address2`, `City`, `State`, `Zip`) and keeping only upcoming consolidated
 * (`CP`/`CE`) candidate committee registrations.
 */
export function joinIlSbeTables(
  candidatesBytes: Uint8Array,
  canElectionsBytes: Uint8Array,
  minYear: number,
): readonly IlSbeJoinedRecord[] {
  const candTable = parseTsvLines(decodeLatin1(candidatesBytes));
  const elecTable = parseTsvLines(decodeLatin1(canElectionsBytes));

  const cId = requiredCol(candTable.header, 'ID');
  const cLast = requiredCol(candTable.header, 'LastName');
  const cFirst = requiredCol(candTable.header, 'FirstName');
  const cOffice = requiredCol(candTable.header, 'Office');
  const cDistType = requiredCol(candTable.header, 'DistrictType');
  const cDistrict = requiredCol(candTable.header, 'District');
  const cCounty = requiredCol(candTable.header, 'ResidenceCounty');
  const cParty = requiredCol(candTable.header, 'PartyAffiliation');
  const cRedacted = candTable.header.indexOf('RedactionRequested');

  type CandidateMeta = Omit<IlSbeJoinedRecord, 'electionType' | 'electionYear'>;
  const candidatesById = new Map<string, CandidateMeta>();
  for (const row of candTable.rows) {
    const id = row[cId] ?? '';
    if (id === '') continue;
    if (cRedacted !== -1 && isRedacted(row[cRedacted] ?? '')) continue;
    const firstName = row[cFirst] ?? '';
    const lastName = row[cLast] ?? '';
    if (firstName === '' && lastName === '') continue;
    const meta: CandidateMeta = {
      candidateId: id,
      firstName,
      lastName,
      office: row[cOffice] ?? '',
      districtType: row[cDistType] ?? '',
      district: row[cDistrict] ?? '',
      residenceCounty: row[cCounty] ?? '',
      partyAffiliation: row[cParty] ?? '',
    };
    if (Object.values(meta).some((value) => looksPersonal(value))) continue;
    candidatesById.set(id, meta);
  }

  const eCandId = requiredCol(elecTable.header, 'CandidateID');
  const eType = requiredCol(elecTable.header, 'ElectionType');
  const eYear = requiredCol(elecTable.header, 'ElectionYear');

  const joined: IlSbeJoinedRecord[] = [];
  const seen = new Set<string>();

  for (const row of elecTable.rows) {
    const electionType = (row[eType] ?? '').toUpperCase();
    if (electionType !== 'CP' && electionType !== 'CE') continue;
    const yearRaw = row[eYear] ?? '';
    if (!/^\d{4}$/u.test(yearRaw)) continue;
    const electionYear = Number(yearRaw);
    if (electionYear < minYear || electionYear % 2 === 0) continue;

    const candidateId = row[eCandId] ?? '';
    const cand = candidatesById.get(candidateId);
    if (cand === undefined) continue;

    const dedupe = `${candidateId}|${electionType}|${String(electionYear)}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    joined.push({
      ...cand,
      electionType,
      electionYear,
    });
  }

  joined.sort((a, b) =>
    a.electionYear !== b.electionYear
      ? a.electionYear - b.electionYear
      : a.electionType !== b.electionType
        ? a.electionType < b.electionType
          ? -1
          : 1
        : Number(a.candidateId) - Number(b.candidateId),
  );
  return joined;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Parses contact-free joined ISBE records into allow-listed `ParsedFiling` rows. */
export function parseIlSbeJoinedRecords(
  records: readonly IlSbeJoinedRecord[],
  parse: ParseContext,
): ParseResult {
  const filings = new Map<string, ParsedFiling>();
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>(['committee_registered']);
  let errors = 0;
  let withheld = 0;

  for (const rec of records) {
    if (rec.office.trim() === '') {
      withheld++;
      continue;
    }
    const { date: electionDate, kind: electionKind } = ilConsolidatedDate(
      rec.electionYear,
      rec.electionType,
    );
    if (electionDate < parse.today) {
      withheld++;
      continue;
    }

    const fullName = [rec.firstName, rec.lastName]
      .filter((s) => s.trim() !== '')
      .join(' ')
      .trim();
    if (fullName === '') {
      errors++;
      continue;
    }

    if (rec.partyAffiliation !== '') {
      partyLabels.add(rec.partyAffiliation);
    }

    const officeText = [
      rec.office.trim(),
      rec.district.trim() !== '' ? rec.district.trim() : null,
      rec.districtType.trim() !== '' ? `(${rec.districtType.trim()})` : null,
    ]
      .filter((part): part is string => part !== null)
      .join(', ');

    const row: AllowedFilingRow = {
      name: fullName,
      ...nameParts(fullName, 'first_last'),
      office_text: officeText,
      district_text: rec.district.trim() === '' ? null : rec.district.trim(),
      jurisdiction_text: rec.district.trim() === '' ? null : rec.district.trim(),
      party: mapIlParty(rec.partyAffiliation),
      filed_on: null,
      status: 'committee_registered',
      source_url: IL_SBE_DISCLOSURE_PAGE,
      election_date: electionDate,
    };

    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      errors++;
      continue;
    }

    const officeHint = resolveIlSbeOffice(
      {
        office: rec.office,
        districtType: rec.districtType,
        district: rec.district,
        residenceCounty: rec.residenceCounty,
        electionDate,
      },
      parse,
    );

    const key = filingKey({
      state: IL_SBE_FINANCE_STATE,
      source: IL_SBE_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const seen = filings.get(key);
    if (seen === undefined) {
      filings.set(key, { row, electionKind, officeHint, facts: [] });
    } else if (JSON.stringify(seen.row) !== JSON.stringify(row)) {
      errors++;
    }
  }

  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
    withheld,
  };
}

/** Parses the sanitized joined JSON snapshot stored by `fetchIlSbeFinance`. */
export function parseIlSbeFinance(raw: Uint8Array, parse: ParseContext): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('ISBE finance snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('ISBE finance snapshot does not match version 1 schema');
  }
  return parseIlSbeJoinedRecords((parsed as SanitizedSnapshot).records, parse);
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

async function readTransientBytes(
  fetcher: Fetcher,
  url: string,
): Promise<{
  readonly bytes: Uint8Array;
  readonly status: number;
}> {
  const chunks: Uint8Array[] = [];
  let responseMeta: StreamMeta | null = null;
  const result = await fetcher.stream(
    {
      url,
      class: 'adapter',
      state: IL_SBE_FINANCE_STATE,
      purpose: `stream:${IL_SBE_FINANCE_SOURCE_ID}`,
      maxBytes: MAX_BYTES,
      transientStream: true,
    },
    async (body, meta) => {
      responseMeta = meta;
      if (meta.status !== 200) {
        return 'abort';
      }
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) {
          return 'abort';
        }
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw streamError(result);
  }
  if (result.aborted || result.status !== 200) {
    throw new FilingFetchError('fetch_failed');
  }
  return {
    bytes: Buffer.concat(chunks),
    status: (responseMeta as StreamMeta | null)?.status ?? result.status,
  };
}

/**
 * Fetches `Candidates.txt` and `CanElections.txt` strictly in memory via `fetcher.stream`
 * (`transientStream: true`), strips all address columns, joins upcoming odd-year `CP`/`CE` rows,
 * and writes only the sanitized JSON snapshot body (stored as `.txt` alongside its `.json`
 * sidecar) to storage.
 */
export async function fetchIlSbeFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const minYear = Number(ctx.parse.today.slice(0, 4));
  // Stream sequentially so a single daily plain-HTTP re-probe on Candidates.txt clears a stale
  // host mode on HTTP 200 before CanElections.txt runs (and aborts cleanly on challenge/403/503).
  const candidates = await readTransientBytes(fetcher, IL_SBE_CANDIDATES_URL);
  const canElections = await readTransientBytes(fetcher, IL_SBE_CAN_ELECTIONS_URL);
  const records = joinIlSbeTables(candidates.bytes, canElections.bytes, minYear);
  const payload: SanitizedSnapshot = { version: 1, records };
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(body).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: IL_SBE_FINANCE_STATE,
    source: IL_SBE_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body,
    url: IL_SBE_CANDIDATES_URL,
    status: candidates.status,
    parts: [IL_SBE_CANDIDATES_URL, IL_SBE_CAN_ELECTIONS_URL],
  });
}

export function createIlSbeFinance(deps: { readonly fetcher: Fetcher | null }): FilingAdapter {
  return {
    id: IL_SBE_FINANCE_SOURCE_ID,
    state: IL_SBE_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchIlSbeFinance(ctx, deps.fetcher ?? ctx.run.fetcher),
    parse: parseIlSbeFinance,
  };
}

export const ilSbeFinance: FilingAdapter = createIlSbeFinance({ fetcher: null });
