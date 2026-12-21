// PIPE-records-openstates step 3 (D-730): which Open States jurisdictions are read, the state code
// each gives, and which of a state's organizations are its chambers. Every reader of the dump's
// jurisdiction and organization rows asks this module; none tests a state code itself (INV-76).
//
// A jurisdiction is read in one of two forms, `ocd-jurisdiction/country:us/state:<st>/government`
// or `ocd-jurisdiction/country:us/district:<st>/government`. Which form a code takes is the kind of
// place it is in the pipeline's list of states (a state, or the District of Columbia); a code the
// list does not hold, as a fixture's, takes the state form.
import { PIPELINE_STATES } from '../lib/states.ts';

const JURISDICTION_ID = /^ocd-jurisdiction\/country:us\/(state|district):([a-z]{2})\/government$/;

/** The codes of the pipeline's list whose place is a district, not a state. */
const DISTRICT_CODES: ReadonlySet<string> = new Set(
  PIPELINE_STATES.filter((row) => row.name.startsWith('District of ')).map((row) => row.code),
);

/** The state code of an Open States jurisdiction id, or null when the id is of neither form step 3 reads. */
export function jurisdictionState(id: string): string | null {
  const match = JURISDICTION_ID.exec(id);
  const st = match?.[2];
  if (st === undefined) return null;
  const code = st.toUpperCase();
  return stateJurisdictionId(code) === id ? code : null;
}

/** The jurisdiction id of a state code (the inverse; 'DC' gives the district form). */
export function stateJurisdictionId(code: string): string {
  const division = DISTRICT_CODES.has(code.toUpperCase()) ? 'district' : 'state';
  return `ocd-jurisdiction/country:us/${division}:${code.toLowerCase()}/government`;
}

/** The body key of a chamber organization, or null when the organization is not a chamber read for the state. */
export function chamberBodyKey(
  state: string,
  classification: string,
  opts: { readonly registered: ReadonlySet<string> | 'any' },
): string | null {
  const st = state.toLowerCase();
  switch (classification) {
    case 'lower':
      return `${st}-house`;
    case 'upper':
      return `${st}-senate`;
    case 'legislature': {
      const key = `${st}-legislature`;
      return opts.registered === 'any' || opts.registered.has(key) ? key : null;
    }
    default:
      return null;
  }
}
