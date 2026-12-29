// 2027 state legislature session calendar for the 50 states and DC: opener dates, regular/organizational
// sessions, expected 2027 session watch URLs, and year/session markers used to distinguish 2027 pages
// from carried-over prior-year pages.
import type { DailyRecordsFile } from './daily-file.ts';

/** A legislative session date window. */
export type SessionWindow = {
  readonly start: string;
  readonly end: string | null;
  readonly id?: string;
  readonly name?: string;
};

/** One state's 2027 session calendar entry. */
export type SessionCalendarEntry = {
  readonly state: string;
  /** First legislative day of the 2027 cycle (including Nov/Dec 2026 organizational openings). */
  readonly firstDay: string;
  /** Regular session start date when distinct from an earlier organizational session. */
  readonly regularStart?: string;
  /** Expected end date of the regular session, or null when open-ended / year-round. */
  readonly end: string | null;
  /** Official 2027 session address checked nightly until the session answers with 2027 content. */
  readonly watchUrl: string;
  /** Markers confirming a fetched page actually reflects the 2027 session (not 2025/2026 content). */
  readonly sessionMarkers: readonly string[];
  /** Explicit session windows carried by the calendar for daily planning. */
  readonly sessions: readonly SessionWindow[];
};

function regularEntry(
  state: string,
  firstDay: string,
  end: string | null,
  watchUrl: string,
  sessionMarkers: readonly string[] = ['2027'],
): SessionCalendarEntry {
  return {
    state,
    firstDay,
    end,
    watchUrl,
    sessionMarkers,
    sessions: [{ id: '2027', name: '2027 Regular Session', start: firstDay, end }],
  };
}

/**
 * Verified 2027 session calendar across all 50 states and the District of Columbia.
 * Captures key schedule exceptions:
 * - Indiana organized on 2026-11-17 (reconvenes 2027-01-12)
 * - Florida organized on 2026-11-17 (regular session opens 2027-03-02)
 * - Maine opened on 2026-12-02 and California opened on 2026-12-07
 * - North Dakota opens on 2027-01-05 (not Jan 7)
 * - Alabama holds its organizational session on 2027-01-12 before its regular session on 2027-02-02
 */
