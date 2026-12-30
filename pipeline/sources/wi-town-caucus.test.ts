import { describe, expect, it } from 'vitest';
import {
  AMBIGUOUS_WI_TOWN_NAMES,
  disambiguateWisconsinUnit,
  extractWisconsinCaucusCalendarEntries,
  extractWisconsinCaucusMinutes,
  extractWisconsinCaucusNotice,
  extractWisconsinTownSpringResults,
  isWithinWisconsinCaucusWindow,
  reconcileCaucusNomineesWithCountyList,
  wiCaucusCheckAction,
  wiCaucusMonitoringWindows,
  wiSpringElectionDate,
  wiTownTermStartDate,
} from './wi-town-caucus.ts';

describe('Wisconsin town and village caucus schedule windows', () => {
  it('computes the Jan 2–21 caucus window, April 6 spring vote, and statutory seating dates for 2027', () => {
    expect(wiSpringElectionDate(2027)).toBe('2027-04-06');
    expect(wiTownTermStartDate(2027, 'town-board')).toBe('2027-04-20');
    expect(wiTownTermStartDate(2027, 'town-clerk')).toBe('2027-04-20');
    expect(wiTownTermStartDate(2027, 'town-treasurer')).toBe('2027-04-20');
    expect(wiTownTermStartDate(2027, 'village-president')).toBe('2027-04-20');
    expect(wiTownTermStartDate(2027, 'village-trustee')).toBe('2027-04-20');
    expect(wiTownTermStartDate(2027, 'village-clerk')).toBe('2027-05-01');
    expect(wiTownTermStartDate(2027, 'assessor')).toBe('2027-06-01');

    expect(wiCaucusMonitoringWindows(2027)).toEqual({
      electionYear: 2027,
      opensOn: '2027-01-02',
      closesOn: '2027-01-21',
      springElectionDate: '2027-04-06',
      noticeCheckOpensOn: '2026-12-28',
      noticeCheckClosesOn: '2027-01-21',
      minutesCheckClosesOn: '2027-01-28',
      aprilResultsOpensOn: '2027-04-07',
      aprilResultsClosesOn: '2027-04-20',
    });

    expect(isWithinWisconsinCaucusWindow('2027-01-01')).toBe(false);
    expect(isWithinWisconsinCaucusWindow('2027-01-02')).toBe(true);
    expect(isWithinWisconsinCaucusWindow('2027-01-16')).toBe(true);
    expect(isWithinWisconsinCaucusWindow('2027-01-21')).toBe(true);
    expect(isWithinWisconsinCaucusWindow('2027-01-22')).toBe(false);
  });

  it('disambiguates multi-county Wisconsin towns and separates towns from same-named cities', () => {
    expect(AMBIGUOUS_WI_TOWN_NAMES.has('herman')).toBe(true);
    expect(AMBIGUOUS_WI_TOWN_NAMES.has('richmond')).toBe(true);
    expect(AMBIGUOUS_WI_TOWN_NAMES.has('westfield')).toBe(true);
    expect(AMBIGUOUS_WI_TOWN_NAMES.has('utica')).toBe(true);

    const ambiguousHerman = disambiguateWisconsinUnit({ kind: 'town', name: 'Town of Herman' });
    expect(ambiguousHerman.ambiguousWithoutCounty).toBe(true);
    expect(ambiguousHerman.unitKey).toBeNull();

    const dodgeHerman = disambiguateWisconsinUnit({
      kind: 'town',
      name: 'Town of Herman',
      county: 'Dodge County',
    });
    expect(dodgeHerman).toEqual({
      kind: 'town',
      name: 'Herman',
      county: 'Dodge',
      ambiguousWithoutCounty: false,
      unitKey: 'wi:town:herman:dodge',
    });

    const townStCroix = disambiguateWisconsinUnit({
      kind: 'town',
      name: 'Town of St. Croix Falls',
      county: 'Polk',
    });
    expect(townStCroix.kind).toBe('town');
    expect(townStCroix.unitKey).toBe('wi:town:st-croix-falls:polk');
  });
});

