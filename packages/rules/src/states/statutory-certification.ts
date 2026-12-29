// Shared statutory canvass and certification date helpers for state rules families whose local
// or county parts previously returned null. Every date is grounded in the governing election code.
import type { StateHolidays } from '../compose.ts';
import {
  FRIDAY,
  MONDAY,
  THURSDAY,
  TUESDAY,
  WEDNESDAY,
  addDays,
  firstWeekdayAfter,
  roll,
} from '../dates.ts';
import type { Weekday } from '../dates.ts';
import type { Citation, Computed, ContestRef, IsoDate } from '../types.ts';

const VALID_FROM: IsoDate = '2016-01-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = VALID_FROM,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function computed(value: IsoDate, citation: Citation): Computed<IsoDate> {
  return { value, citation };
}

function nthWeekdayAfter(date: IsoDate, weekday: Weekday, nth: number): IsoDate {
  return addDays(firstWeekdayAfter(date, weekday), (nth - 1) * 7);
}

function safeRollNext(date: IsoDate, holidays: StateHolidays): IsoDate {
  try {
    return roll(date, 'next_business_day', holidays(yearOf(date)));
  } catch (error) {
    if (error instanceof RangeError) return date;
    throw error;
  }
}

// --- Colorado ---
const CO_CANVASS = cite(
  'C.R.S. 1-10-102(1)',
  'https://leg.colorado.gov/sites/default/files/images/olls/crs2024-title-01.pdf',
  'No later than the twenty-second day after any election coordinated by the county clerk and recorder, the canvass board shall complete its duties.',
  '2018-05-29',
);

export function coLocalCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  return computed(addDays(contest.date, 22), CO_CANVASS);
}

// --- Connecticut ---
const CT_MUNICIPAL_RETURN = cite(
  'Conn. Gen. Stat. § 9-320(a)',
  'https://www.cga.ct.gov/current/pub/chap_148.htm',
  'The clerk of each municipality shall, within ten days after the municipal election, return to the Secretary of the State a statement of the name, post-office address and term of each person elected to office in such election.',
);

export function ctMunicipalCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') return null;
  return computed(addDays(contest.date, 10), CT_MUNICIPAL_RETURN);
}

// --- Delaware ---
const DE_SCHOOL_CANVASS = cite(
  '14 Del. C. § 1083(a)',
  'https://delcode.delaware.gov/title14/c010/sc04/index.html',
  'No later than 15 days following the close of a public school election, the Department of Elections conducting the election shall canvass the vote and certify the results of the election.',
);

export function deSchoolCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') return null;
  return computed(addDays(contest.date, 15), DE_SCHOOL_CANVASS);
}

// --- Florida ---
const FL_COUNTY_CANVASS = cite(
  'Fla. Stat. § 102.112(2)',
  'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0100-0199/0102/Sections/0102.112.html',
  'Returns must be filed no later than noon on the 8th day following a primary election and no later than noon on the 13th day following the general election.',
);

export function flCountyCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind === 'primary') return computed(addDays(contest.date, 8), FL_COUNTY_CANVASS);
  if (contest.kind === 'general') return computed(addDays(contest.date, 13), FL_COUNTY_CANVASS);
  return null;
}

// --- Georgia ---
const GA_COUNTY_CERTIFY = cite(
  'O.C.G.A. § 21-2-493(k)',
  'https://www.legis.ga.gov/laws/statutes',
  'Such returns shall be certified by the superintendent not later than 5:00 P.M. on the Monday following the date on which such election was held',
);
const GA_NEXT_BUSINESS_DAY = cite(
  'O.C.G.A. § 21-2-14',
  'https://www.legis.ga.gov/laws/statutes',
  'When the last day for the exercise of any privilege or the discharge of any duty prescribed or required by this chapter shall fall on a Saturday, Sunday, or legal holiday, the next succeeding business day shall be the last day for the exercise of such privilege or the discharge of such duty.',
);

export function gaLocalCertification(
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (
    contest.kind !== 'primary' &&
    contest.kind !== 'primary_runoff' &&
    contest.kind !== 'general' &&
    contest.kind !== 'general_runoff'
  ) {
    return null;
  }
  const monday = firstWeekdayAfter(contest.date, MONDAY);
  const rolled = safeRollNext(monday, holidays);
  return computed(rolled, rolled === monday ? GA_COUNTY_CERTIFY : GA_NEXT_BUSINESS_DAY);
}

