// The Virginia election archive uses district_name for the whole independent
// city or House district. A sole reporting locality is not a legislative seat.
import type { ParseContext } from '../../../filings/types.ts';
import type { ResolvedResultContest, ResultContestSource } from '../contest.ts';
import type { ContestTally } from '../types.ts';
import { bindSingleGeneral, bindWholePlace, singleSeatVotes } from '../whole-place.ts';

// Va. Code § 24.2-217. Counties and shared city/county offices have another
// cycle. A clerk of the circuit court is not on the four-year schedule.
const cityOfficials = new Map([
  ['Commissioner of the Revenue', 'county-assessor'],
  ['Treasurer', 'county-treasurer'],
  ['Sheriff', 'sheriff'],
  ["Commonwealth's Attorney", 'district-attorney'],
]);

/** Leave other families and dates to the existing statewide filing rules. */
export function resolveVaGeneral(
  tally: ContestTally,
  date: string,
  parse: ParseContext,
  source: ResultContestSource,
): ResolvedResultContest | null | undefined {
  const house = tally.contestName === 'State Representative';
  const officeType = cityOfficials.get(tally.contestName);
  if (date !== '2025-11-04' || (!house && !officeType)) return undefined;
  const label = tally.districtText;
  if (
    source.id !== 'va-results' ||
    source.severalPerDate === true ||
    (source.resolver !== undefined &&
      source.resolver !== 'filing_map' &&
      source.resolver !== 'inventory') ||
    parse.state !== 'VA' ||
    !parse.today ||
    date > parse.today ||
    tally.electionLabel !== 'General' ||
    tally.partyText !== null ||
    tally.magnitude !== 1 ||
    !label
  )
    return null;
  if (officeType) {
    const place = /^([^/]+) City$/u.exec(label)?.[1];
    if (!place || (tally.jurisdictionText !== null && tally.jurisdictionText !== label)) {
      return null;
    }
    return bindWholePlace(tally, date, parse, {
      state: 'VA',
      place,
      officeType,
      title: place + ' city ' + tally.contestName,
    });
  }
  // Virginia Constitution art. IV, § 3. The 2025 archive names the office
  // State Representative, the office register calls it Delegate.
  if (!/^(?:[1-9]\d?|100)$/u.test(label) || !singleSeatVotes(tally)) return null;
  const reporting = tally.jurisdictionText;
  if (reporting !== null) {
    const city = reporting.endsWith(' City');
    if (!city && !reporting.endsWith(' County')) return null;
    const name = city ? reporting.slice(0, -5) + ' city' : reporting;
    if (
      parse.jurisdictions.filter((j) => j.kind === (city ? 'city' : 'county') && j.name === name)
        .length !== 1
    )
      return null;
  }
  const district = 'tiger:sldl:51' + label.padStart(3, '0');
  const areas = parse.districts.filter((d) => d.key === district);
  if (
    areas.length !== 1 ||
    areas[0]?.jurisdictionKey !== 'state:VA' ||
    areas[0].name !== 'State House District ' + label
  )
    return null;
  const seats = parse.offices.filter(
    (o) => o.districtKey === district && o.officeTypeId === 'state-house',
  );
  const [seat] = seats;
  if (
    seats.length !== 1 ||
    !seat?.slug ||
    seat.jurisdictionKey !== 'state:VA' ||
    seat.placeholder ||
    seat.title !== 'Delegate, District ' + label ||
    seat.seats !== 1 ||
    parse.offices.filter((o) => o.slug === seat.slug).length !== 1
  )
    return null;
  return bindSingleGeneral(seat.slug, date, parse);
}