describe('extractWisconsinCaucusNotice', () => {
  it('parses a 2027 town caucus notice with date, time, hall location, and listed offices', () => {
    const html = `
      <html><body>
        <h1>Notice of Town Caucus - Town of Mentor, Clark County, Wisconsin</h1>
        <p>NOTICE IS HEREBY GIVEN that the Town of Mentor 2027 Town Caucus will be held on
        Saturday, January 16, 2027 at 10:00 a.m. at the Mentor Town Hall.</p>
        <p>Offices to be nominated for the April 6, 2027 Spring Election:</p>
        <ul>
          <li>Town Board Chairperson</li>
          <li>Town Supervisor 1</li>
          <li>Town Supervisor 2</li>
          <li>Town Clerk</li>
          <li>Town Treasurer</li>
        </ul>
      </body></html>
    `;
    const result = extractWisconsinCaucusNotice({
      text: html,
      url: 'https://townofmentorwi.gov/caucus-meeting-jan-16-at-10am/',
      targetYear: 2027,
    });
    expect(result.status).toBe('found');
    expect(result.guidance).toBeNull();
    expect(result.forTargetYear).toBe(true);
    expect(result.inStatutoryWindow).toBe(true);
    expect(result.caucusDate).toBe('2027-01-16');
    expect(result.caucusTime).toBe('10:00');
    expect(result.location).toBe('Mentor Town Hall');
    expect(result.unit?.unitKey).toBe('wi:town:mentor:clark');
    expect(result.officesUp).toEqual([
      'Town Board Chairperson',
      'Town Supervisor 1',
      'Town Supervisor 2',
      'Town Clerk',
      'Town Treasurer',
    ]);
  });

  it('flags ambiguous multi-county town notices when no county is given and excludes county supervisors', () => {
    const notice = `
      NOTICE OF TOWN CAUCUS
      Town of Herman
      The town caucus will be held on January 11, 2027 at 6:00 PM at the Herman Town Hall.
      Offices up for nomination:
      - Town Chairperson
      - Town Supervisor 1
      - County Board Supervisor District 4
    `;
    const result = extractWisconsinCaucusNotice({
      text: notice,
      url: 'https://townofherman-wi.gov/news-and-notices/notice-of-town-caucus/',
      targetYear: 2027,
    });
    expect(result.status).toBe('found');
    expect(result.caucusDate).toBe('2027-01-11');
    expect(result.caucusTime).toBe('18:00');
    expect(result.unit?.ambiguousWithoutCounty).toBe(true);
    expect(result.unit?.unitKey).toBeNull();
    expect(result.excludedCountySupervisors).toBe(1);
    expect(result.officesUp).toEqual(['Town Board Chairperson', 'Town Supervisor 1']);
  });

  it('rejects stale 2026 caucus notices and undated pages with ask_clerk guidance', () => {
    const stale2026 = `
      Town of St. Croix Falls, Polk County
      Town Caucus will be held on January 21, 2026 at 7:00 p.m. at the Town Hall.
      Offices: Town Supervisor 1, Town Supervisor 2.
    `;
    const stale = extractWisconsinCaucusNotice({
      text: stale2026,
      url: 'https://townofstcroixfallswi.gov/2026-town-caucus/',
      targetYear: 2027,
    });
    expect(stale.status).toBe('stale_year');
    expect(stale.forTargetYear).toBe(false);
    expect(stale.caucusDate).toBe('2026-01-21');
    expect(stale.officesUp).toEqual([]);
    expect(stale.guidance).toBe('Ask the municipal clerk');

    const undatedRecurring = `
      Town of Westfield, Sauk County
      Annual Town Caucus — held each January at the Town Hall. Check back for this year's date.
    `;
    const undated = extractWisconsinCaucusNotice({
      text: undatedRecurring,
      url: 'https://townofwestfieldsaukwi.gov/',
      targetYear: 2027,
    });
    expect(undated.status).toBe('ask_clerk');
    expect(undated.caucusDate).toBeNull();
    expect(undated.guidance).toBe('Ask the municipal clerk');
  });

  it('strips phone numbers, emails, and residential street addresses from notice locations', () => {
    const text = `
      Town of Richmond, St. Croix County
      2027 Town Caucus held on January 14, 2027 at 6:00 p.m.
      Location: Richmond Town Hall, 1428 100th St, call 715-555-0199 or clerk@richmond.example.test
      Offices: Town Chairperson, Town Clerk.
    `;
    const result = extractWisconsinCaucusNotice({
      text,
      url: 'https://townofrichmondwi.gov/news-and-notices/town-of-richmond-notice-of-caucus-3/',
      targetYear: 2027,
    });
    expect(result.status).toBe('found');
    expect(result.location).toBe('Richmond Town Hall');
    expect(result.location).not.toMatch(/555-0199|@|1428/);
  });
});

