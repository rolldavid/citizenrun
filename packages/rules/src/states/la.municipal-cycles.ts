// Verified Louisiana municipal next-election schedules derived from the Louisiana Secretary
// of State Voter Portal Elected Officials register (`voterportal.sos.la.gov`).
//
// Includes only offices whose register `ExpDate` falls after winter 2026-27 (143 mayors and
// 140 councils). Offices whose prior term ended with the November 2026 vote or whose council
// carries mixed term ends are intentionally omitted rather than assuming unverified 2030 dates.
import type { OfficeRef } from '../types.ts';

export type LaElectionSeason = 'spring' | 'fall';

export type LaMunicipalElection = {
  readonly year: number;
  readonly season: LaElectionSeason;
};

/**
 * Derives the Louisiana election year and season from an ISO `YYYY-MM-DD` register term-end
 * date, returning `null` when the derived election year is before `minElectionYear` (holding
 * expired 2026 terms instead of assuming an unverified 2030 renewal).
 */
export function deriveLaElectionFromTermEnd(
  termEndIso: string,
  minElectionYear: number = 2027,
): LaMunicipalElection | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(termEndIso.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  let derived: LaMunicipalElection | null = null;
  if (month === 1) {
    derived = { year: year - 1, season: 'fall' };
  } else if (month >= 5 && month <= 7) {
    derived = { year, season: 'spring' };
  } else if (month >= 11) {
    derived = { year, season: 'fall' };
  }
  if (derived === null || derived.year < minElectionYear) {
    return null;
  }
  return derived;
}

