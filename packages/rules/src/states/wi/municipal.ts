// Wisconsin's municipal family part (D-950): city, village and town offices are elected at the
// spring election on the first Tuesday in April (Wis. Stat. 5.02(21)). A city's candidates file
// nomination papers circulated from December 1 and filed by 5 p.m. on the first Tuesday in January,
// or the next day if that Tuesday is a holiday (8.10(2)(a)), with their declarations of candidacy
// (8.21(1)). Towns and villages nominate either by caucus (January 2 to January 21 under
// 8.05(1)(a)) or by nomination papers when adopted under 8.05(3)(a) or (4)(a), which circulate
// from December 1 and close at 5 p.m. on the first Tuesday in January (8.10(2)(a)). Each town or
// village's route is read from data/wi-spring-notices.json: nomination-papers places keep the
// first-Tuesday-in-January 5 p.m. closing day, caucus places show the printed caucus day (or the
// January 2 to January 21 caucus window when no exact day is printed), and places whose route is
// unknown or unclear emit no hard January 5 closing track so caucus places are never marked closed
// on January 6 while caucuses run through January 21. The spring primary is held only when more
// than twice the seats file (8.11(1)(d), (1m)(d)), so it is not a contest. A city's officers other
// than the mayor and the alderpersons are chosen by a method each city sets (62.09(3)(b)), so no
// city officer is given here.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { TUESDAY, addDays, isBusinessDay, nthWeekdayOfMonth } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  LocalTime,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { WI_SPRING_NOTICE_ROUTES } from './spring-notice-routes.ts';
import type { WiNominationRoute, WiSpringNoticeRouteEntry } from './spring-notice-routes.ts';
import { statutePage } from './statutes.ts';

export { WI_SPRING_NOTICE_ROUTES } from './spring-notice-routes.ts';
export type { WiNominationRoute, WiSpringNoticeRouteEntry } from './spring-notice-routes.ts';

const APRIL = 4;
const JANUARY = 1;
const DECEMBER = 12;
/** The first circulation day of the 2021 spring election, the earliest the fixtures cover (D-330). */
const IN_FORCE = '2020-12-01';

/** A city office at the spring election of every year: the city sets which years are whose. */
export const WI_MUNI_CITY = 'wi_muni_city';
/** A village's president, clerk, treasurer and constable (61.19). */
export const WI_MUNI_VILLAGE_OFFICERS = 'wi_muni_village_officers';
/** A village's trustees, some elected each year (61.20). */
export const WI_MUNI_VILLAGE_TRUSTEES = 'wi_muni_village_trustees';
/** A town's board, clerk and treasurer, elected in odd-numbered years (60.30(1)(a)). */
export const WI_MUNI_TOWN = 'wi_muni_town';
/** A staggered 4- or 5-member town board, electing supervisors in both odd and even years (60.21(1)). */
export const WI_MUNI_TOWN_STAGGERED = 'wi_muni_town_staggered';
/** Nomination papers and the declaration of candidacy for a city office (8.10(2)(a), 8.21). */
export const WI_MUNI_PAPERS = 'wi_muni_papers';
/** Nomination by caucus (January 2 to January 21, 8.05(1)(a)) or optional nomination papers (8.05(3), (4)). */
export const WI_MUNI_CAUCUS = 'wi_muni_caucus';

/**
 * The counties with a population of 750,000 or more, whose villages elect their officers in
 * even-numbered years (61.19): Milwaukee County, the only Wisconsin county the Census Bureau's
 * government units listing loaded by the pipeline gives over 750,000 (D-1004).
 */
const COUNTIES_OF_750000: ReadonlySet<string> = new Set(['55079']);