// --- Iowa ---
const IA_LOCAL_CANVASS_FROM: IsoDate = '2025-07-01';
const IA_LOCAL_CANVASS = cite(
  'Iowa Code § 50.24(1), (4), (5); § 277.20',
  'https://www.legis.iowa.gov/docs/code/50.24.pdf',
  'The county board of supervisors shall meet to canvass the vote on the first Tuesday after the day of each election to which this chapter is applicable, and on the second Tuesday after the day of an election for a city or school district in more than one county; if that Tuesday is a public holiday, the canvass moves to the next business day.',
  IA_LOCAL_CANVASS_FROM,
);

export function iaLocalCertification(
  contest: ContestRef,
  holidays: StateHolidays,
  multiCounty = false,
): Computed<IsoDate> | null {
  if (contest.date < IA_LOCAL_CANVASS_FROM) return null;
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  const tuesday = nthWeekdayAfter(contest.date, TUESDAY, multiCounty ? 2 : 1);
  return computed(safeRollNext(tuesday, holidays), IA_LOCAL_CANVASS);
}

// --- Indiana ---
const IN_CERTIFICATION = cite(
  'IC 3-12-5-1.5',
  'https://iga.in.gov/laws/2024/ic/titles/3#3-12-5-1.5',
  'Not later than noon (Indianapolis time), the second Monday after a primary, general, or municipal election, the circuit court clerk must prepare a statement identifying all votes cast at the election.',
);

export function inCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  return computed(nthWeekdayAfter(contest.date, MONDAY, 2), IN_CERTIFICATION);
}

// --- Kansas ---
const KS_COUNTY_CANVASS = cite(
  'K.S.A. 25-3104',
  'https://www.kslegislature.gov/li/b2025_26/statute/025_000_0000_chapter/025_031_0000_article/025_031_0004_section/025_031_0004_k/',
  'The county election officer may move the canvass to any business day not later than 13 days following any election.',
);

export function ksCountyCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  return computed(addDays(contest.date, 13), KS_COUNTY_CANVASS);
}

// --- Kentucky ---
const KY_LOCAL_CERTIFICATES = cite(
  'KRS 118.425(2)',
  'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=53017',
  'not later than the second Monday after the election, the county board of elections shall issue certificates of election where the successful candidate was voted for by the electors of one (1) county, or of a district less than one (1) county',
);

export function kyLocalCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') return null;
  return computed(nthWeekdayAfter(contest.date, MONDAY, 2), KY_LOCAL_CERTIFICATES);
}

// --- Massachusetts ---
const MA_RETURNS = cite(
  'M.G.L. c. 54, § 112',
  'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter54/Section112',
  'The clerk of each city and town, within ten days, and in Boston the election commissioners, within fifteen days, after the day of any election therein shall transmit to the state secretary copies of the records of votes.',
);

export function maStateCountyCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') return null;
  return computed(addDays(contest.date, 15), MA_RETURNS);
}

// --- Maryland ---
const MD_LOCAL_CANVASS = cite(
  'Md. Code, Elec. Law § 11-308(a)',
  'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gel&section=11-308&enactments=false',
  'Within 10 days after any election, and before certifying the results of the election, each board of canvassers shall verify the vote count in accordance with the regulations prescribed by the State Board for the voting system used in that election.',
);

export function mdLocalCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  return computed(addDays(contest.date, 10), MD_LOCAL_CANVASS);
}

// --- Maine ---
const ME_TABULATION = cite(
  '21-A M.R.S. § 722',
  'https://legislature.maine.gov/statutes/21-A/title21-Asec722.html',
  'Within 20 days after an election, the Secretary of State shall tabulate the election returns and submit a certified copy of the tabulation to the Governor.',
);

export function meCountyCertification(
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  const due = addDays(contest.date, 20);
  return computed(safeRollNext(due, holidays), ME_TABULATION);
}

// --- Missouri ---
const MO_LOCAL_CANVASS = cite(
  'RSMo 115.507.1',
  'https://revisor.mo.gov/main/OneSection.aspx?section=115.507',
  'Not later than the second Tuesday after the election, the verification board shall issue a statement announcing the results of each election held within its jurisdiction and shall certify the returns to each political subdivision and special district submitting a candidate or question at the election.',
);

export function moLocalCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  return computed(nthWeekdayAfter(contest.date, TUESDAY, 2), MO_LOCAL_CANVASS);
}

// --- Montana ---
const MT_LOCAL_CANVASS = cite(
  'MCA 13-15-401(1); 13-15-405(3)',
  'https://mca.legmt.gov/bills/mca/title_0130/chapter_0150/part_0040/section_0010/0130-0150-0040-0010.html',
  'The board of county canvassers shall meet within 14 days after each election to canvass the returns of all county, municipal, and special district elections conducted by the county election administrator.',
  '2021-01-01',
);

