// Arkansas Secretary of State campaign disclosure candidate committee registrations adapter
// (`ar-sos-finance`): reads the Public Disclosure and Filing Portal's bulk yearly CSV exports at
// `https://ethics-disclosures.sos.arkansas.gov/public/cf/downloads` strictly in memory, strips
// ALL contributor/donor/guarantor/address/amount columns (`Source Name`, `Source Address`,
// `Employer Name`, `Occupation`, `Guarantor Name`, `Guarantor Address`, etc.), and persists only
// a contact-free deduplicated JSON snapshot of candidate committees (`FilerType === 'Candidate'`).
//
// Status: every row is labeled `committee_registered` (registered to raise money, not ballot
// qualification).
import { createHash } from 'node:crypto';
import { MONDAY, addDays, novemberElectionDay, nthWeekdayOfMonth } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import { FormExportError, openFormSession } from '../../../lib/fetch/form-export.ts';
import type { FormSession } from '../../../lib/fetch/form-export.ts';
import type { RunContext } from '../../../lib/runner.ts';
import {
  AR_CANDIDATE_FILER_TYPE,
  AR_DOWNLOADS_PAGE,
  AR_DOWNLOAD_TIMEOUT_MS,
  AR_EXPORT_VISIBLE_TIMEOUT_MS,
  AR_MAX_BYTES,
  arCandidateName,
  arExportSelector,
  columnsOf,
  readArCsv,
} from '../../../sources/states/ar-sos.ts';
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

export const AR_SOS_FINANCE_SOURCE_ID = 'ar-sos-finance';
export const AR_SOS_FINANCE_STATE = 'AR';
export const AR_SOS_FINANCE_PAGE = AR_DOWNLOADS_PAGE;

/** Public candidate-committee columns read in memory; all contributor columns are ignored. */
export const AR_SOS_FINANCE_COLUMNS = [
  'Filing Entity ID',
  'Entity Name',
  'FilerType',
  'Election Type',
  'Election Year',
] as const;

/** Contributor/guarantor/address columns present in AR CSV exports that must never be stored. */
export const AR_SOS_FORBIDDEN_COLUMNS: readonly string[] = [
  'Source Name',
  'Source Address',
  'Employer Name',
  'Occupation',
  'Occupation Other',
  'Guarantor Name',
  'Guarantor Address',
  'Transaction Amount',
  'Transaction Description',
];

const ID_RE = /^[0-9]{1,12}$/u;
const YEAR_RE = /^\d{4}$/u;
const PAREN_COMMITTEE_RE = /\(([^()]+)\)\s*$/u;
const COMMITTEE_FOR_OFFICE_RE = /\bfor\s+(.+)$/iu;
const DISTRICT_RE =
  /\b(?:district|dist\.?|ward|zone|division|position|pos\.?|seat)\s*#?\s*([0-9]+[A-Z]?)\b/iu;

/** One contact-free candidate committee record stored in the sanitized snapshot. */
export type ArSosCandidateRecord = {
  readonly filingEntityId: string;
  readonly candidateName: string;
  readonly officeText: string;
  readonly districtText: string | null;
  readonly electionType: string;
  readonly electionYear: number;
};

type SanitizedSnapshot = {
  readonly version: 1;
  readonly records: readonly ArSosCandidateRecord[];
};

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * Extracts a sought office label from an explicit Office column or from a parenthetical committee
 * name such as `"Rivera, Alex (Alex Rivera for State Senate District 12)"`. Returns empty string
 * when the committee name states no office (e.g., `"Friends of Alex Rivera"`).
 */
export function extractArOfficeFromEntity(entityName: string, explicitOffice = ''): string {
  const explicit = clean(explicitOffice);
  if (explicit !== '') return explicit;
  const paren = PAREN_COMMITTEE_RE.exec(clean(entityName))?.[1];
  if (paren === undefined) return '';
  const forMatch = COMMITTEE_FOR_OFFICE_RE.exec(clean(paren));
  if (forMatch?.[1] === undefined) return '';
  const extracted = clean(forMatch[1])
    .replace(/\s+(?:committee|campaign|pac|fund|20\d{2})$/iu, '')
    .trim();
  if (extracted === '' || /^(?:arkansas|ar)$/iu.test(extracted)) {
    return '';
  }
  return extracted;
}

function extractDistrictLabel(officeText: string, explicitDistrict = ''): string | null {
  const explicit = clean(explicitDistrict);
  if (explicit !== '') return explicit;
  const match = DISTRICT_RE.exec(officeText);
  return match === null ? null : clean(match[0]);
}

/**
 * Computes the Arkansas election date and kind for a filing's election year and election type
 * (Ark. Code §§ 7-5-102, 7-7-203 as amended by Act 405 of 2025).
 */
