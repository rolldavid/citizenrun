// California's results contest map (PIPE-results-state): the Secretary of State's certified
// Statement of Vote (`ca-sos-results`) placed on the state's offices through the California filing
// contest map. Districted contests (Congress, State Senate, State Assembly, Board of Equalization)
// require post-2021 redistricting dates (`>= 2022-01-01`). Recall ballots (`2021-09-14`) and
// partial/unexpired or numbered Senate suffixes (`US Senate - 2`, `US Senate - 3 Partial/Unexpired Term`)
// are left unplaced.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/ca-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

/** Districted California offices whose boundaries changed with the 2021 redistricting plan. */
const DISTRICTED =
  /^(?:united states representative|state senate|state assembly member|board of equalization member),? district \d{1,3}$/u;

/** Normalises Statement of Vote heading variants into the forms `ca-sos/contest-map` reads. */
function canonicalHeading(text: string): string {
  const house =
    /^(?:u\.?s\.? representative|united states representative),? district (\d{1,3})$/u.exec(text);
  if (house?.[1] !== undefined) return `United States Representative District ${house[1]}`;
  const senate = /^state senat(?:or|e),? district (\d{1,3})$/u.exec(text);
  if (senate?.[1] !== undefined) return `State Senate District ${senate[1]}`;
  const assembly =
    /^(?:member of the (?:state )?assembly|state assembly(?: member)?|assembly(?: member)?),? district (\d{1,3})$/u.exec(
      text,
    );
  if (assembly?.[1] !== undefined) return `State Assembly Member District ${assembly[1]}`;
  const boe =
    /^(?:member,? )?(?:state )?board of equalization(?: member)?,? district (\d{1,3})$/u.exec(text);
  if (boe?.[1] !== undefined) return `Board of Equalization Member District ${boe[1]}`;
  if (text === 'state controller') return 'Controller';
  if (text === 'state treasurer') return 'Treasurer';
  if (text === 'state superintendent of public instruction') {
    return 'Superintendent of Public Instruction';
  }
  if (text === 'u.s. senator' || text === 'us senator') return 'United States Senator';
  return text;
}

/** The slug of the one California office a Statement of Vote contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'CA' || row.district_text !== null || row.election_date === '2021-09-14') {
    return null;
  }
  const canonical = canonicalHeading(normaliseOfficeText(row.office_text));
  const text = normaliseOfficeText(canonical);
  if (DISTRICTED.test(text) && row.election_date < '2022-01-01') {
    return null;
  }
  const rewritten =
    canonical === normaliseOfficeText(row.office_text) ? row : { ...row, office_text: canonical };
  const placed = resolveFilingOffice(rewritten, parse);
  if (placed !== null || text !== 'united states senator') {
    return placed;
  }
  return senateSeatOfYear(rewritten, parse);
}