function cite(
  citation: string,
  section: string,
  quote: string,
  validFrom: IsoDate = IN_FORCE,
): Citation {
  return { citation, sourceUrl: statutePage(section), quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Contests.

const SPRING_ELECTION = cite(
  'Wis. Stat. 5.02(21)',
  '5.02',
  '“Spring election” means the election held on the first Tuesday in April to elect judicial, educational and municipal officers',
);
const TOWN_YEARS = cite(
  'Wis. Stat. 60.30(1)(a)',
  '60.30',
  'At the annual spring election in odd-numbered years, each town shall elect:',
);
const TOWN_STAGGERED_YEARS = cite(
  'Wis. Stat. 60.21(1)',
  '60.21',
  'If the number is increased to 5, the town shall elect 3 supervisors in odd-numbered years and 2 supervisors in even-numbered years.',
);
const VILLAGE_YEARS = cite(
  'Wis. Stat. 61.19',
  '61.19',
  'At the annual spring election in each village in odd-numbered years, except as otherwise provided herein, there shall be chosen: A president, a clerk, a treasurer, an assessor if election of the assessor is provided and a constable.',
);
const VILLAGE_YEARS_LARGE_COUNTY = cite(
  'Wis. Stat. 61.19',
  '61.19',
  'In villages in counties having a population of 750,000 or more, the officers named shall be elected for a term of 2 years on the first Tuesday of April of each even-numbered year.',
);
const TRUSTEE_YEARS = cite(
  'Wis. Stat. 61.20(1)',
  '61.20',
  'Villages shall have 6 trustees, except as provided otherwise in sub. (3), whose term of office shall be 2 years, 3 of whom shall be elected each year.',
);

/** The first Tuesday in April: the spring election (5.02(21)). */
export function springElectionDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, APRIL, TUESDAY, 1);
}

function spring(year: number, dateCitation: Citation): ContestOut {
  return {
    date: springElectionDate(year),
    kind: 'general',
    party: null,
    dateCitation,
    electsOutright: false,
  };
}