export function arElectionDateOf(
  electionYear: number,
  electionType: string,
): { readonly date: string; readonly kind: ElectionKind } {
  const type = clean(electionType).toLowerCase();
  const primary = addDays(nthWeekdayOfMonth(electionYear, 3, MONDAY, 1), 1);
  if (type.includes('runoff')) {
    return { date: addDays(primary, 28), kind: 'primary_runoff' };
  }
  if (type.includes('primary') || type.includes('non-partisan') || type.includes('nonpartisan')) {
    return { date: primary, kind: 'primary' };
  }
  return { date: novemberElectionDay(electionYear), kind: 'general' };
}

/**
 * Reads an Arkansas SOS yearly CSV in memory, ignores and discards all contributor, guarantor,
 * address, employer, occupation, and transaction columns, and returns deduplicated candidate
 * committee records for `year >= minYear`.
 */
export async function extractArSosCandidates(
  bytes: Uint8Array,
  minYear: number,
): Promise<readonly ArSosCandidateRecord[]> {
  const byKey = new Map<string, ArSosCandidateRecord>();
  const counts = { malformed: 0, csvErrors: 0 };
  let cols: ReturnType<typeof columnsOf> | null = null;

  const missing = await readArCsv(
    bytes,
    counts,
    (header) => {
      cols = columnsOf(header, AR_SOS_FINANCE_COLUMNS);
      return cols.missing;
    },
    (record) => {
      if (cols === null) return;
      if (clean(record[cols.at('FilerType')]) !== AR_CANDIDATE_FILER_TYPE) return;
      const filingEntityId = clean(record[cols.at('Filing Entity ID')]);
      if (!ID_RE.test(filingEntityId)) return;

      const entityName = clean(record[cols.at('Entity Name')]);
      const candidateName = arCandidateName(entityName);
      if (candidateName === '') return;

      const yearRaw = clean(record[cols.at('Election Year')]);
      if (!YEAR_RE.test(yearRaw)) return;
      const electionYear = Number(yearRaw);
      if (electionYear < minYear) return;

      const electionType = clean(record[cols.at('Election Type')]) || 'General';
      const officeIdx = cols.at('Office') >= 0 ? cols.at('Office') : cols.at('Office Sought');
      const districtIdx = cols.at('District');
      const officeText = extractArOfficeFromEntity(
        entityName,
        officeIdx >= 0 ? clean(record[officeIdx]) : '',
      );
      const districtText = extractDistrictLabel(
        officeText,
        districtIdx >= 0 ? clean(record[districtIdx]) : '',
      );

      const dedupeKey = `${filingEntityId}|${String(electionYear)}|${electionType.toLowerCase()}`;
      const existing = byKey.get(dedupeKey);
      if (existing === undefined || (existing.officeText === '' && officeText !== '')) {
        byKey.set(dedupeKey, {
          filingEntityId,
          candidateName,
          officeText,
          districtText,
          electionType,
          electionYear,
        });
      }
    },
  );

  if (missing !== null) {
    throw new FilingFormatError(`Arkansas SOS CSV missing required column ${missing}`);
  }

  return [...byKey.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      a.filingEntityId.length - b.filingEntityId.length ||
      byteOrder(a.filingEntityId, b.filingEntityId) ||
      byteOrder(a.electionType, b.electionType),
  );
}

export type ArSosFinanceCounts = {
  readonly noOffice: number;
  readonly pastElection: number;
};

export type ArSosParseResult = ParseResult & { readonly counts: ArSosFinanceCounts };

/** Parses contact-free Arkansas SOS candidate records into allow-listed `ParsedFiling` rows. */
export function parseArSosCandidateRecords(
  records: readonly ArSosCandidateRecord[],
  parse: ParseContext,
  sourceUrl: string = AR_SOS_FINANCE_PAGE,
): ArSosParseResult {
  const filings = new Map<string, ParsedFiling>();
  const counts = { noOffice: 0, pastElection: 0 };
  let errors = 0;

  for (const rec of records) {
    const name = clean(rec.candidateName);
    const officeText = clean(rec.officeText);
    if (name === '' || !Number.isInteger(rec.electionYear)) {
      errors += 1;
      continue;
    }
    if (officeText === '') {
      counts.noOffice += 1;
      continue;
    }

    const election = arElectionDateOf(rec.electionYear, rec.electionType);
    if (election.date < parse.today) {
      counts.pastElection += 1;
      continue;
    }

    const nameFormat = name.includes(',') ? 'last_first' : 'first_last';
    const districtText =
      rec.districtText === null || clean(rec.districtText) === '' ? null : clean(rec.districtText);

    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, nameFormat),
      office_text: officeText,
      district_text: districtText,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'committee_registered',
      election_date: election.date,
      source_url: sourceUrl,
    };

    if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
      errors += 1;
      continue;
    }

    const key = filingKey({
      state: AR_SOS_FINANCE_STATE,
      source: AR_SOS_FINANCE_SOURCE_ID,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const existing = filings.get(key);
    if (existing === undefined) {
      filings.set(key, {
        row,
        electionKind: election.kind,
        officeHint: null,
        facts: [],
      });
    } else if (JSON.stringify(existing.row) !== JSON.stringify(row)) {
      errors += 1;
    }
  }

  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [],
    statusLabels: ['committee_registered'],
    counts,
    withheld: counts.noOffice + counts.pastElection,
  };
}

