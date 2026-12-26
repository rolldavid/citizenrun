// Where a state says where to vote (L-voting-page). For the API alone: off the app's entry.

/**
 * The official page of each state, as data/voting-pages.yaml lists them. A state whose page could not be
 * confirmed is not here, and its offices get no link. To add, change or drop one, change both.
 */
export const VOTING_PAGES: Readonly<Partial<Record<string, string>>> = {
  AK: 'https://www.elections.alaska.gov/election-polls/',
  AL: 'https://myinfo.alabamavotes.gov/voterview',
  AR: 'https://www.sos.arkansas.gov/elections/voter-information',
  AZ: 'https://azsos.gov/elections/voters',
  CA: 'https://www.sos.ca.gov/elections/polling-place',
  CO: 'https://www.coloradosos.gov/pubs/elections/FAQs/ElectionDay.html',
  CT: 'https://portal.ct.gov/sots/election-services/voter-information/where-and-how-do-i-vote',
  DC: 'https://www.dcboe.org/voters/find-out-where-to-vote/vote-center-locator-tool',
  DE: 'https://elections.delaware.gov/voter/waystovote.html',
  FL: 'https://dos.fl.gov/elections/for-voters/check-your-voter-status-and-polling-place/voter-precinct-lookup/',
  GA: 'https://georgia.gov/vote-in-person-election-day',
  HI: 'https://elections.hawaii.gov/voter-service-centers-and-places-of-deposit/',
  IA: 'https://apps.sos.iowa.gov/elections/voterreg/pollingplace/search.aspx',
  ID: 'https://voteidaho.gov/casting-your-ballot/',
  IL: 'https://ova.elections.il.gov/PollingPlaceLookup.aspx',
  IN: 'https://indianavoters.in.gov/',
  KS: 'https://sos.ks.gov/elections/voter-information.html',
  KY: 'https://elect.ky.gov/Voters/Pages/Polling-Locations.aspx',
  LA: 'https://www.sos.la.gov/elections-voting/polling-locations',
  MA: 'https://www.sec.state.ma.us/WhereDoIVoteMA/WhereDoIVote',
  MD: 'https://elections.maryland.gov/voting/where.html',
  ME: 'https://www.maine.gov/portal/government/edemocracy/voter_lookup.php',
  MI: 'https://www.michigan.gov/sos/elections/voting/vote-on-election-day',
  MN: 'https://pollfinder.sos.mn.gov/',
  MO: 'https://www.sos.mo.gov/elections/goVoteMissouri/howtovote',
  MS: 'https://myelectionday.sos.state.ms.us/VoterOutreach/Pages/VOSearch.aspx',
  MT: 'https://votemt.gov/',
  NC: 'https://www.ncsbe.gov/voting/vote-person-election-day',
  ND: 'https://www.sos.nd.gov/elections/voter/voting-north-dakota/where-do-i-vote',
  NE: 'https://www.votercheck.necvr.ne.gov/voterview',
  NH: 'https://www.sos.nh.gov/elections/voters',
  NJ: 'https://www.nj.gov/state/elections/vote-polling-location.shtml',
  NM: 'https://www.sos.nm.gov/voting-and-elections/',
  NY: 'https://elections.ny.gov/ways-vote',
  OH: 'https://www.ohiosos.gov/elections',
  OK: 'https://oklahoma.gov/elections/voters/how-to-vote.html',
  OR: 'https://sos.oregon.gov/elections/pages/drop-box-locator.aspx',
  PA: 'https://www.pa.gov/services/vote/find-your-local-polling-place',
  RI: 'https://vote.sos.ri.gov/',
  SC: 'https://scvotes.gov/voters/how-to-vote/',
  SD: 'https://sdsos.gov/elections-voting/voting/default.aspx',
  TN: 'https://web.go-vote-tn.elections.tn.gov/',
  TX: 'https://www.votetexas.gov/voting/where.html',
  UT: 'https://votesearch.utah.gov/voter-search/search/search-by-address/how-and-where-can-i-vote',
  VA: 'https://www.elections.virginia.gov/casting-a-ballot/in-person-voting/',
  VT: 'https://sos.vermont.gov/elections/voters/polling-places/',
  WA: 'https://www.sos.wa.gov/elections/voters/voter-registration/drop-box-and-voting-center-locations',
  WI: 'https://myvote.wi.gov/en-us/Find-My-Polling-Place',
  WV: 'https://apps.sos.wv.gov/Elections/Voter/FindMyPollingPlace',
};

/**
 * The offices whose vote no state page tells of: the members of a cooperative, of a party or of a
 * pension fund choose them, or a party's own rules say where; and the boards of special districts,
 * which run their own votes.
 */
const OWN_VOTE: ReadonlySet<string> = new Set([
  'coop-board',
  'fire-district-board',
  'hospital-district-board',
  'party-committee',
  'party-precinct-committee',
  'pension-board',
  'public-power-board',
  'soil-water-conservation-board',
  'special-district-other',
  'transit-board',
  'water-district-board',
]);

const CITY_OFFICES = ['mayor', 'city-council', 'city-officer'] as const;
/** What a New England town elects, by the kinds of office that hold them. */
const TOWN_OFFICES = [
  'township-board',
  'township-officer',
  'city-council',
  'city-officer',
  'school-board',
] as const;

/**
 * The offices whose vote a state's page does not tell of, as data/voting-pages.yaml lists
 * them: in `not_for` with the sentence of the official page that says so, or in `not_confirmed`. One kind of office may
 * stand for several bodies (a city's council, a village's): where one of them may vote on a day of its
 * own, none has a link.
 */
export const VOTING_PAGES_NOT_FOR: Readonly<Partial<Record<string, readonly string[]>>> = {
  AK: [...CITY_OFFICES, 'school-board'],
  CO: CITY_OFFICES,
  DE: ['school-board'],
  HI: ['city-officer'],
  MA: TOWN_OFFICES,
  MD: CITY_OFFICES,
  ME: TOWN_OFFICES,
  MN: ['township-board', 'township-officer'],
  MT: ['school-board'],
  NM: CITY_OFFICES,
  NY: [...CITY_OFFICES, 'school-board'],
  SD: ['school-board', ...CITY_OFFICES, 'township-board', 'township-officer'],
  TX: [...CITY_OFFICES, 'school-board', 'community-college-board'],
  WV: CITY_OFFICES,
};

/**
 * The official page of the office's state that says where to vote. Null for a national office, for one
 * whose vote that page does not tell of, once its government has ended, and for a state with no
 * confirmed page.
 */
export function votingPageOf(office: {
  readonly state: string;
  readonly officeTypeId: string;
  readonly endedOn: string | null;
}): string | null {
  const { state, officeTypeId } = office;
  if (
    office.endedOn !== null ||
    OWN_VOTE.has(officeTypeId) ||
    !Object.hasOwn(VOTING_PAGES, state) ||
    (Object.hasOwn(VOTING_PAGES_NOT_FOR, state) &&
      VOTING_PAGES_NOT_FOR[state]?.includes(officeTypeId) === true)
  ) {
    return null;
  }
  return VOTING_PAGES[state] ?? null;
}