function isOdd(year: number): boolean {
  return Number.isInteger(year) && Math.abs(year % 2) === 1;
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case WI_MUNI_CITY:
      return [spring(year, SPRING_ELECTION)];
    case WI_MUNI_VILLAGE_TRUSTEES:
      return [spring(year, TRUSTEE_YEARS)];
    case WI_MUNI_TOWN:
      return isOdd(year) ? [spring(year, TOWN_YEARS)] : [];
    case WI_MUNI_TOWN_STAGGERED:
      return [spring(year, TOWN_STAGGERED_YEARS)];
    case WI_MUNI_VILLAGE_OFFICERS: {
      const largeCounty = office.countyGeoid !== null && COUNTIES_OF_750000.has(office.countyGeoid);
      if (largeCounty) {
        return isOdd(year) ? [] : [spring(year, VILLAGE_YEARS_LARGE_COUNTY)];
      }
      return isOdd(year) ? [spring(year, VILLAGE_YEARS)] : [];
    }
    default:
      throw new RangeError(`wi municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Nomination papers (8.10).

const PAPERS = cite(
  'Wis. Stat. 8.10(2)(a)',
  '8.10',
  'Nomination papers for offices to be filled at the spring election may be circulated no sooner than December 1 preceding the election and may be filed no later than 5 p.m. on the first Tuesday in January preceding the election, or the next day if Tuesday is a holiday, except as authorized in this paragraph.',
);
const TOWN_VILLAGE_PAPERS = cite(
  'Wis. Stat. 8.05(3)(a), (4)(a), 8.10(2)(a)',
  '8.10',
  'Nomination papers for offices to be filled at the spring election may be circulated no sooner than December 1 preceding the election and may be filed no later than 5 p.m. on the first Tuesday in January preceding the election, or the next day if Tuesday is a holiday, except as authorized in this paragraph.',
);
const CAUCUS_WINDOW = cite(
  'Wis. Stat. 8.05(1)(a)',
  '8.05',
  'The date of the caucus may be established between January 2 and January 21.',
);
const WHERE_TO_FILE = cite(
  'Wis. Stat. 8.10(6)(c)',
  '8.10',
  'For city offices and other offices voted for exclusively within the municipality, except the office of county supervisor, in the office of the municipal clerk or board of election commissioners.',
);
const ALDERPERSON_SIGNATURES = cite(
  'Wis. Stat. 8.10(3)(j), (k)',
  '8.10',
  'For city offices in 4th class cities, not less than 50 nor more than 100 for city-wide offices and not less than 20 nor more than 40 electors for alderpersons elected from aldermanic districts.',
);

/** The template key of the alderpersons each city's districts elect (data/templates/wi/municipal.yaml). */
const ALDERPERSONS_KEY = 'wi-muni-city-alderpersons';
/** 62.05(1)(a): a city of 150,000 or more may be a 1st class city, whose alderpersons need more. */
const FIRST_CLASS_POPULATION = 150_000;
/** 8.10(3)(j) and (k): the same range for an aldermanic district in a 2nd, 3rd or 4th class city. */
const ALDERPERSON_RANGE: SignatureRule = { kind: 'range', min: 20, max: 40 };
/** 8.10(2)(a): "no later than 5 p.m.". */
const CLOSING_TIME = '17:00';

/**
 * The signatures a city office needs (8.10(3)). An alderperson of an aldermanic district needs 20 to
 * 40 in every city below the 1st class, and a city under 150,000 cannot be one (62.05(1)). A
 * city-wide office's range depends on the city's class, which passes only on the mayor's
 * proclamation (62.05(2)), so it is not known yet.
 */
function signaturesOf(office: OfficeRef): Computed<SignatureRule> | null {
  if (
    office.state === 'WI' &&
    office.templateKey === ALDERPERSONS_KEY &&
    office.officeTypeId === 'city-council' &&
    office.jurisdictionKind === 'city' &&
    office.schedule === WI_MUNI_CITY &&
    // Expansion binds these seats to an exact district of the council. A city boundary,
    // a polling ward or a parent fallback cannot identify an aldermanic district.
    /^ward:55[0-9]{5}:(?:aldermanic-)?district-[1-9][0-9]*$/u.test(office.districtKey ?? '') &&
    office.population !== null &&
    office.population > 0 &&
    office.population < FIRST_CLASS_POPULATION
  ) {
    return computed(ALDERPERSON_RANGE, ALDERPERSON_SIGNATURES);
  }
  return null;
}

/** The first Tuesday in January before the election, or the next day if it is a holiday. */
export function papersDeadline(electionYear: number, holidays: StateHolidays): IsoDate {
  const tuesday = nthWeekdayOfMonth(electionYear, JANUARY, TUESDAY, 1);
  return isBusinessDay(tuesday, holidays(electionYear)) ? tuesday : addDays(tuesday, 1);
}

/** Statutory caucus establishment window for a town or village spring election (Wis. Stat. 8.05(1)(a)). */
export type CaucusWindow = {
  readonly opensOn: Computed<IsoDate>;
  readonly closesOn: Computed<IsoDate>;
  readonly citation: Citation;
};

/** Resolved route, optional caucus date/time, and candidate guidance for a town or village. */
export type ResolvedWiTownVillageRoute = {
  readonly route: WiNominationRoute;
  readonly caucusDate: IsoDate | null;
  readonly caucusTime: LocalTime | null;
  readonly noticeUrl: string | null;
  readonly guidance: string;
};

/** Both filing routes available to Wisconsin towns and villages: caucus window and nomination papers. */
export type TownVillageDualRoutes = {
  readonly caucus: CaucusWindow;
  readonly nominationPapers: TrackOut;
  readonly resolved: ResolvedWiTownVillageRoute;
};

/** Statutory January 2 to January 21 caucus window for `electionYear` (Wis. Stat. 8.05(1)(a)). */
export function caucusWindow(electionYear: number): CaucusWindow {
  const year = String(electionYear);
  return {
    opensOn: computed(`${year}-01-02`, CAUCUS_WINDOW),
    closesOn: computed(`${year}-01-21`, CAUCUS_WINDOW),
    citation: CAUCUS_WINDOW,
  };
}

const TOWN_VILLAGE_WHERE_TO_FILE = computed(
  'the municipal clerk (or town/village caucus between January 2 and January 21, date set by the board)',
  WHERE_TO_FILE,
);
const TOWN_VILLAGE_PAPERS_WHERE = computed('the municipal clerk', WHERE_TO_FILE);
const TOWN_VILLAGE_CAUCUS_WINDOW_WHERE = computed(
  'the town/village caucus between January 2 and January 21 (date set by the board; ask the municipal clerk)',
  CAUCUS_WINDOW,
);

const WI_NOTICE_URL_CAUCUS_RE = /\bcaucus\b/iu;
const WI_NOTICE_URL_PAPERS_RE = /nom(?:ination)?[\s._-]*papers?/iu;
const WI_NOTICE_TEXT_CAUCUS_RE = /\b(?:town|village|municipal)?\s*caucus\b/iu;
const WI_NOTICE_TEXT_PAPERS_RE = /\bnomination\s+papers?\b/iu;
const WI_CAUCUS_DATE_TEXT_RE =
  /\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\s+)?jan(?:uary|\.)?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?(?:\s*(?:at|,|@)\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?))?/iu;
const WI_CAUCUS_NUMERIC_DATE_RE =
  /\b0?1[/-](0?[2-9]|1\d|2[01])[/-](20\d{2}|\d{2})(?:\s*(?:at|,|@)\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?))?/iu;
const WI_TIME_RE = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/iu;

function to24HourTime(
  hourRaw: string,
  minuteRaw: string | undefined,
  meridiemRaw: string,
): LocalTime | null {
  const hour = Number(hourRaw);
  const minute = minuteRaw === undefined ? 0 : Number(minuteRaw);
  if (
    !Number.isInteger(hour) ||
    hour < 1 ||
    hour > 12 ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59
  ) {
    return null;
  }
  const isPm = meridiemRaw.toLowerCase().startsWith('p');
  const h24 = isPm ? (hour === 12 ? 12 : hour + 12) : hour === 12 ? 0 : hour;
  return `${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function isInCaucusWindow(date: IsoDate, electionYear: number): boolean {
  const year = String(electionYear);
  return date >= `${year}-01-02` && date <= `${year}-01-21`;
}

/**
 * Extracts a Wisconsin town or village's nomination route (`caucus`, `nomination_papers`, or
 * `unknown`) and optional caucus date/time from notice text. When a notice mentions both terms
 * without clearly establishing one route, returns `unknown` so neither a premature Jan 5 close
 * nor a wrong later date is shown.
 */
export function parseWiNoticeNominationRoute(
  text: string,
  electionYear?: number,
): {
  readonly route: WiNominationRoute;
  readonly caucusDate: IsoDate | null;
  readonly caucusTime: LocalTime | null;
} {
  const normalized = text.replace(/\s+/gu, ' ').trim();
  if (normalized === '') {
    return { route: 'unknown', caucusDate: null, caucusTime: null };
  }
  const hasCaucus = WI_NOTICE_TEXT_CAUCUS_RE.test(normalized);
  const hasPapers = WI_NOTICE_TEXT_PAPERS_RE.test(normalized);
  // "Nomination papers are not used" / "in lieu of nomination papers" settles caucus.
  const disclaimsPapers =
    /\b(?:nomination\s+papers?\s+(?:are|will)\s+not\s+(?:be\s+)?used|in\s+lieu\s+of\s+nomination\s+papers?|instead\s+of\s+nomination\s+papers?)\b/iu.test(
      normalized,
    );
  const disclaimsCaucus =
    /\b(?:no\s+caucus\s+(?:will|shall)\s+be\s+held|in\s+lieu\s+of\s+(?:a\s+)?caucus|instead\s+of\s+(?:a\s+)?caucus)\b/iu.test(
      normalized,
    );

  let route: WiNominationRoute = 'unknown';
  if (hasCaucus && (!hasPapers || disclaimsPapers) && !disclaimsCaucus) {
    route = 'caucus';
  } else if (hasPapers && (!hasCaucus || disclaimsCaucus) && !disclaimsPapers) {
    route = 'nomination_papers';
  }
  if (route !== 'caucus') {
    return { route, caucusDate: null, caucusTime: null };
  }

  let caucusDate: IsoDate | null = null;
  let caucusTime: LocalTime | null = null;

  // Search near the word "caucus" first so election-day dates (April) or posting dates (November)
  // are never mistaken for the caucus day. Strip statutory window ranges ("between January 2 and
  // January 21") so boilerplate quoting the window is never misread as a fixed January 2 date.
  const caucusIdx = normalized.search(WI_NOTICE_TEXT_CAUCUS_RE);
  const rawFocus =
    caucusIdx >= 0 ? normalized.slice(Math.max(0, caucusIdx - 80), caucusIdx + 320) : normalized;
  const focus = rawFocus.replace(
    /\b(?:between\s+)?jan(?:uary|\.)?\s+2(?:nd)?\s*(?:and|through|thru|to|[-–—])\s*jan(?:uary|\.)?\s+21(?:st)?\b/giu,
    ' ',
  );

  const namedMatch = WI_CAUCUS_DATE_TEXT_RE.exec(focus);
  if (namedMatch?.[1] !== undefined) {
    const day = Number(namedMatch[1]);
    const year = namedMatch[2] !== undefined ? Number(namedMatch[2]) : electionYear;
    if (year !== undefined && Number.isInteger(day) && day >= 2 && day <= 21) {
      const candidate: IsoDate = `${String(year)}-01-${String(day).padStart(2, '0')}`;
      if (isInCaucusWindow(candidate, year)) {
        caucusDate = candidate;
        if (namedMatch[3] !== undefined && namedMatch[5] !== undefined) {
          caucusTime = to24HourTime(namedMatch[3], namedMatch[4], namedMatch[5]);
        }
      }
    }
  }
  if (caucusDate === null) {
    const numMatch = WI_CAUCUS_NUMERIC_DATE_RE.exec(focus);
    if (numMatch?.[1] !== undefined && numMatch[2] !== undefined) {
      const day = Number(numMatch[1]);
      const rawYear = Number(numMatch[2]);
      const year = rawYear < 100 ? 2000 + rawYear : rawYear;
      if ((electionYear === undefined || year === electionYear) && day >= 2 && day <= 21) {
        caucusDate = `${String(year)}-01-${String(day).padStart(2, '0')}`;
        if (numMatch[3] !== undefined && numMatch[5] !== undefined) {
          caucusTime = to24HourTime(numMatch[3], numMatch[4], numMatch[5]);
        }
      }
    }
  }
  if (caucusDate !== null && caucusTime === null) {
    const timeMatch = WI_TIME_RE.exec(focus);
    if (timeMatch?.[1] !== undefined && timeMatch[3] !== undefined) {
      caucusTime = to24HourTime(timeMatch[1], timeMatch[2], timeMatch[3]);
    }
  }
  return { route: 'caucus', caucusDate, caucusTime };
}

function routeFromNoticeEntry(entry: WiSpringNoticeRouteEntry): {
  readonly route: WiNominationRoute;
  readonly caucusDate: IsoDate | null;
  readonly caucusTime: LocalTime | null;
} {
  if (entry.nominationRoute !== undefined) {
    return {
      route: entry.nominationRoute,
      caucusDate: entry.caucusDate ?? null,
      caucusTime: entry.caucusTime ?? null,
    };
  }
  let decodedUrl = entry.noticeUrl;
  try {
    decodedUrl = decodeURIComponent(entry.noticeUrl);
  } catch {
    // Keep raw URL if percent-encoding is malformed.
  }
  const hasCaucus = WI_NOTICE_URL_CAUCUS_RE.test(decodedUrl);
  const hasPapers = WI_NOTICE_URL_PAPERS_RE.test(decodedUrl);
  if (hasCaucus && !hasPapers) {
    return {
      route: 'caucus',
      caucusDate: entry.caucusDate ?? null,
      caucusTime: entry.caucusTime ?? null,
    };
  }
  if (hasPapers && !hasCaucus) {
    return { route: 'nomination_papers', caucusDate: null, caucusTime: null };
  }
  return { route: 'unknown', caucusDate: null, caucusTime: null };
}

const DEFAULT_SPRING_NOTICES: ReadonlyMap<string, WiSpringNoticeRouteEntry> = new Map(
  WI_SPRING_NOTICE_ROUTES.filter(
    (entry) => entry.unitKind === 'town' || entry.unitKind === 'village',
  ).map((entry) => [entry.censusKey, entry]),
);
let testSpringNoticesOverride: ReadonlyMap<string, WiSpringNoticeRouteEntry> | null = null;

function loadSpringNoticeRoutes(): ReadonlyMap<string, WiSpringNoticeRouteEntry> {
  return testSpringNoticesOverride ?? DEFAULT_SPRING_NOTICES;
}

/** Test-only hook to override `data/wi-spring-notices.json` routes deterministically. */
export function setWiSpringNoticeRoutesForTest(
  entries: readonly WiSpringNoticeRouteEntry[] | null,
): void {
  if (entries === null) {
    testSpringNoticesOverride = null;
    return;
  }
  const map = new Map<string, WiSpringNoticeRouteEntry>();
  for (const entry of entries) {
    map.set(entry.censusKey, entry);
  }
  testSpringNoticesOverride = map;
}

function unknownRouteGuidance(electionYear: number, holidays: StateHolidays): string {
  const papersDue = papersDeadline(electionYear, holidays);
  return `Caucus between ${String(electionYear)}-01-02 and ${String(electionYear)}-01-21 (the board sets the day), or nomination papers by ${papersDue} at 17:00; ask the municipal clerk.`;
}

/** Resolves a Wisconsin town or village's nomination route from `data/wi-spring-notices.json`. */
export function resolveTownVillageRoute(
  office: Pick<OfficeRef, 'jurisdictionKey'>,
  electionYear: number,
  holidays: StateHolidays,
): ResolvedWiTownVillageRoute {
  const key = office.jurisdictionKey ?? null;
  const entry = key !== null ? loadSpringNoticeRoutes().get(key) : undefined;
  if (entry === undefined) {
    return {
      route: 'unknown',
      caucusDate: null,
      caucusTime: null,
      noticeUrl: null,
      guidance: unknownRouteGuidance(electionYear, holidays),
    };
  }
  const resolved = routeFromNoticeEntry(entry);
  if (resolved.route === 'nomination_papers') {
    const papersDue = papersDeadline(electionYear, holidays);
    return {
      route: 'nomination_papers',
      caucusDate: null,
      caucusTime: null,
      noticeUrl: entry.noticeUrl,
      guidance: `Nomination papers due to the municipal clerk by ${papersDue} at 17:00.`,
    };
  }
  if (resolved.route === 'caucus') {
    const dated =
      resolved.caucusDate !== null && isInCaucusWindow(resolved.caucusDate, electionYear)
        ? resolved.caucusDate
        : null;
    const time = dated !== null ? resolved.caucusTime : null;
    const guidance =
      dated !== null
        ? time !== null
          ? `Municipal caucus on ${dated} at ${time}; confirm location with the municipal clerk.`
          : `Municipal caucus on ${dated}; confirm time and location with the municipal clerk.`
        : `Municipal caucus between ${String(electionYear)}-01-02 and ${String(electionYear)}-01-21 (the board sets the day); ask the municipal clerk.`;
    return {
      route: 'caucus',
      caucusDate: dated,
      caucusTime: time,
      noticeUrl: entry.noticeUrl,
      guidance,
    };
  }
  return {
    route: 'unknown',
    caucusDate: null,
    caucusTime: null,
    noticeUrl: entry.noticeUrl,
    guidance: unknownRouteGuidance(electionYear, holidays),
  };
}

function caucusNoticeCitation(resolved: ResolvedWiTownVillageRoute): Citation {
  if (resolved.noticeUrl !== null && resolved.noticeUrl.startsWith('https://')) {
    const detail =
      resolved.caucusDate !== null
        ? resolved.caucusTime !== null
          ? `Spring election caucus notice: caucus on ${resolved.caucusDate} at ${resolved.caucusTime}.`
          : `Spring election caucus notice: caucus on ${resolved.caucusDate}.`
        : CAUCUS_WINDOW.quote;
    return {
      citation: 'Wis. Stat. 8.05(1)(a) (municipal spring caucus notice)',
      sourceUrl: resolved.noticeUrl,
      quote: detail,
      validFrom: IN_FORCE,
      validTo: null,
    };
  }
  return CAUCUS_WINDOW;
}

function caucusTrack(contest: ContestRef, resolved: ResolvedWiTownVillageRoute): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const citation = caucusNoticeCitation(resolved);
  if (resolved.caucusDate !== null && isInCaucusWindow(resolved.caucusDate, year)) {
    return {
      track: 'nonpartisan',
      opensOn: null,
      closesOn: computed(resolved.caucusDate, citation),
      closesTime: resolved.caucusTime !== null ? computed(resolved.caucusTime, citation) : null,
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' }, CAUCUS_WINDOW),
      signatures: computed({ kind: 'none' }, CAUCUS_WINDOW),
      alternatives: [],
      whereToFile: computed(
        'the town/village caucus (confirm time and location with the municipal clerk)',
        citation,
      ),
      withdrawalDeadline: null,
    };
  }
  const win = caucusWindow(year);
  return {
    track: 'nonpartisan',
    opensOn: win.opensOn,
    closesOn: win.closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, CAUCUS_WINDOW),
    signatures: computed({ kind: 'none' }, CAUCUS_WINDOW),
    alternatives: [],
    whereToFile: TOWN_VILLAGE_CAUCUS_WINDOW_WHERE,
    withdrawalDeadline: null,
  };
}

function papersTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
  papersCitation: Citation = PAPERS,
  whereToFile: Computed<string> = computed('the municipal clerk', WHERE_TO_FILE),
): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const due = computed(papersDeadline(year, holidays), papersCitation);
  return {
    track: 'nonpartisan',
    opensOn: null,
    closesOn: due,
    closesTime: computed(CLOSING_TIME, papersCitation),
    petitionOpens: computed(`${String(year - 1)}-${String(DECEMBER)}-01`, papersCitation),
    petitionDue: due,
    fee: computed({ kind: 'none' }, papersCitation),
    signatures: signaturesOf(office),
    alternatives: [],
    whereToFile,
    withdrawalDeadline: null,
  };
}