/** Parses the sanitized JSON snapshot stored by `fetchArSosFinance`. */
export function parseArSosFinance(raw: Uint8Array, parse: ParseContext): ArSosParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('Arkansas SOS finance snapshot is not valid JSON');
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { records?: unknown }).records)
  ) {
    throw new FilingFormatError('Arkansas SOS finance snapshot does not match version 1 schema');
  }
  return parseArSosCandidateRecords((parsed as SanitizedSnapshot).records, parse);
}

export type ArSosFinanceDeps = {
  readonly openSession?: (ctx: RunContext) => Promise<FormSession>;
};

function pipelineFetcherOf(fetcher: RunContext['fetcher']): PipelineFetcher {
  const candidate = fetcher as Partial<PipelineFetcher>;
  if (
    typeof candidate.robotsFor !== 'function' ||
    typeof candidate.acquireHostSlot !== 'function' ||
    typeof candidate.reportChallenge !== 'function'
  ) {
    throw new FilingFetchError('fetch_failed', 'fetcher does not support browser form exports');
  }
  return fetcher as PipelineFetcher;
}

function fromFormExportError(error: unknown): FilingFetchError {
  if (!(error instanceof FormExportError)) {
    return new FilingFetchError('fetch_failed');
  }
  switch (error.reason) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'control_missing':
    case 'sign_in_form':
    case 'timeout':
    case 'too_large':
    case 'http_status':
      return new FilingFetchError('fetch_failed', error.reason);
  }
}

/**
 * Exports current-year (and prior-year during early cycle transitions) Arkansas campaign finance
 * CSVs via the public Download Data portal in memory, discards all contributor/address columns,
 * and writes only the sanitized JSON snapshot when changed.
 */
export async function fetchArSosFinance(
  ctx: AdapterContext,
  deps: ArSosFinanceDeps = {},
): Promise<RawSnapshot | null> {
  const openSession =
    deps.openSession ??
    ((run: RunContext) => openFormSession(pipelineFetcherOf(run.fetcher), run.log));
  const currentYear = Number(ctx.parse.today.slice(0, 4));
  const years = [currentYear, currentYear + 1];
  const merged = new Map<string, ArSosCandidateRecord>();

  const session = await openSession(ctx.run);
  try {
    for (const year of years) {
      let exported: { readonly bytes: Uint8Array; readonly finalUrl: string };
      try {
        exported = await session.exportAfterForm({
          pageUrl: AR_SOS_FINANCE_PAGE,
          state: AR_SOS_FINANCE_STATE,
          steps: [],
          exportSelector: arExportSelector(year),
          exportVisibleTimeoutMs: AR_EXPORT_VISIBLE_TIMEOUT_MS,
          downloadTimeoutMs: AR_DOWNLOAD_TIMEOUT_MS,
          maxBytes: AR_MAX_BYTES,
        });
      } catch (error) {
        if (error instanceof FormExportError && error.reason === 'control_missing') {
          continue;
        }
        throw fromFormExportError(error);
      }
      const extracted = await extractArSosCandidates(exported.bytes, currentYear);
      for (const rec of extracted) {
        const key = `${rec.filingEntityId}|${String(rec.electionYear)}|${rec.electionType.toLowerCase()}`;
        const existing = merged.get(key);
        if (existing === undefined || (existing.officeText === '' && rec.officeText !== '')) {
          merged.set(key, rec);
        }
      }
    }
  } finally {
    await session.close();
  }

  const records = [...merged.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      a.filingEntityId.length - b.filingEntityId.length ||
      byteOrder(a.filingEntityId, b.filingEntityId),
  );
  const payload: SanitizedSnapshot = { version: 1, records };
  const bodyBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const sha256 = createHash('sha256').update(bodyBytes).digest('hex');

  if (ctx.previous !== null && ctx.previous.sha256 === sha256) {
    return null;
  }

  return putRawSnapshot(ctx.run.bucket, {
    state: AR_SOS_FINANCE_STATE,
    source: AR_SOS_FINANCE_SOURCE_ID,
    now: ctx.run.now,
    ext: 'txt',
    body: bodyBytes,
    url: AR_SOS_FINANCE_PAGE,
    status: 200,
  });
}

export function createArSosFinance(deps: ArSosFinanceDeps = {}): FilingAdapter {
  return {
    id: AR_SOS_FINANCE_SOURCE_ID,
    state: AR_SOS_FINANCE_STATE,
    class: 'single_file',
    conditional: false,
    coversLocalOffices: true,
    fetch: (ctx) => fetchArSosFinance(ctx, deps),
    parse: parseArSosFinance,
  };
}

/** Registered Arkansas SOS candidate committee registrations adapter (zero PII retained). */
export const arSosFinance: FilingAdapter = createArSosFinance();
