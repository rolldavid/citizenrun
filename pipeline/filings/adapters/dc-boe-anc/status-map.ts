// The ANC list's status. The list has no status column and no party column: it is the Board's list
// of Advisory Neighborhood Commission candidates in ballot order, so presence is `on_ballot`;
// never `won` or `lost`, which come only from certified results. The commissions are nonpartisan,
// so no row carries a party.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';

/** A row's status: presence on the list of candidates in ballot order. */
export const DC_BOE_ANC_PRESENCE: CandidacyStatusFromFiling = 'on_ballot';
