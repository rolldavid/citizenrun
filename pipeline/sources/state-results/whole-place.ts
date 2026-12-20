// Whole-place returns can outlive the election calendar. Require the reporting
// place, current geographic office and one-seat title to agree independently.
import type { ParseContext } from '../../filings/types.ts';
import type { ResolvedResultContest } from './contest.ts';
import type { ContestTally } from './types.ts';

type PlaceRace = {
  state: 'CT' | 'ND';
  place: string;
  officeType: string;
  title: string;
};

/** Call only after the source-specific rule establishes a regular general ballot. */
export function bindWholePlace(
  tally: ContestTally,
  date: string,
  parse: ParseContext,
  race: PlaceRace,
): ResolvedResultContest | null {
  const { state, place, officeType, title } = race;
  if (
    parse.state !== state ||
    !parse.today ||
    date > parse.today ||
    tally.partyText !== null ||
    (tally.magnitude !== null && tally.magnitude !== 1) ||
    !tally.candidates.some((c) => !c.writeIn && c.votes > 0) ||
    !place ||
    place.trim() !== place
  )
    return null;

  // An aggregate write-in line is not an individual candidate. Hold the
  // contest if those votes could change the leader or the margin.
  const votes = tally.candidates.map((c) => c.votes).sort((a, b) => b - a);
  if (
    !Number.isSafeInteger(tally.writeInTotal) ||
    tally.writeInTotal < 0 ||
    votes.some((n) => !Number.isSafeInteger(n) || n < 0) ||
    (tally.writeInTotal > 0 && tally.writeInTotal >= (votes[1] ?? votes[0] ?? 0))
  )
    return null;

  const town = state === 'CT';
  const kind = town ? 'township' : 'city';
  const name = place + (town ? ' town' : ' city');
  const places = parse.jurisdictions.filter(
    (j) =>
      (j.kind === kind || (town && j.kind === 'city')) &&
      j.name.replace(/ (town|city|borough)(?: \(balance\))?$/iu, '').toLowerCase() ===
        place.toLowerCase(),
  );
  const [unit] = places;
  if (
    !unit ||
    places.length !== 1 ||
    unit.kind !== kind ||
    unit.name !== name ||
    !/^census:\d{6}$/u.test(unit.key) ||
    parse.jurisdictions.filter((j) => j.key === unit.key).length !== 1
  )
    return null;
  const layer = town ? /^tiger:cousub:09\d{8}$/u : /^tiger:place:38\d{5}$/u;
  const areas = parse.districts.filter((d) => d.jurisdictionKey === unit.key && layer.test(d.key));
  const [area] = areas;
  if (
    !area ||
    areas.length !== 1 ||
    area.name !== name ||
    parse.districts.filter((d) => d.key === area.key).length !== 1
  )
    return null;
  const matches = parse.offices.filter(
    (o) =>
      o.jurisdictionKey === unit.key &&
      (o.title === title || (officeType === 'mayor' && o.officeTypeId === officeType)),
  );
  const [office] = matches;
  if (
    !office?.slug ||
    matches.length !== 1 ||
    office.title !== title ||
    office.officeTypeId !== officeType ||
    office.districtKey !== area.key ||
    office.seats !== 1 ||
    office.placeholder ||
    parse.offices.filter((o) => o.slug === office.slug).length !== 1
  )
    return null;
  const calendar = parse.elections.filter((e) => e.officeSlug === office.slug && e.date === date);
  const [election] = calendar;
  if (
    calendar.length > 1 ||
    (election && (election.kind !== 'general' || election.party !== null || !election.key))
  )
    return null;
  return {
    officeSlug: office.slug,
    kind: 'general',
    party: null,
    electionKey: election?.key ?? null,
  };
}

// In ND's All Contests files, Primary describes the statewide event. The regular
// city election is decided on that day (NDCC §§ 40-21-02, 40-21-06). Limit
// the exception to the reviewed nonpartisan, single-vote mayoral ballots.
const mayorDates = new Set(['2018-06-12', '2020-06-09', '2022-06-14', '2024-06-11']);

export function resolveNdMayor(
  tally: ContestTally,
  date: string,
  parse: ParseContext,
): ResolvedResultContest | null {
  const place = tally.jurisdictionText;
  if (
    !place ||
    tally.contestName !== 'Mayor' ||
    !mayorDates.has(date) ||
    tally.electionLabel !== 'Primary' ||
    tally.districtText !== null ||
    tally.magnitude !== 1 ||
    tally.candidates.some((c) => c.partyText !== 'NON' || c.writeIn)
  )
    return null;
  return bindWholePlace(tally, date, parse, {
    state: 'ND',
    place,
    officeType: 'mayor',
    title: place + ' city Mayor',
  });
}