const MT_SCHOOL_CANVASS = cite(
  'MCA 20-3-321(1), 20-20-415, 20-20-416',
  'https://mca.legmt.gov/bills/mca/title_0200/chapter_0030/part_0030/section_0210/0200-0030-0030-0210.html',
  'The trustees shall canvass the votes at their first regular or special meeting after the tally and organize after the certificates of election are issued, but not later than 25 days after the election.',
);

export function mtLocalCertification(
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  const due = addDays(contest.date, 14);
  return computed(safeRollNext(due, holidays), MT_LOCAL_CANVASS);
}

export function mtSchoolCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') return null;
  return computed(addDays(contest.date, 25), MT_SCHOOL_CANVASS);
}

// --- New Jersey ---
const NJ_COUNTY_CANVASS = cite(
  'N.J.S.A. 19:19-1',
  'https://lis.njleg.state.nj.us/nxt/gateway.dll?f=templates&fn=default.htm&vid=Publish:10.1048/Enu',
  "The board of county canvassers of each county shall meet on the 15th day, after any such election, at 12 o'clock noon, at the courthouse of the county, for the purpose of checking the canvass which shall have been made by the county clerk from the statements of the district boards filed in his office as hereinbefore provided.",
);

export function njLocalCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  return computed(addDays(contest.date, 15), NJ_COUNTY_CANVASS);
}

// --- New Mexico ---
const NM_STATE_CANVASS = cite(
  'NMSA 1978, § 1-13-15(A)',
  'https://nmonesource.com/nmos/nmsa/en/item/4368/index.do',
  'A. The state canvassing board shall meet in the state capitol on the third Tuesday after each statewide election and proceed to approve the report of the canvass and declare the results of the election or nomination of each candidate voted upon by the entire state and by the voters of more than one county.',
);

export function nmLocalCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  return computed(nthWeekdayAfter(contest.date, TUESDAY, 3), NM_STATE_CANVASS);
}

// --- New York ---
const NY_COUNTY_STATEMENTS = cite(
  'N.Y. Elec. Law § 9-214',
  'https://www.nysenate.gov/legislation/laws/ELN/9-214',
  'The board of elections shall transmit to the secretary of state within twenty-five days after a general election, and within twenty days after a special election, a list of the names and residences of all persons determined by the canvassing board to be elected to any county office.',
);

export function nyGeneralCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') return null;
  return computed(addDays(contest.date, 25), NY_COUNTY_STATEMENTS);
}

// --- Oklahoma ---
const OK_COUNTY_CERTIFICATION = cite(
  '26 O.S. § 8-108',
  'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os26.pdf',
  'The county election board shall certify the list of successful candidates and issue certificates of election at 5:00 p.m. on the Friday next following the election.',
);

export function okLocalCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (
    contest.kind !== 'primary' &&
    contest.kind !== 'primary_runoff' &&
    contest.kind !== 'general'
  ) {
    return null;
  }
  return computed(firstWeekdayAfter(contest.date, FRIDAY), OK_COUNTY_CERTIFICATION);
}

// --- Oregon ---
const OR_COUNTY_CANVASS = cite(
  'ORS 254.545(3)',
  'https://www.oregonlegislature.gov/bills_laws/ors/ors254.html',
  'Not later than the 27th day after the election, the county clerk shall deliver a copy of the abstracts for other than county offices to the appropriate elections officials and shall sign and certify the record of votes cast.',
);

export function orLocalCertification(
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  const due = addDays(contest.date, 27);
  return computed(safeRollNext(due, holidays), OR_COUNTY_CANVASS);
}

// --- Pennsylvania ---
const PA_COUNTY_CANVASS = cite(
  '25 P.S. § 2642(k)',
  'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1937/0/0320..HTM',
  'To receive from district election officers the returns of all primaries and elections, to canvass and compute the same, and to certify, no later than the third Monday following the primary or election, the results thereof to the Secretary of the Commonwealth, as may be provided by law, and to such other authorities as may be provided by law.',
);

export function paCountyCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  return computed(nthWeekdayAfter(contest.date, MONDAY, 3), PA_COUNTY_CANVASS);
}