describe('extractWisconsinCaucusMinutes', () => {
  it('treats every caucus nominee as a filed spring candidate, never elected, and marks sole nominees', () => {
    const minutes = `
      TOWN OF ST. CROIX FALLS, POLK COUNTY
      2027 TOWN CAUCUS MINUTES
      January 20, 2027 - 7:00 PM

      Town Board Chairperson: Jordan Fixture
      Town Supervisor 1: Alex Fixture, Casey Fixture
      Town Clerk: Morgan Fixture (nominated)
      County Board Supervisor: Sam Fixture
      Town Treasurer: Riley Fixture clerk@example.test
    `;
    const parsed = extractWisconsinCaucusMinutes({
      text: minutes,
      url: 'https://townofstcroixfallswi.gov/resolution-26-30-2027-caucus/',
      targetYear: 2027,
    });
    expect(parsed.status).toBe('found');
    expect(parsed.caucusDate).toBe('2027-01-20');
    expect(parsed.inStatutoryWindow).toBe(true);
    expect(parsed.excludedCountySupervisors).toBe(1);
    expect(parsed.rejectedPiiCount).toBe(1);
    expect(parsed.nominees).toEqual([
      {
        office: 'Town Board Chairperson',
        officeKind: 'town-board',
        name: 'Jordan Fixture',
        role: 'candidate',
        status: 'filed',
        elected: false,
        soleNominee: true,
        ballotDisplay: 'the only name on the ballot',
        springElectionDate: '2027-04-06',
        earliestSeatingDate: '2027-04-20',
      },
      {
        office: 'Town Supervisor 1',
        officeKind: 'town-board',
        name: 'Alex Fixture',
        role: 'candidate',
        status: 'filed',
        elected: false,
        soleNominee: false,
        ballotDisplay: 'contested_on_ballot',
        springElectionDate: '2027-04-06',
        earliestSeatingDate: '2027-04-20',
      },
      {
        office: 'Town Supervisor 1',
        officeKind: 'town-board',
        name: 'Casey Fixture',
        role: 'candidate',
        status: 'filed',
        elected: false,
        soleNominee: false,
        ballotDisplay: 'contested_on_ballot',
        springElectionDate: '2027-04-06',
        earliestSeatingDate: '2027-04-20',
      },
      {
        office: 'Town Clerk',
        officeKind: 'town-clerk',
        name: 'Morgan Fixture',
        role: 'candidate',
        status: 'filed',
        elected: false,
        soleNominee: true,
        ballotDisplay: 'the only name on the ballot',
        springElectionDate: '2027-04-06',
        earliestSeatingDate: '2027-04-20',
      },
    ]);
  });

  it('refuses to attribute minutes for a multi-county town when county is missing and rejects stale years', () => {
    const ambiguous = extractWisconsinCaucusMinutes({
      text: `
        Town of Herman Caucus Minutes
        January 11, 2027
        Town Board Chairperson: Jordan Fixture
      `,
      url: 'https://townofherman-wi.gov/caucus-minutes/',
      targetYear: 2027,
    });
    expect(ambiguous.status).toBe('no_nominees');
    expect(ambiguous.unit?.ambiguousWithoutCounty).toBe(true);
    expect(ambiguous.nominees).toEqual([]);

    const stale = extractWisconsinCaucusMinutes({
      text: `
        Town of Pleasant Springs, Dane County
        Caucus Minutes 01/15/2026
        Jordan Fixture was nominated for Town Supervisor 1
      `,
      url: 'https://tn.pleasantsprings.wi.gov/images/uploads/files/01%2015%2026.pdf',
      targetYear: 2027,
    });
    expect(stale.status).toBe('stale_year');
    expect(stale.nominees).toEqual([]);
  });
});