/** Keyed by `${unitKey}|${officeTypeId}` (`mayor`, `city-council`, or `city-officer`). */
export const LA_MUNICIPAL_REGISTER_CYCLES: ReadonlyMap<string, LaMunicipalElection> = new Map([
  ['census:105729|city-council', { year: 2030, season: 'spring' }],
  ['census:105729|mayor', { year: 2030, season: 'spring' }],
  ['census:105732|city-council', { year: 2028, season: 'fall' }],
  ['census:105732|mayor', { year: 2028, season: 'fall' }],
  ['census:105734|city-council', { year: 2028, season: 'fall' }],
  ['census:105734|mayor', { year: 2028, season: 'fall' }],
  ['census:105743|city-council', { year: 2028, season: 'fall' }],
  ['census:105743|mayor', { year: 2028, season: 'fall' }],
  ['census:105744|city-council', { year: 2029, season: 'spring' }],
  ['census:105744|mayor', { year: 2029, season: 'spring' }],
  ['census:105748|city-council', { year: 2028, season: 'fall' }],
  ['census:105748|mayor', { year: 2028, season: 'fall' }],
  ['census:105750|city-council', { year: 2028, season: 'fall' }],
  ['census:105750|mayor', { year: 2028, season: 'fall' }],
  ['census:105751|city-council', { year: 2028, season: 'spring' }],
  ['census:105751|mayor', { year: 2028, season: 'spring' }],
  ['census:105752|city-council', { year: 2027, season: 'spring' }],
  ['census:105752|mayor', { year: 2027, season: 'spring' }],
  ['census:105757|city-council', { year: 2028, season: 'fall' }],
  ['census:105757|mayor', { year: 2028, season: 'fall' }],
  ['census:105767|city-council', { year: 2028, season: 'fall' }],
  ['census:105767|mayor', { year: 2028, season: 'fall' }],
  ['census:105769|city-council', { year: 2028, season: 'spring' }],
  ['census:105769|mayor', { year: 2028, season: 'spring' }],
  ['census:105774|city-council', { year: 2030, season: 'spring' }],
  ['census:105774|mayor', { year: 2030, season: 'spring' }],
  ['census:105779|city-council', { year: 2028, season: 'spring' }],
  ['census:105779|mayor', { year: 2028, season: 'spring' }],
  ['census:105780|mayor', { year: 2029, season: 'spring' }],
  ['census:105788|city-council', { year: 2030, season: 'spring' }],
  ['census:105788|city-officer', { year: 2030, season: 'spring' }],
  ['census:105788|mayor', { year: 2030, season: 'spring' }],
  ['census:105796|city-council', { year: 2030, season: 'spring' }],
  ['census:105796|mayor', { year: 2030, season: 'spring' }],
  ['census:105801|city-council', { year: 2028, season: 'fall' }],
  ['census:105801|mayor', { year: 2028, season: 'fall' }],
  ['census:127804|city-council', { year: 2028, season: 'fall' }],
  ['census:127804|mayor', { year: 2028, season: 'fall' }],
  ['census:127806|city-council', { year: 2028, season: 'fall' }],
  ['census:127806|mayor', { year: 2028, season: 'fall' }],
  ['census:127808|city-council', { year: 2028, season: 'spring' }],
  ['census:127808|mayor', { year: 2028, season: 'spring' }],
  ['census:127809|city-council', { year: 2028, season: 'spring' }],
  ['census:127809|mayor', { year: 2028, season: 'spring' }],
  ['census:127813|city-council', { year: 2029, season: 'spring' }],
  ['census:127813|mayor', { year: 2029, season: 'spring' }],
  ['census:127814|city-council', { year: 2029, season: 'spring' }],
  ['census:127814|mayor', { year: 2029, season: 'spring' }],
  ['census:127819|city-council', { year: 2028, season: 'fall' }],
  ['census:127819|mayor', { year: 2028, season: 'fall' }],
  ['census:127820|city-council', { year: 2028, season: 'spring' }],
  ['census:127820|mayor', { year: 2028, season: 'spring' }],
  ['census:127821|city-council', { year: 2030, season: 'spring' }],
  ['census:127821|mayor', { year: 2030, season: 'spring' }],
  ['census:127824|city-council', { year: 2028, season: 'spring' }],
  ['census:127826|city-council', { year: 2030, season: 'spring' }],
  ['census:127826|mayor', { year: 2030, season: 'spring' }],
  ['census:127827|city-council', { year: 2030, season: 'spring' }],
  ['census:127827|mayor', { year: 2030, season: 'spring' }],
  ['census:127829|city-council', { year: 2028, season: 'fall' }],
  ['census:127829|mayor', { year: 2028, season: 'fall' }],
  ['census:127830|city-council', { year: 2028, season: 'fall' }],
  ['census:127830|mayor', { year: 2028, season: 'fall' }],
  ['census:127831|city-council', { year: 2028, season: 'fall' }],
  ['census:127831|mayor', { year: 2028, season: 'fall' }],
  ['census:127833|city-council', { year: 2027, season: 'spring' }],
  ['census:127833|mayor', { year: 2027, season: 'spring' }],
  ['census:127837|city-council', { year: 2029, season: 'spring' }],
  ['census:127837|mayor', { year: 2029, season: 'spring' }],
  ['census:127839|city-council', { year: 2028, season: 'fall' }],
  ['census:127839|mayor', { year: 2028, season: 'fall' }],
  ['census:127840|city-council', { year: 2028, season: 'spring' }],
  ['census:127840|mayor', { year: 2028, season: 'spring' }],
  ['census:127842|city-council', { year: 2028, season: 'spring' }],
  ['census:127842|mayor', { year: 2028, season: 'spring' }],
  ['census:127846|city-council', { year: 2028, season: 'fall' }],
  ['census:127846|mayor', { year: 2028, season: 'fall' }],
  ['census:127848|city-council', { year: 2028, season: 'fall' }],
  ['census:127848|mayor', { year: 2028, season: 'fall' }],
  ['census:127855|city-council', { year: 2028, season: 'fall' }],
  ['census:127855|mayor', { year: 2028, season: 'fall' }],
  ['census:127856|city-council', { year: 2028, season: 'fall' }],
  ['census:127856|mayor', { year: 2028, season: 'fall' }],
  ['census:127861|city-council', { year: 2028, season: 'fall' }],
  ['census:127861|mayor', { year: 2028, season: 'fall' }],
  ['census:127863|city-council', { year: 2028, season: 'fall' }],
  ['census:127863|mayor', { year: 2028, season: 'fall' }],
  ['census:127864|city-council', { year: 2030, season: 'spring' }],
  ['census:127864|mayor', { year: 2030, season: 'spring' }],
  ['census:127866|city-council', { year: 2030, season: 'spring' }],
  ['census:127866|mayor', { year: 2030, season: 'spring' }],
  ['census:166029|city-council', { year: 2028, season: 'fall' }],
  ['census:166029|mayor', { year: 2028, season: 'fall' }],
  ['census:166031|city-council', { year: 2028, season: 'fall' }],
  ['census:166031|mayor', { year: 2028, season: 'fall' }],
  ['census:166032|city-council', { year: 2028, season: 'fall' }],
  ['census:166032|mayor', { year: 2028, season: 'fall' }],
  ['census:166034|mayor', { year: 2032, season: 'fall' }],
  ['census:166037|city-council', { year: 2028, season: 'fall' }],
  ['census:166037|mayor', { year: 2028, season: 'fall' }],
  ['census:166038|city-council', { year: 2029, season: 'spring' }],
  ['census:166038|mayor', { year: 2029, season: 'spring' }],
  ['census:166042|city-council', { year: 2028, season: 'spring' }],
  ['census:166042|mayor', { year: 2028, season: 'spring' }],
  ['census:166043|city-council', { year: 2028, season: 'fall' }],
  ['census:166043|mayor', { year: 2028, season: 'fall' }],
  ['census:166044|city-council', { year: 2028, season: 'fall' }],
  ['census:166044|mayor', { year: 2028, season: 'fall' }],
  ['census:166045|city-council', { year: 2030, season: 'spring' }],
  ['census:166045|mayor', { year: 2030, season: 'spring' }],
  ['census:166046|city-council', { year: 2028, season: 'spring' }],
  ['census:166046|mayor', { year: 2028, season: 'spring' }],
  ['census:166048|city-council', { year: 2028, season: 'spring' }],
  ['census:166048|mayor', { year: 2028, season: 'spring' }],
  ['census:166049|mayor', { year: 2030, season: 'fall' }],
  ['census:166050|city-council', { year: 2030, season: 'spring' }],
  ['census:166050|mayor', { year: 2030, season: 'spring' }],
  ['census:166051|city-council', { year: 2028, season: 'fall' }],
  ['census:166051|mayor', { year: 2028, season: 'fall' }],
  ['census:166052|city-council', { year: 2030, season: 'spring' }],
  ['census:166052|mayor', { year: 2030, season: 'spring' }],
  ['census:166053|city-council', { year: 2028, season: 'spring' }],
  ['census:166053|mayor', { year: 2028, season: 'spring' }],
  ['census:166056|city-council', { year: 2028, season: 'spring' }],
  ['census:166056|mayor', { year: 2028, season: 'spring' }],
  ['census:166057|city-council', { year: 2028, season: 'spring' }],
  ['census:166057|mayor', { year: 2028, season: 'spring' }],
  ['census:166064|city-council', { year: 2028, season: 'fall' }],
  ['census:166064|mayor', { year: 2028, season: 'fall' }],
  ['census:166066|city-council', { year: 2028, season: 'fall' }],
  ['census:166066|mayor', { year: 2028, season: 'fall' }],
  ['census:166067|city-council', { year: 2028, season: 'fall' }],
  ['census:166067|mayor', { year: 2028, season: 'fall' }],
  ['census:166068|city-council', { year: 2028, season: 'fall' }],
  ['census:166068|mayor', { year: 2028, season: 'fall' }],
  ['census:166069|city-council', { year: 2027, season: 'spring' }],
  ['census:166069|mayor', { year: 2027, season: 'spring' }],
  ['census:166072|city-council', { year: 2029, season: 'spring' }],
  ['census:166072|mayor', { year: 2029, season: 'spring' }],
  ['census:166074|city-council', { year: 2028, season: 'fall' }],
  ['census:166074|mayor', { year: 2028, season: 'fall' }],
  ['census:166076|city-council', { year: 2027, season: 'fall' }],
  ['census:166077|city-council', { year: 2028, season: 'fall' }],
  ['census:166077|mayor', { year: 2028, season: 'fall' }],
  ['census:166082|city-council', { year: 2027, season: 'fall' }],
  ['census:166082|mayor', { year: 2027, season: 'fall' }],
  ['census:166083|mayor', { year: 2028, season: 'fall' }],
  ['census:166084|city-council', { year: 2028, season: 'fall' }],
  ['census:166084|mayor', { year: 2028, season: 'fall' }],
  ['census:166086|city-council', { year: 2028, season: 'fall' }],
  ['census:166086|mayor', { year: 2028, season: 'fall' }],
  ['census:166087|city-council', { year: 2030, season: 'spring' }],
  ['census:166087|mayor', { year: 2030, season: 'spring' }],
  ['census:166090|city-council', { year: 2028, season: 'spring' }],
  ['census:166096|city-council', { year: 2028, season: 'spring' }],
  ['census:166096|mayor', { year: 2028, season: 'spring' }],
  ['census:166098|city-council', { year: 2028, season: 'fall' }],
  ['census:166098|mayor', { year: 2028, season: 'fall' }],
  ['census:166100|city-council', { year: 2029, season: 'spring' }],
  ['census:166100|mayor', { year: 2029, season: 'spring' }],
  ['census:166102|city-council', { year: 2030, season: 'spring' }],
  ['census:166102|mayor', { year: 2030, season: 'spring' }],
  ['census:166106|city-council', { year: 2028, season: 'fall' }],
  ['census:166106|mayor', { year: 2028, season: 'fall' }],
  ['census:166108|city-council', { year: 2030, season: 'spring' }],
  ['census:166108|mayor', { year: 2030, season: 'spring' }],
  ['census:166110|city-council', { year: 2028, season: 'fall' }],
  ['census:166110|mayor', { year: 2028, season: 'fall' }],
  ['census:166111|city-council', { year: 2028, season: 'fall' }],
  ['census:166111|mayor', { year: 2028, season: 'fall' }],
  ['census:166112|city-council', { year: 2028, season: 'fall' }],
  ['census:166112|mayor', { year: 2028, season: 'fall' }],
  ['census:166122|city-council', { year: 2030, season: 'spring' }],
  ['census:166122|mayor', { year: 2030, season: 'spring' }],
  ['census:166123|city-council', { year: 2028, season: 'spring' }],
  ['census:166123|mayor', { year: 2028, season: 'spring' }],
  ['census:166124|city-council', { year: 2028, season: 'fall' }],
  ['census:166124|mayor', { year: 2028, season: 'fall' }],
  ['census:166125|city-council', { year: 2027, season: 'spring' }],
  ['census:166125|mayor', { year: 2027, season: 'spring' }],
  ['census:166126|city-council', { year: 2028, season: 'spring' }],
  ['census:166126|mayor', { year: 2028, season: 'spring' }],
  ['census:166127|city-council', { year: 2028, season: 'spring' }],
  ['census:166127|mayor', { year: 2028, season: 'spring' }],
  ['census:166129|city-council', { year: 2028, season: 'spring' }],
  ['census:166129|mayor', { year: 2028, season: 'spring' }],
  ['census:166131|city-council', { year: 2028, season: 'fall' }],
  ['census:166131|mayor', { year: 2028, season: 'fall' }],
  ['census:166133|city-council', { year: 2028, season: 'fall' }],
  ['census:166133|mayor', { year: 2028, season: 'fall' }],
  ['census:166135|city-council', { year: 2028, season: 'fall' }],
  ['census:166135|mayor', { year: 2028, season: 'fall' }],
  ['census:166137|city-council', { year: 2028, season: 'fall' }],
  ['census:166137|mayor', { year: 2028, season: 'fall' }],
  ['census:166138|city-council', { year: 2028, season: 'fall' }],
  ['census:166138|mayor', { year: 2028, season: 'fall' }],
  ['census:166141|city-council', { year: 2028, season: 'fall' }],
  ['census:166141|mayor', { year: 2028, season: 'fall' }],
  ['census:166144|city-council', { year: 2028, season: 'fall' }],
  ['census:166144|mayor', { year: 2028, season: 'fall' }],
  ['census:166145|city-council', { year: 2028, season: 'fall' }],
  ['census:166145|mayor', { year: 2028, season: 'fall' }],
  ['census:166146|city-council', { year: 2028, season: 'fall' }],
  ['census:166149|city-council', { year: 2028, season: 'fall' }],
  ['census:166149|mayor', { year: 2028, season: 'fall' }],
  ['census:183804|city-council', { year: 2029, season: 'spring' }],
  ['census:183804|mayor', { year: 2029, season: 'spring' }],
  ['census:183808|city-council', { year: 2028, season: 'spring' }],
  ['census:183808|mayor', { year: 2028, season: 'spring' }],
  ['census:185739|city-council', { year: 2030, season: 'spring' }],
  ['census:185739|mayor', { year: 2030, season: 'spring' }],
  ['census:185747|city-council', { year: 2029, season: 'spring' }],
  ['census:185747|mayor', { year: 2029, season: 'spring' }],
  ['census:185752|city-council', { year: 2028, season: 'spring' }],
  ['census:185752|mayor', { year: 2028, season: 'spring' }],
  ['census:185757|city-council', { year: 2028, season: 'fall' }],
  ['census:185757|mayor', { year: 2028, season: 'fall' }],
  ['census:185758|city-council', { year: 2028, season: 'fall' }],
  ['census:185758|mayor', { year: 2028, season: 'fall' }],
  ['census:190391|city-council', { year: 2030, season: 'spring' }],
  ['census:190391|mayor', { year: 2030, season: 'spring' }],
  ['census:190392|city-council', { year: 2028, season: 'fall' }],
  ['census:190392|mayor', { year: 2028, season: 'fall' }],
  ['census:190394|mayor', { year: 2028, season: 'spring' }],
  ['census:190402|city-council', { year: 2028, season: 'fall' }],
  ['census:190402|mayor', { year: 2028, season: 'fall' }],
  ['census:192084|city-council', { year: 2029, season: 'spring' }],
  ['census:192084|mayor', { year: 2029, season: 'spring' }],
  ['census:193417|city-council', { year: 2029, season: 'spring' }],
  ['census:193417|mayor', { year: 2029, season: 'spring' }],
  ['census:193418|city-council', { year: 2030, season: 'spring' }],
  ['census:193418|mayor', { year: 2030, season: 'spring' }],
  ['census:193419|city-council', { year: 2028, season: 'fall' }],
  ['census:193419|mayor', { year: 2028, season: 'fall' }],
  ['census:193420|city-council', { year: 2028, season: 'fall' }],
  ['census:193420|mayor', { year: 2028, season: 'fall' }],
  ['census:193422|city-council', { year: 2030, season: 'spring' }],
  ['census:193422|mayor', { year: 2030, season: 'spring' }],
  ['census:193423|city-council', { year: 2028, season: 'fall' }],
  ['census:193423|mayor', { year: 2028, season: 'fall' }],
  ['census:193426|city-council', { year: 2030, season: 'spring' }],
  ['census:193426|mayor', { year: 2030, season: 'spring' }],
  ['census:193427|city-council', { year: 2030, season: 'spring' }],
  ['census:193427|mayor', { year: 2030, season: 'spring' }],
  ['census:193428|city-council', { year: 2027, season: 'spring' }],
  ['census:193428|mayor', { year: 2027, season: 'spring' }],
  ['census:193429|city-council', { year: 2028, season: 'fall' }],
  ['census:193429|mayor', { year: 2028, season: 'fall' }],
  ['census:193430|city-council', { year: 2030, season: 'spring' }],
  ['census:193430|mayor', { year: 2030, season: 'spring' }],
  ['census:193431|city-council', { year: 2028, season: 'fall' }],
  ['census:193431|mayor', { year: 2028, season: 'fall' }],
  ['census:201860|city-council', { year: 2028, season: 'fall' }],
  ['census:201860|mayor', { year: 2028, season: 'fall' }],
  ['census:204583|city-council', { year: 2029, season: 'spring' }],
  ['census:204583|mayor', { year: 2029, season: 'spring' }],
  ['census:204586|city-council', { year: 2028, season: 'fall' }],
  ['census:204586|mayor', { year: 2028, season: 'fall' }],
  ['census:204587|city-council', { year: 2028, season: 'fall' }],
  ['census:204588|city-council', { year: 2028, season: 'fall' }],
  ['census:204588|mayor', { year: 2028, season: 'fall' }],
  ['census:208186|city-council', { year: 2028, season: 'fall' }],
  ['census:208186|mayor', { year: 2028, season: 'fall' }],
  ['census:208187|city-council', { year: 2028, season: 'fall' }],
  ['census:208187|mayor', { year: 2028, season: 'fall' }],
  ['census:208189|city-council', { year: 2030, season: 'spring' }],
  ['census:208189|mayor', { year: 2030, season: 'spring' }],
  ['census:208191|city-council', { year: 2028, season: 'fall' }],
  ['census:208191|mayor', { year: 2028, season: 'fall' }],
  ['census:208193|city-council', { year: 2028, season: 'spring' }],
  ['census:208193|mayor', { year: 2028, season: 'spring' }],
  ['census:208195|city-council', { year: 2030, season: 'spring' }],
  ['census:208195|mayor', { year: 2030, season: 'spring' }],
  ['census:208196|city-council', { year: 2030, season: 'spring' }],
  ['census:208196|mayor', { year: 2030, season: 'spring' }],
  ['census:208197|mayor', { year: 2028, season: 'fall' }],
  ['census:208198|city-council', { year: 2028, season: 'fall' }],
  ['census:208198|mayor', { year: 2028, season: 'fall' }],
  ['census:212022|city-council', { year: 2028, season: 'fall' }],
  ['census:212022|mayor', { year: 2028, season: 'fall' }],
  ['census:213175|mayor', { year: 2028, season: 'fall' }],
  ['census:217916|mayor', { year: 2027, season: 'spring' }],
  ['census:222209|city-officer', { year: 2030, season: 'fall' }],
  ['census:252760|city-council', { year: 2029, season: 'spring' }],
  ['census:252760|city-officer', { year: 2029, season: 'spring' }],
  ['census:252760|mayor', { year: 2029, season: 'spring' }],
]);

