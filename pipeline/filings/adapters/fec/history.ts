// Past federal candidacies (D-1024): the House and Senate candidates of the candidate masters
// `cn<yy>` of the cycles 2018 to 2024, which money-bulk stores. A past cycle's House row is placed
// only through the two-way 99% overlap of its past district with a current one (P8-23), never by
// its district number alone: a row whose district has no such match keeps its past district and no
// office. A Senate row takes the state's one Senate office with a general election in the cycle
// year, from the results history or the run's context; with none or two (a special), no office.
// The snapshot body (`FecHistoryBody`) holds what the fetch read: the candidate masters' allow-
// listed columns, the overlap and the federal elections of the results history. `parse` is pure.
import { ElectionKindSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { PIPELINE_STATES } from '../../../lib/states.ts';
import { FilingFormatError } from '../../types.ts';
import type {
  ContestElection,
  ContestOffice,
  ParseContext,
  ParseResult,
  ParsedFiling,
} from '../../types.ts';
import { kindOf } from './candidate-master.ts';
import type { CandidateMasterRecord } from './candidate-master.ts';
import { fecContestOf } from './contest-map.ts';
import type { FecContest, FecOfficeInput } from './contest-map.ts';
import { LOADED_STATES, byteOrder, fecCandidateRow, sameCandidacy } from './row.ts';

/** The source id of the past cycles' rows. */
export const FEC_HISTORY_SOURCE_ID = 'fec-history';

/** The past cycles read: from 2018 (D-1024) to the cycle before the current adapter's. */
export const FEC_HISTORY_CYCLES: readonly number[] = Object.freeze([2018, 2020, 2022, 2024]);

/** The FEC's bulk data page, the snapshot's address: the files themselves are money-bulk's. */
export const FEC_BULK_PAGE = 'https://www.fec.gov/data/browse-data/?tab=bulk-data';

const RecordSchema = z.strictObject({
  candidateId: z.string().max(20),
  name: z.string().max(200),
  partyCode: z.string().max(10),
  electionYear: z.int().nullable(),
  officeState: z.string().max(2),
  office: z.string().max(1),
  district: z.string().max(2),
  status: z.string().max(1).nullable().optional(),
  principalCommitteeId: z.string().max(20).nullable().optional(),
});

const ElectionSchema = z.strictObject({
  key: z.string().min(1).max(500),
  officeSlug: z.string().min(1).max(300),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  kind: ElectionKindSchema,
  party: z.string().max(40).nullable(),
});

/** The snapshot body of `fec-history`: written by its fetch, read by `parse`. */
export const FecHistoryBodySchema = z.strictObject({
  version: z.literal(1),
  cycles: z.array(
    z.strictObject({
      cycle: z.int().min(2018).max(2100),
      edition: z.string().max(40),
      records: z.array(RecordSchema),
    }),
  ),
  /** `<cycle>|cd|<past GEOID>` -> the current district key it matches both ways at 99% (P8-23). */
  house_overlap: z.record(z.string(), z.string()),
  /** The federal elections that have a certified result in the results history. */
  elections: z.array(ElectionSchema),
});
export type FecHistoryBody = z.infer<typeof FecHistoryBodySchema>;

const FIPS_OF: ReadonlyMap<string, string> = new Map(
  PIPELINE_STATES.map((state) => [state.code, state.fips] as const),
);

/** A record the past cycle keeps: a House or Senate candidate of a loaded state, of that election year. */
export function keptRecord(record: CandidateMasterRecord, cycle: number): boolean {
  return (
    kindOf(record.candidateId) !== null &&
    LOADED_STATES.has(record.officeState) &&
    record.electionYear === cycle
  );
}

/**
 * The current district a past House district matches (P8-23), or null. A numbered district is
 * looked up by its GEOID (state FIPS and the two digits); an at-large row (`00` or empty) by the
 * state's one matched past district of that cycle, since an at-large state has one district.
 */
export function pastHouseDistrict(
  input: { readonly state: string; readonly district: string; readonly cycle: number },
  overlap: Readonly<Record<string, string>>,
): string | null {
  const fips = FIPS_OF.get(input.state);
  if (fips === undefined) {
    return null;
  }
  const district = input.district.trim();
  if (/^\d{2}$/u.test(district) && district !== '00') {
    return overlap[`${String(input.cycle)}|cd|${fips}${district}`] ?? null;
  }
  if (district !== '00' && district !== '') {
    return null;
  }
  const prefix = `${String(input.cycle)}|cd|${fips}`;
  const matched = Object.keys(overlap).filter((key) => key.startsWith(prefix));
  return matched.length === 1 ? (overlap[matched[0] ?? ''] ?? null) : null;
}

/** The House office of a current district: the one `us-house` office whose district key it is. */
function houseOfficeOf(
  districtKey: string | null,
  offices: readonly ContestOffice[],
): ContestOffice | null {
  if (districtKey === null) {
    return null;
  }
  const matches = offices.filter(
    (office) => office.officeTypeId === 'us-house' && office.districtKey === districtKey,
  );
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/** The state's one Senate office with a general election (no party) in the cycle year, or null. */
function pastSenateOffice(
  input: { readonly state: string; readonly cycle: number },
  offices: readonly ContestOffice[],
  elections: readonly ContestElection[],
): ContestOffice | null {
  const year = String(input.cycle);
  const matches = offices.filter(
    (office) =>
      office.officeTypeId === 'us-senate' &&
      office.jurisdictionKey === `state:${input.state}` &&
      elections.some(
        (election) =>
          election.officeSlug === office.slug &&
          election.kind === 'general' &&
          election.party === null &&
          election.date.slice(0, 4) === year,
      ),
  );
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/** The context's elections with the history's, each key once (the context's first). */
function allElections(parse: ParseContext, history: readonly ContestElection[]): ContestElection[] {
  const keys = new Set(parse.elections.map((election) => election.key));
  return [...parse.elections, ...history.filter((election) => !keys.has(election.key))];
}

/** The contest of one past-cycle row: the office the overlap or the Senate rule gives, and its election. */
export function fecHistoryContest(
  input: FecOfficeInput,
  parse: ParseContext,
  body: Pick<FecHistoryBody, 'house_overlap' | 'elections'>,
): FecContest {
  const elections = allElections(parse, body.elections);
  const office =
    input.kind === 'H'
      ? houseOfficeOf(pastHouseDistrict(input, body.house_overlap), parse.offices)
      : pastSenateOffice(input, parse.offices, elections);
  return fecContestOf(office?.slug ?? null, input, elections);
}

/** The body as `FecHistoryBody`; FilingFormatError when it is not one. */
export function readFecHistoryBody(raw: Uint8Array): FecHistoryBody {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder('utf-8').decode(raw));
  } catch {
    throw new FilingFormatError('the body is not the past cycles snapshot');
  }
  const parsed = FecHistoryBodySchema.safeParse(value);
  if (!parsed.success) {
    throw new FilingFormatError('the body is not the past cycles snapshot');
  }
  return parsed.data;
}

/**
 * Pure: the past cycles' House and Senate rows. A row of another election year, a presidential or
 * territory row is skipped; a row with no name or a malformed id counts in `errors`, as does the
 * second of two rows of one key that disagree.
 */
export function parseFecHistory(raw: Uint8Array, parse: ParseContext): ParseResult {
  const body = readFecHistoryBody(raw);
  const filings = new Map<string, ParsedFiling>();
  const partyLabels = new Set<string>();
  let errors = 0;
  for (const { cycle, records } of body.cycles) {
    for (const record of records) {
      const kind = kindOf(record.candidateId);
      if (kind === null || !keptRecord(record, cycle)) {
        continue;
      }
      if (record.partyCode !== '') {
        partyLabels.add(record.partyCode);
      }
      const built = fecCandidateRow(
        {
          candId: record.candidateId,
          kind,
          state: record.officeState,
          district: record.district,
          name: record.name,
          partyCode: record.partyCode,
          filedOn: null,
        },
        FEC_HISTORY_SOURCE_ID,
        cycle,
        parse,
        (input, context) => fecHistoryContest(input, context, body),
      );
      if (built.kind === 'error') {
        errors++;
        continue;
      }
      const seen = filings.get(built.key);
      if (seen === undefined) {
        filings.set(built.key, built.filing);
      } else if (!sameCandidacy(seen.row, built.filing.row)) {
        errors++;
      }
    }
  }
  return {
    rows: [...filings.values()],
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [],
  };
}
