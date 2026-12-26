// The Texas candidate list's status and party codes. The candidate-information application gives
// each candidate two codes: a filing status (`cdFilingStatus`) and a declaration status
// (`cdDeclarationStatus`); their labels are the application's own lookup tables
// (`getCandidateStatus`, `getDeclarationStatus`, `getPoliticalParties`), read 2026-12-06. Each code
// is mapped by its label's meaning; a code the maps lack throws UnmappedStatusError and is never
// defaulted.
import type { CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import {
  PRESENCE_STATUS,
  UnmappedStatusError,
  combineStatuses,
  filingParty,
} from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

/**
 * Filing status codes whose meaning does not depend on the list's election, keyed by the code
 * lower-cased: IP "In Primary" (on the primary ballot) is `on_ballot`; SP "Candidate" (a special
 * election's qualified candidate) is `qualified`; F "Filed" and CC "Candidate for Convention" are
 * `filed`; W "Withdrawn" is `withdrawn`; R "Rejected" and DI "Declared Ineligible" are
 * `disqualified`; LP "Lost Primary" and LR "Lost Runoff" name an outcome, so they are `filed`:
 * `lost` comes only from certified results. D "Deceased" is `withdrawn`: no longer running.
 */
export const TX_SOS_STATUS: StatusMap = new Map([
  ['ip', 'on_ballot'],
  ['sp', 'qualified'],
  ['f', 'filed'],
  ['cc', 'filed'],
  ['w', 'withdrawn'],
  ['d', 'withdrawn'],
  ['r', 'disqualified'],
  ['di', 'disqualified'],
  ['lp', 'filed'],
  ['lr', 'filed'],
]);

/**
 * Filing status codes that mean "goes on to a later election": CG "Candidate in the General
 * Election" and IR "In Runoff". On a primary's list they are `advanced` (nominated, or in the
 * runoff); on the list of the election they name (the general, the runoff) they are `on_ballot`.
 */
const ADVANCING: ReadonlyMap<string, readonly ElectionKind[]> = new Map([
  ['cg', ['general', 'special', 'general_runoff']],
  ['ir', ['primary_runoff', 'general_runoff']],
]);

/**
 * Declaration status codes, keyed lower-cased: A "ACCEPTED" adds nothing to the filing status; P
 * "PENDING" is `filed`; R "REJECTED" and DI "DECLARED INELIGIBLE" are `disqualified`; WDE
 * "WITHDREW" and D "DECEASED" are `withdrawn`.
 */
export const TX_SOS_DECLARATION_STATUS: ReadonlyMap<string, CandidacyStatusFromFiling | null> =
  new Map([
    ['a', null],
    ['p', 'filed'],
    ['r', 'disqualified'],
    ['di', 'disqualified'],
    ['wde', 'withdrawn'],
    ['d', 'withdrawn'],
  ]);

/** True when either code says that the candidate has died. The row says no more than `withdrawn`. */
export function isTxDeceased(filing: string | null, declaration: string | null): boolean {
  return [filing, declaration].some((code) => code?.trim().toLowerCase() === 'd');
}

/** A row's status when the list has no status column: presence on the state list is `filed`. */
export const TX_SOS_PRESENCE_STATUS: CandidacyStatusFromFiling = PRESENCE_STATUS.TX;

/**
 * The status of a row from its two codes and its list's election kind: the first of the statuses
 * order (`combineStatuses`) among the mapped codes; presence when neither code says more. Throws
 * UnmappedStatusError for a code the maps lack.
 */
export function txSosStatus(
  filing: string | null,
  declaration: string | null,
  kind: ElectionKind,
): CandidacyStatusFromFiling {
  const statuses: CandidacyStatusFromFiling[] = [];
  if (filing !== null && filing.trim() !== '') {
    const code = filing.trim().toLowerCase();
    const later = ADVANCING.get(code);
    if (later !== undefined) {
      statuses.push(later.includes(kind) ? 'on_ballot' : 'advanced');
    } else {
      const status = TX_SOS_STATUS.get(code);
      if (status === undefined) {
        throw new UnmappedStatusError('a status code is not in the adapter map');
      }
      statuses.push(status);
    }
  }
  if (declaration !== null && declaration.trim() !== '') {
    const code = declaration.trim().toLowerCase();
    if (!TX_SOS_DECLARATION_STATUS.has(code)) {
      throw new UnmappedStatusError('a declaration code is not in the adapter map');
    }
    const status = TX_SOS_DECLARATION_STATUS.get(code) ?? null;
    if (status !== null) {
      statuses.push(status);
    }
  }
  return statuses.length === 0 ? TX_SOS_PRESENCE_STATUS : combineStatuses(statuses);
}

/**
 * The list's own party codes, keyed by the code trimmed and upper-cased, to the label
 * `filingParty` reads: the application's `getPoliticalParties` table (D DEMOCRATIC, G GREEN,
 * I INDEPENDENT, L LIBERTARIAN, R REPUBLICAN, W WRITE-IN, which names no party).
 */
export const TX_SOS_PARTY_ALIASES: ReadonlyMap<string, string> = new Map([
  ['D', 'DEMOCRATIC'],
  ['G', 'GREEN'],
  ['I', 'INDEPENDENT'],
  ['L', 'LIBERTARIAN'],
  ['R', 'REPUBLICAN'],
  ['W', 'WRITE-IN'],
]);

/** The party of a list's party cell: its alias when it has one, then `filingParty`; null for an empty cell. */
export function txSosParty(label: string | null): string | null {
  if (label === null) {
    return null;
  }
  return filingParty(TX_SOS_PARTY_ALIASES.get(label.trim().toUpperCase()) ?? label);
}