/**
 * Louisiana municipalities authorized or required by La. R.S. 33:381(C) to appoint or abolish
 * their chief of police rather than electing the chief at large under R.S. 33:381(B).
 * Excluded from automatic mayor-cycle inheritance so appointive chiefs are never scheduled.
 */
export const LA_APPOINTED_POLICE_CHIEF_UNITS: ReadonlySet<string> = new Set([
  'census:105728', // Village of Napoleonville — La. R.S. 33:381(C)(3)
  'census:105731', // Village of Castor — La. R.S. 33:381(C)(9)
  'census:105734', // Town of Oil City — La. R.S. 33:381(C)(15)
  'census:105743', // Town of Logansport — La. R.S. 33:381(C)(2)
  'census:105751', // Village of Dry Prong — La. R.S. 33:381(C)(27)
  'census:105790', // Town of Waterproof — La. R.S. 33:381(C)(1)(a)(i)
  'census:105801', // Village of Sikes — La. R.S. 33:381(C)(25)
  'census:127806', // Village of Plaucheville — La. R.S. 33:381(C)(5)
  'census:127819', // Village of Lisbon — La. R.S. 33:381(C)(26)
  'census:127821', // Village of Longstreet — La. R.S. 33:381(C)(21)
  'census:127833', // Town of Jean Lafitte — La. R.S. 33:381(C)(30)
  'census:127839', // Village of Oak Ridge — La. R.S. 33:381(C)(12)
  'census:127844', // Town of Lecompte — La. R.S. 33:381(C)(18)
  'census:127845', // Town of Woodworth — La. R.S. 33:381(C)(24)
  'census:166032', // Town of Simmesport — La. R.S. 33:381(C)(31)
  'census:166034', // Village of Bienville — La. R.S. 33:381(C)(28)
  'census:166037', // Village of Jamestown — La. R.S. 33:381(C)(8)
  'census:166042', // Town of Greenwood — La. R.S. 33:381(C)(22)
  'census:166044', // Village of Rodessa — La. R.S. 33:381(C)(16)
  'census:166051', // Village of South Mansfield — La. R.S. 33:381(C)(14)
  'census:166052', // Town of Stonewall — La. R.S. 33:381(C)(34)
  'census:166056', // Village of Norwood — La. R.S. 33:381(C)(6)
  'census:166066', // Village of Loreauville — La. R.S. 33:381(C)(11)
  'census:166075', // Town of Duson — La. R.S. 33:381(C)(29)
  'census:166081', // City of Grambling — La. R.S. 33:381(C)(23)
  'census:166083', // Village of Port Vincent — La. R.S. 33:381(C)(1)(a)(i)
  'census:166091', // Village of Goldonna — La. R.S. 33:381(C)(32)
  'census:166095', // Town of Sterlington — La. R.S. 33:381(C)
  'census:166096', // Town of Richwood — La. R.S. 33:381(C)(4)
  'census:166100', // Town of Cheneyville — La. R.S. 33:381(C)(19)
  'census:166103', // Village of McNary — La. R.S. 33:381(C)(20)
  'census:166105', // Village of Hall Summit — La. R.S. 33:381(C)(37)
  'census:166109', // Village of Noble — La. R.S. 33:381(C)(35)
  'census:166146', // Village of Shongaloo — La. R.S. 33:381(C)(13)
  'census:193417', // Town of Sorrento — La. R.S. 33:381(C)(33)
  'census:193421', // Village of Grand Cane — La. R.S. 33:381(C)(17)
  'census:193429', // Town of St. Joseph — La. R.S. 33:381(C)(1)(a)(i)
  'census:193431', // Town of St. Francisville — La. R.S. 33:381(C)(7)
  'census:208188', // Village of Moreauville — La. R.S. 33:381(C)(10)
  'census:208200', // Village of Calvin — La. R.S. 33:381(C)(36)
]);

/**
 * Returns the register-verified election for a Louisiana municipal office, or null if held.
 * Under La. R.S. 33:381(B) and 33:383, an elected municipal chief of police votes with the
 * municipality's mayor, except in municipalities listed as appointive under R.S. 33:381(C).
 */
export function laMunicipalRegisterSchedule(office: OfficeRef): LaMunicipalElection | null {
  if (office.jurisdictionKey == null) {
    return null;
  }
  const direct = LA_MUNICIPAL_REGISTER_CYCLES.get(
    `${office.jurisdictionKey}|${office.officeTypeId}`,
  );
  if (office.templateKey === 'municipal-chief-of-police') {
    if (LA_APPOINTED_POLICE_CHIEF_UNITS.has(office.jurisdictionKey)) {
      return null;
    }
    return direct ?? LA_MUNICIPAL_REGISTER_CYCLES.get(`${office.jurisdictionKey}|mayor`) ?? null;
  }
  return direct ?? null;
}