/** Both statutory routes for a Wisconsin town or village spring contest: caucus (Jan 2–21) and nomination papers (5 p.m. first Tuesday in January), plus the resolved municipal notice route. */
export function townVillageFilingRoutes(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TownVillageDualRoutes | null {
  if (office.trackSet !== WI_MUNI_CAUCUS || contest.kind !== 'general') {
    return null;
  }
  const year = Number(contest.date.slice(0, 4));
  return {
    caucus: caucusWindow(year),
    nominationPapers: papersTrack(
      office,
      contest,
      holidays,
      TOWN_VILLAGE_PAPERS,
      TOWN_VILLAGE_WHERE_TO_FILE,
    ),
    resolved: resolveTownVillageRoute(office, year, holidays),
  };
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  switch (office.trackSet) {
    case WI_MUNI_PAPERS:
      return contest.kind === 'general' ? [papersTrack(office, contest, holidays)] : [];
    case WI_MUNI_CAUCUS: {
      if (contest.kind !== 'general') {
        return [];
      }
      const year = Number(contest.date.slice(0, 4));
      const resolved = resolveTownVillageRoute(office, year, holidays);
      if (resolved.route === 'nomination_papers') {
        return [
          papersTrack(office, contest, holidays, TOWN_VILLAGE_PAPERS, TOWN_VILLAGE_PAPERS_WHERE),
        ];
      }
      if (resolved.route === 'caucus') {
        return [caucusTrack(contest, resolved)];
      }
      // Route unknown or unclear: emit no hard first-Tuesday-in-January closing track so caucus
      // places are never marked closed on January 6 while caucuses run through January 21, and
      // papers-only places are never given a misleading later date. Both routes are exposed via
      // `townVillageFilingRoutes` and the no-track run plan (`runPlan(type, null, on)`).
      return [];
    }
    default:
      throw new RangeError(`wi municipal: unknown track set ${office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the municipal board of canvassers' timing turns on the provisional and
// absentee ballots of each election (7.53), so no date is computed.

function certificationDate(): Computed<IsoDate> | null {
  return null;
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format): nomination papers with the declaration, and the caucus.

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(cited: Citation): Note {
  return { quote: cited.quote, sourceUrl: cited.sourceUrl, ruleCitation: cited.citation };
}

const DECLARATION = cite(
  'Wis. Stat. 8.21(1)',
  '8.21',
  'A candidate shall file the declaration with the officer or agency with which nomination papers are filed for the office that the candidate seeks, or if nomination papers are not required, with the clerk or board of election commissioners of the jurisdiction in which the candidate seeks office.',
);
const CAUCUS = cite(
  'Wis. Stat. 8.05(1)(a)',
  '8.05',
  'When nomination papers are not used, there shall be a caucus to nominate candidates.',
);
const REGISTRATION_PAPERS = cite(
  'Wis. Stat. 8.10(5), 8.30(2)',
  '8.10',
  'If a candidate has not filed a registration statement under s. 11.0202 (1) (a) at the time he or she files nomination papers, the candidate shall file the statement with the papers.',
);
const REGISTRATION_CAUCUS = cite(
  'Wis. Stat. 8.05(1)(j)4, 8.30(2)',
  '8.05',
  'Upon receipt of the declaration of candidacy and registration statement of each qualified candidate, and upon filing of a statement of economic interests by each candidate for municipal judge, the municipal clerk, or the county clerk if the judge is elected under s. 755.01 (4), shall place the name of the candidate on the ballot.',
);

const RUN_PLAN_OFFICE_TYPES = [
  'mayor',
  'city-council',
  'city-officer',
  'township-board',
  'township-officer',
];
/** Plans are given from the same day as the citations. */
const RUN_PLAN_FROM: IsoDate = IN_FORCE;

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/**
 * The papers plan: the nomination papers are filed with the declaration by the same 5 p.m. deadline
 * (8.10(2)(a), 8.21(1)). The caucus plan (no track): the caucus window falls between January 2 and
 * January 21 (8.05(1)(a)), and towns/villages using nomination papers follow the 5 p.m. deadline
 * (8.05(3)(a), (4)(a), 8.10(2)(a)).
 */
function plan(caucus: boolean): RunPlanTemplate {
  return {
    state: 'WI',
    validFrom: RUN_PLAN_FROM,
    steps: [
      // The collection step is hidden when the signature count is unknown.
      step('check_eligibility', 'always', null, [], caucus ? note(CAUCUS_WINDOW) : note(PAPERS)),
      step('choose_ballot_line', 'partisan', null, [], caucus ? note(CAUCUS) : null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], note(PAPERS)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(DECLARATION)),
      step(
        'register_committee',
        'always',
        'closes_on',
        ['finance_registration'],
        caucus ? note(REGISTRATION_CAUCUS) : note(REGISTRATION_PAPERS),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], note(WHERE_TO_FILE)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM || !RUN_PLAN_OFFICE_TYPES.includes(officeTypeId)) {
    return null;
  }
  if (track === null) {
    return plan(true);
  }
  return track === 'nonpartisan' ? plan(false) : null;
}

/** Wisconsin's municipal family: city, village and town offices at the spring election. */
export const wiMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [
    WI_MUNI_CITY,
    WI_MUNI_VILLAGE_OFFICERS,
    WI_MUNI_VILLAGE_TRUSTEES,
    WI_MUNI_TOWN,
    WI_MUNI_TOWN_STAGGERED,
  ],
  trackSets: [WI_MUNI_PAPERS, WI_MUNI_CAUCUS],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
