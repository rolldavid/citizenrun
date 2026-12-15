// The filing row of one FEC candidate, shared by the candidate master (`fec`) and the Forms 2
// (`fec-f2`), so both sources give the same row from the same fields (PIPE-adapter-fec).
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { PIPELINE_STATES } from '../../../lib/states.ts';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import type { ParseContext, ParsedFiling } from '../../types.ts';
import { resolveFecOffice } from './contest-map.ts';
import type { FecContest, FecOfficeInput } from './contest-map.ts';
import { fecCandidateUrl } from './cycle.ts';
import { FEC_STATUS, fecParty } from './status-map.ts';

/** The 50 states and the District of Columbia; territories are not loaded. */
export const LOADED_STATES: ReadonlySet<string> = new Set(
  PIPELINE_STATES.map((state) => state.code),
);

/** A candidate id as the FEC writes it: nine letters and digits. */
export const CANDIDATE_ID = /^[A-Z0-9]{9}$/u;

/** The fields one FEC candidate row is built from; `name` is written "LAST, FIRST MIDDLE SUFFIX". */
export type FecCandidateInput = {
  readonly candId: string;
  readonly kind: 'H' | 'S';
  readonly state: string;
  readonly district: string;
  readonly name: string;
  readonly partyCode: string;
  readonly filedOn: string | null;
};

/** A row, or why there is none: a malformed id or name, or a kept cell that looks like contact data. */
export type FecRowResult =
  | { readonly kind: 'row'; readonly key: string; readonly filing: ParsedFiling }
  | { readonly kind: 'error' };

/**
 * The row of one House or Senate candidate of a loaded state, keyed as `source`'s filing key. The
 * contest is `resolveFecOffice`'s unless `contestOf` places the row another way (a past cycle).
 */
export function fecCandidateRow(
  input: FecCandidateInput,
  source: string,
  cycle: number,
  parse: ParseContext,
  contestOf: (input: FecOfficeInput, parse: ParseContext) => FecContest = resolveFecOffice,
): FecRowResult {
  if (input.name === '' || !CANDIDATE_ID.test(input.candId)) {
    return { kind: 'error' };
  }
  const party = fecParty(input.partyCode);
  const contest = contestOf(
    { kind: input.kind, state: input.state, district: input.district, cycle, party },
    parse,
  );
  const row: AllowedFilingRow = {
    name: input.name,
    ...nameParts(input.name, 'last_first'),
    office_text: `${input.kind}|${input.state}|${input.district}`,
    district_text: input.district === '' ? null : input.district,
    jurisdiction_text: input.state,
    party,
    filed_on: input.filedOn,
    status: FEC_STATUS,
    election_date: contest.electionDate,
    source_url: fecCandidateUrl(input.candId),
  };
  if (Object.values(row).some((value) => typeof value === 'string' && looksPersonal(value))) {
    // A cell that carries contact data (a phone number typed into a name) never leaves the parser (D-084).
    return { kind: 'error' };
  }
  const key = filingKey({
    state: input.state,
    source,
    electionDate: row.election_date,
    officeText: row.office_text,
    rawName: row.name,
  });
  return {
    kind: 'row',
    key,
    filing: {
      row,
      electionKind: contest.electionKind,
      officeHint: contest.officeSlug,
      facts: [],
    },
  };
}

/** Two rows of one key that agree on every field but the candidate page (two candidate ids of one person). */
export function sameCandidacy(a: AllowedFilingRow, b: AllowedFilingRow): boolean {
  return JSON.stringify({ ...a, source_url: '' }) === JSON.stringify({ ...b, source_url: '' });
}

export function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}