// --- South Carolina ---
const SC_PRIMARY_CANVASS = cite(
  'S.C. Code § 7-17-510',
  'https://www.scstatehouse.gov/code/t07c017.php',
  "The board of voter registration and elections for the counties shall convene a meeting on the Thursday next following the primary, before one o'clock p.m. of that day and shall organize as the county board of canvassers for primaries.",
);
const SC_GENERAL_CANVASS = cite(
  'S.C. Code § 7-17-10',
  'https://www.scstatehouse.gov/code/t07c017.php',
  "shall meet in some convenient place at the county seat on the Friday next following the election, before one o'clock in the afternoon of that day, and shall proceed to organize as the county board of canvassers.",
);

export function scLocalCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind === 'primary' || contest.kind === 'primary_runoff') {
    return computed(firstWeekdayAfter(contest.date, THURSDAY), SC_PRIMARY_CANVASS);
  }
  if (contest.kind === 'general' || contest.kind === 'general_runoff') {
    return computed(firstWeekdayAfter(contest.date, FRIDAY), SC_GENERAL_CANVASS);
  }
  return null;
}

// --- Tennessee ---
const TN_COUNTY_CANVASS = cite(
  'Tenn. Code Ann. § 2-8-101',
  'https://www.capitol.tn.gov/Bills/113/Bill/HB0001.pdf',
  'The county election commission shall meet at its office upon completion of its duties under § 2-8-104, but no later than the third Monday after the election, to compare the returns on the tally sheets and certify the official election results in writing.',
);

export function tnLocalCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  return computed(nthWeekdayAfter(contest.date, MONDAY, 3), TN_COUNTY_CANVASS);
}

// --- Vermont ---
const VT_PRIMARY_CANVASS = cite(
  '17 V.S.A. § 2368(2)',
  'https://legislature.vermont.gov/statutes/section/17/049/02368',
  'The canvassing committee for county offices, countywide public questions, and State Senator shall meet at 10:00 a.m. on the third day following the election.',
);
const VT_GENERAL_CANVASS = cite(
  '17 V.S.A. § 2592(g)',
  'https://legislature.vermont.gov/statutes/section/17/051/02592',
  'In the case of general or special elections, each canvassing committee shall meet at 10:00 a.m. one week after the day of the election and proceed to canvass the votes',
);

export function vtCountyCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind === 'primary') return computed(addDays(contest.date, 3), VT_PRIMARY_CANVASS);
  if (contest.kind === 'general') return computed(addDays(contest.date, 7), VT_GENERAL_CANVASS);
  return null;
}

// --- Washington ---
const WA_COUNTY_CANVASS = cite(
  'RCW 29A.60.190',
  'https://app.leg.wa.gov/RCW/default.aspx?cite=29A.60.190',
  'Ten days after a special election held in February or April, ten days after a presidential primary held pursuant to chapter 29A.56 RCW, fourteen days after a primary, or twenty-one days after a general election, the county canvassing board shall complete the canvass and certify the results.',
  '2019-07-28',
);

export function waCountyCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind === 'primary') return computed(addDays(contest.date, 14), WA_COUNTY_CANVASS);
  if (contest.kind === 'general') return computed(addDays(contest.date, 21), WA_COUNTY_CANVASS);
  return null;
}

// --- Wisconsin ---
const WI_COUNTY_CANVASS = cite(
  'Wis. Stat. § 7.60(5)(a)',
  'https://docs.legis.wisconsin.gov/statutes/statutes/7/ii/60',
  'Immediately following the canvass, the county clerk shall deliver or transmit a certified copy of each statement of the county board of canvassers no later than 14 days after a general election and no later than 10 days after a partisan primary.',
);

export function wiCountyCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind === 'primary') return computed(addDays(contest.date, 10), WI_COUNTY_CANVASS);
  if (contest.kind === 'general') return computed(addDays(contest.date, 14), WI_COUNTY_CANVASS);
  return null;
}

// --- Wyoming ---
const WY_COUNTY_CANVASS = cite(
  'Wyo. Stat. § 22-16-103(c)(i)',
  'https://wyoleg.gov/statutes/compress/title22.pdf',
  'The board shall meet at a time and place designated by the county clerk, but no later than the first Friday following the election;',
);
const WY_STATE_CANVASS = cite(
  'Wyo. Stat. § 22-16-118',
  'https://wyoleg.gov/statutes/compress/title22.pdf',
  'The state canvassing board shall meet no later than the second Wednesday following the election.',
);

export function wyLocalCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  return computed(firstWeekdayAfter(contest.date, FRIDAY), WY_COUNTY_CANVASS);
}

export function wyStateCertification(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') return null;
  return computed(nthWeekdayAfter(contest.date, WEDNESDAY, 2), WY_STATE_CANVASS);
}
