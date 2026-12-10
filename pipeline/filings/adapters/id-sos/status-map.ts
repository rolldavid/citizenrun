// Idaho's status and party labels (PIPE-filings). The portal's workbook has no status column: it
// lists the declarations the Secretary of State's office approved, and a withdrawn candidate stays
// on it with a Withdrawal Date. So a row's presence is its status, ID_SOS_PRESENCE_STATUS (`filed`),
// unless its Withdrawal Date holds a date, then ID_SOS_WITHDRAWN_STATUS (the portal's own "Withdrawn" filing status). Neither is ever won or
// lost: results close a race.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';

/** A row with an empty Withdrawal Date: a filed declaration of candidacy. */
export const ID_SOS_PRESENCE_STATUS: CandidacyStatusFromFiling = 'filed';

/** A row whose Withdrawal Date holds a date: the candidate withdrew. */
export const ID_SOS_WITHDRAWN_STATUS: CandidacyStatusFromFiling = 'withdrawn';

/**
 * The workbook's party labels that `filingParty` does not read as written, keyed by the label
 * trimmed and lower-cased, to the label it reads. None so far: `Republican`, `Democratic`,
 * `Constitution`, `Libertarian` and `Independent` are aliases in data/parties.yaml, and
 * `Non-Partisan` (written `Non-partisan` too) is one of its nonpartisan labels, so it gives no party.
 */
export const ID_SOS_PARTY_ALIASES: ReadonlyMap<string, string> = new Map();

/** The party key of a workbook party cell, through ID_SOS_PARTY_ALIASES and filingParty; null for an empty or nonpartisan cell. */
export function idParty(label: string): string | null {
  return filingParty(ID_SOS_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