describe('extractWisconsinTownSpringResults and monitoring cadence', () => {
  it('holds canvassed April winners until the third Tuesday of April and never empties seats on blank pages', () => {
    const resultsText = `
      Town of Mentor, Clark County
      Official Election Results - April 6, 2027 Spring Election
      Board of Canvassers Certified Canvass

      Town Board Chairperson
      Jordan Fixture - 142 votes
      Taylor Fixture - 88 votes

      Town Clerk
      Morgan Fixture - 195 votes
    `;
    const onElectionNight = extractWisconsinTownSpringResults({
      text: resultsText,
      url: 'https://townofmentorwi.gov/spring-election-results-2027/',
      targetYear: 2027,
      checkedOn: '2027-04-06',
    });
    expect(onElectionNight.isCanvassed).toBe(true);
    expect(onElectionNight.results.every((r) => !r.seatNow)).toBe(true);

    const onTermStart = extractWisconsinTownSpringResults({
      text: resultsText,
      url: 'https://townofmentorwi.gov/spring-election-results-2027/',
      targetYear: 2027,
      checkedOn: '2027-04-20',
    });
    expect(
      onTermStart.results
        .filter((r) => r.winner)
        .map((r) => [r.office, r.candidateName, r.seatNow, r.termStartDate]),
    ).toEqual([
      ['Town Board Chairperson', 'Jordan Fixture', true, '2027-04-20'],
      ['Town Clerk', 'Morgan Fixture', true, '2027-04-20'],
    ]);

    const countyWithoutTownContests = extractWisconsinTownSpringResults({
      text: 'Buffalo County Official Spring Election Results\nState Superintendent: Alex Fixture - 2100\nCircuit Court Judge: Sam Fixture - 1950',
      url: 'https://www.buffalocountywi.gov/wp-content/uploads/April-Website-Results-Report-Official-2027.pdf',
      targetYear: 2027,
      checkedOn: '2027-04-13',
    });
    expect(countyWithoutTownContests.results).toEqual([]);
    expect(countyWithoutTownContests.emptyPageAction).toBe('keep_incumbent');
    expect(countyWithoutTownContests.fallbackToTownSite).toBe(true);
  });

  it('drives the Dec 28–Jan 21 daily notice check, Jan 2–28 minutes check, and Apr 7–20 results check', () => {
    expect(
      wiCaucusCheckAction({
        today: '2026-12-28',
        targetYear: 2027,
        hasCaucusNotice: false,
        hasCaucusMinutes: false,
        hasAprilResult: false,
        countyResultHasTownContests: false,
      }),
    ).toEqual({
      action: 'check_caucus_notice_daily',
      cadence: 'daily',
      fallbackGuidance: 'Ask the municipal clerk',
    });

    expect(
      wiCaucusCheckAction({
        today: '2027-01-17',
        targetYear: 2027,
        hasCaucusNotice: true,
        hasCaucusMinutes: false,
        hasAprilResult: false,
        countyResultHasTownContests: false,
      }),
    ).toEqual({
      action: 'check_caucus_minutes_weekly',
      cadence: 'weekly',
      fallbackSource: 'county_ballot_list',
    });

    expect(
      wiCaucusCheckAction({
        today: '2027-02-01',
        targetYear: 2027,
        hasCaucusNotice: false,
        hasCaucusMinutes: false,
        hasAprilResult: false,
        countyResultHasTownContests: false,
      }),
    ).toEqual({
      action: 'fallback_county_ballot_list',
      cadence: 'weekly',
      fallbackGuidance: 'Ask the municipal clerk',
    });

    expect(
      wiCaucusCheckAction({
        today: '2027-04-10',
        targetYear: 2027,
        hasCaucusNotice: true,
        hasCaucusMinutes: true,
        hasAprilResult: false,
        countyResultHasTownContests: false,
      }),
    ).toEqual({
      action: 'check_april_results_daily',
      cadence: 'daily',
      source: 'town_site',
    });

    expect(
      wiCaucusCheckAction({
        today: '2027-04-15',
        targetYear: 2027,
        hasCaucusNotice: true,
        hasCaucusMinutes: true,
        hasAprilResult: true,
        countyResultHasTownContests: true,
      }),
    ).toEqual({
      action: 'wait_for_term_start',
      earliestSeatingDate: '2027-04-20',
    });

    expect(
      wiCaucusCheckAction({
        today: '2027-04-20',
        targetYear: 2027,
        hasCaucusNotice: true,
        hasCaucusMinutes: true,
        hasAprilResult: true,
        countyResultHasTownContests: true,
      }),
    ).toEqual({
      action: 'seat_on_term_start',
      earliestSeatingDate: '2027-04-20',
    });
  });

  it('extracts caucus dates from town event calendar entries and reconciles nominees against county ballot lists', () => {
    const calendarHtml = `
      <section>
        <h2>Town of Medina, Dane County Events</h2>
        <a href="/event/caucus/2027-01-08">2027 Town Caucus</a>
        <a href="/event/caucus/2026-01-10">2026 Town Caucus</a>
      </section>
    `;
    const entries = extractWisconsinCaucusCalendarEntries({
      htmlOrUrls: calendarHtml,
      baseUrl: 'https://townofmedina.example.wi.gov/',
      targetYear: 2027,
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      caucusDate: '2027-01-08',
      eventUrl: 'https://townofmedina.example.wi.gov/event/caucus/2027-01-08',
      inStatutoryWindow: true,
    });

    const minutes = extractWisconsinCaucusMinutes({
      text: `
        Town of Medina, Dane County
        Town Caucus Minutes - January 8, 2027
        Town Board Chairperson: Alex Fixture
        Town Supervisor 1: Jordan Example, Taylor Sample
      `,
      url: 'https://townofmedina.example.wi.gov/minutes/2027-caucus.pdf',
      targetYear: 2027,
    });
    expect(minutes.nominees).toHaveLength(3);

    const reconciled = reconcileCaucusNomineesWithCountyList(minutes.nominees, [
      {
        candidateName: 'Alex Fixture',
        officeTitle: 'Town Board Chairperson',
        sourceUrl: 'https://dane.example.wi.gov/2027aprilcandidatelisting.pdf',
      },
      {
        candidateName: 'Jordan Example',
        officeTitle: 'Town Supervisor 1',
        sourceUrl: 'https://dane.example.wi.gov/2027aprilcandidatelisting.pdf',
      },
    ]);
    expect(
      reconciled.map((r) => [
        r.nominee.name,
        r.ballotProofStatus,
        r.matchedCountySourceUrl !== null,
      ]),
    ).toEqual([
      ['Alex Fixture', 'confirmed_on_ballot', true],
      ['Jordan Example', 'confirmed_on_ballot', true],
      ['Taylor Sample', 'caucus_nominee_pending_declaration', false],
    ]);
  });
});