export const SESSION_CALENDAR_2027: readonly SessionCalendarEntry[] = [
  regularEntry('AK', '2027-01-19', '2027-05-19', 'https://www.akleg.gov/basis/Home/BillsandLaws', [
    '2027',
    '35th',
  ]),
  {
    state: 'AL',
    firstDay: '2027-01-12',
    regularStart: '2027-02-02',
    end: '2027-05-17',
    watchUrl: 'https://alaleg.gov/legislation',
    sessionMarkers: ['2027', '2027os', '2027rs'],
    sessions: [
      {
        id: '2027os',
        name: '2027 Organizational Session',
        start: '2027-01-12',
        end: '2027-01-21',
      },
      {
        id: '2027rs',
        name: '2027 Regular Session',
        start: '2027-02-02',
        end: '2027-05-17',
      },
    ],
  },
  regularEntry('AR', '2027-01-11', '2027-05-05', 'https://www.arkleg.state.ar.us/Bills/Votes', [
    '2027',
    '96th',
  ]),
  regularEntry('AZ', '2027-01-11', '2027-06-30', 'https://apps.azleg.gov/api/Bill/?sessionId=131', [
    '2027',
    '58th',
  ]),
  regularEntry('CA', '2026-12-07', '2027-09-10', 'https://downloads.leginfo.legislature.ca.gov/', [
    '2027',
    'pubinfo_2027',
  ]),
  regularEntry('CO', '2027-01-11', '2027-05-12', 'https://leg.colorado.gov/bills', [
    '2027',
    '2027A',
  ]),
  regularEntry('CT', '2027-01-06', '2027-06-09', 'https://www.cga.ct.gov/2027/VOTE/', ['2027']),
  regularEntry('DC', '2027-01-02', '2028-12-31', 'https://lims.dccouncil.gov/', [
    '2027',
    'Period 27',
    'Council Period 27',
  ]),
  regularEntry('DE', '2027-01-12', '2027-06-30', 'https://legis.delaware.gov/', ['2027', '154th']),
  {
    state: 'FL',
    firstDay: '2026-11-17',
    regularStart: '2027-03-02',
    end: '2027-04-30',
    watchUrl: 'https://www.flsenate.gov/Session/Bills/2027',
    sessionMarkers: ['2027'],
    sessions: [
      {
        id: '2027O',
        name: '2026 Organization Session',
        start: '2026-11-17',
        end: '2026-11-17',
      },
      {
        id: '2027',
        name: '2027 Regular Session',
        start: '2027-03-02',
        end: '2027-04-30',
      },
    ],
  },
  regularEntry('GA', '2027-01-11', '2027-04-02', 'https://www.legis.ga.gov/legislation/all', [
    '2027',
    '2027-2028',
  ]),
  regularEntry(
    'HI',
    '2027-01-20',
    '2027-05-06',
    'https://data.capitol.hawaii.gov/sessions/session2027/rss/',
    ['2027', 'session2027'],
  ),
  regularEntry(
    'IA',
    '2027-01-11',
    '2027-05-04',
    'https://www.legis.iowa.gov/legislation/floorVotes',
    ['2027', '92nd'],
  ),
  regularEntry(
    'ID',
    '2027-01-11',
    '2027-04-09',
    'https://legislature.idaho.gov/sessioninfo/2027/legislation/',
    ['2027', '69th'],
  ),
  regularEntry(
    'IL',
    '2027-01-13',
    '2027-05-31',
    'https://www.ilga.gov/ftp/legislation/105/BillStatus/XML/',
    ['2027', '105th'],
  ),
  {
    state: 'IN',
    firstDay: '2026-11-17',
    regularStart: '2027-01-12',
    end: '2027-04-29',
    watchUrl: 'https://iga.in.gov/',
    sessionMarkers: ['2027'],
    sessions: [
      {
        id: '2027',
        name: '2027 Regular Session',
        start: '2026-11-17',
        end: '2027-04-29',
      },
    ],
  },
  regularEntry(
    'KS',
    '2027-01-11',
    '2027-05-14',
    'https://www.kslegislature.gov/li/b2027_28/votes/',
    ['2027', 'b2027_28'],
  ),
  regularEntry('KY', '2027-01-05', '2027-03-30', 'https://apps.legislature.ky.gov/record/27RS/', [
    '2027',
    '27RS',
  ]),
  regularEntry(
    'LA',
    '2027-04-12',
    '2027-06-10',
    'https://legis.la.gov/legis/BillSearch.aspx?sid=27RS',
    ['2027', '27RS'],
  ),
  regularEntry(
    'MA',
    '2027-01-06',
    '2027-11-17',
    'https://malegislature.gov/api/GeneralCourts/195',
    ['2027', '195th', 'GeneralCourts/195'],
  ),
  regularEntry(
    'MD',
    '2027-01-13',
    '2027-04-12',
    'https://mgaleg.maryland.gov/2027RS/misc/billsmasterlist/legislation.json',
    ['2027', '2027RS'],
  ),
  regularEntry(
    'ME',
    '2026-12-02',
    '2027-06-16',
    'https://legislature.maine.gov/LawMakerWeb/advancedsearch.asp',
    ['2027', '133rd'],
  ),
  regularEntry('MI', '2027-01-13', '2027-12-31', 'https://www.legislature.mi.gov/', [
    '2027',
    '2027-2028',
  ]),
  regularEntry('MN', '2027-01-12', '2027-05-24', 'https://www.house.mn.gov/Votes', [
    '2027',
    '95th',
  ]),
  regularEntry(
    'MO',
    '2027-01-06',
    '2027-05-14',
    'https://documents.house.mo.gov/xml/271-BillList.XML',
    ['2027', '271-'],
  ),
  regularEntry('MS', '2027-01-05', '2027-04-04', 'https://billstatus.ls.state.ms.us/2027/', [
    '2027',
  ]),
  regularEntry('MT', '2027-01-04', '2027-05-05', 'https://api.legmt.gov/bills/v1/sessions', [
    '2027',
    '70th',
  ]),
  regularEntry('NC', '2027-01-13', '2027-07-31', 'https://www.ncleg.gov/Legislation/Votes', [
    '2027',
    '2027-2028',
  ]),
  regularEntry(
    'ND',
    '2027-01-05',
    '2027-05-02',
    'https://ndlegis.gov/api/assembly/70-2027/data/roll_call.json',
    ['2027', '70-2027', '70th'],
  ),
  regularEntry('NE', '2027-01-06', '2027-06-09', 'https://nebraskalegislature.gov/bills/', [
    '2027',
    '110th',
  ]),
  regularEntry(
    'NH',
    '2027-01-06',
    '2027-06-30',
    'https://gc.nh.gov/dynamicdatadump/RollCallSummary.txt',
    ['2027'],
  ),
  regularEntry('NJ', '2027-01-12', '2028-01-11', 'https://pub.njleg.state.nj.us/votes/', [
    '2027',
    'A2027',
    'S2027',
    '222nd',
  ]),
  regularEntry(
    'NM',
    '2027-01-19',
    '2027-03-20',
    'https://www.nmlegis.gov/Sessions/27%20Regular/votes/',
    ['2027', '27 Regular'],
  ),
  regularEntry(
    'NV',
    '2027-02-01',
    '2027-05-31',
    'https://www.leg.state.nv.us/App/NELIS/REL/84th2027',
    ['2027', '84th2027'],
  ),
  regularEntry(
    'NY',
    '2027-01-06',
    '2027-06-10',
    'https://legislation.nysenate.gov/api/3/bills/2027',
    ['2027'],
  ),
  regularEntry(
    'OH',
    '2027-01-04',
    '2027-12-31',
    'https://search-prod.lis.state.oh.us/api/v2/general_assembly_137/',
    ['2027', '137th', 'general_assembly_137'],
  ),
  regularEntry(
    'OK',
    '2027-02-01',
    '2027-05-28',
    'https://www.oklegislature.gov/BillInfo.aspx?Session=2700',
    ['2027', '2700'],
  ),
  regularEntry(
    'OR',
    '2027-01-11',
    '2027-06-27',
    'https://api.oregonlegislature.gov/odata/ODataService.svc/LegislativeSessions',
    ['2027', '2027R1'],
  ),
  regularEntry('PA', '2027-01-05', '2027-11-30', 'https://www.palegis.us/house/rss/session/votes', [
    '2027',
    '2027-2028',
  ]),
  regularEntry('RI', '2027-01-05', '2027-06-30', 'https://votes.rilegislature.gov/Votes/House', [
    '2027',
  ]),
  regularEntry('SC', '2027-01-12', '2027-05-13', 'https://www.scstatehouse.gov/votehistory.php', [
    '2027',
    '127th',
  ]),
  regularEntry('SD', '2027-01-12', '2027-03-29', 'https://sdlegislature.gov/api/Sessions', [
    '2027',
    '102nd',
  ]),
  regularEntry(
    'TN',
    '2027-01-12',
    '2027-05-07',
    'https://wapp.capitol.tn.gov/apps/Schedule/Default?type=house&date=2027-01-12',
    ['2027', '115th'],
  ),
  regularEntry(
    'TX',
    '2027-01-12',
    '2027-05-31',
    'https://journals.house.texas.gov/hjrnl/90r/html/',
    ['2027', '90th', '90R'],
  ),
  regularEntry('UT', '2027-01-19', '2027-03-05', 'https://le.utah.gov/data/2027GS/', [
    '2027',
    '2027GS',
  ]),
  regularEntry(
    'VA',
    '2027-01-13',
    '2027-02-27',
    'https://lis.blob.core.windows.net/lisfiles/20271/BILLS.CSV',
    ['2027', '20271'],
  ),
  regularEntry(
    'VT',
    '2027-01-06',
    '2027-05-14',
    'https://legislature.vermont.gov/bill/introduced/2028',
    ['2027', '2027-2028'],
  ),
  regularEntry(
    'WA',
    '2027-01-11',
    '2027-04-25',
    'https://wslwebservices.leg.wa.gov/LegislationService.asmx',
    ['2027', '2027-28'],
  ),
  regularEntry(
    'WI',
    '2027-01-04',
    '2027-12-31',
    'https://docs.legis.wisconsin.gov/2027/related/votes',
    ['2027', '2027-2028'],
  ),
  regularEntry(
    'WV',
    '2027-01-13',
    '2027-03-13',
    'https://www.wvlegislature.gov/legisdocs/2027/RS/votes/house/',
    ['2027'],
  ),
  regularEntry(
    'WY',
    '2027-01-12',
    '2027-03-05',
    'https://web.wyoleg.gov/LsoService/api/BillInformation/2027',
    ['2027'],
  ),
];

/** Converts calendar entries to a state -> session-windows map for daily planning. */
export function calendarSessionsMap(
  entries: readonly SessionCalendarEntry[] = SESSION_CALENDAR_2027,
): ReadonlyMap<string, readonly SessionWindow[]> {
  return new Map(entries.map((entry) => [entry.state, entry.sessions]));
}

/** Looks up one state's calendar entry by two-letter code. */
export function calendarEntryForState(
  state: string,
  entries: readonly SessionCalendarEntry[] = SESSION_CALENDAR_2027,
): SessionCalendarEntry | undefined {
  return entries.find((entry) => entry.state === state);
}

/** Builds calendar entries backed by committed daily files' listing URLs when preferred. */
export function mergeDailyFileUrls(
  entries: readonly SessionCalendarEntry[],
  files: ReadonlyMap<string, DailyRecordsFile>,
): readonly SessionCalendarEntry[] {
  return entries.map((entry) => {
    const file = files.get(entry.state);
    if (file === undefined || entry.watchUrl !== '') return entry;
    return { ...entry, watchUrl: file.own_source.listing_url };
  });
}
