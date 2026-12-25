import type { OfficeSummary } from '@citizenrun/shared';

/**
 * An office as an answer may be given again while the database is busy: without its holder, the
 * money line and the record line. A person can be removed, and money or a record held or switched
 * off, before the answer is given again; that holds from the next request on.
 */
export function officeToKeep(office: OfficeSummary): OfficeSummary {
  const {
    featuredHolderSince: _since,
    featuredHolderTermEnd: _termEnd,
    ...fieldMeta
  } = office.fieldMeta;
  return {
    ...office,
    featuredOfficeholder: null,
    featuredHolderSince: null,
    featuredHolderTermEnd: null,
    featuredHolderTermEndedOn: null,
    featuredHolderParty: null,
    winLine: { ...office.winLine, money: null, record: null },
    fieldMeta,
  };
}
