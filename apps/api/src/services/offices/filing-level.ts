// L-election-office: whose election office a filing text or a state's own rules point to.

/** The government whose desk is named: the office's own unit, its county or its state. */
export type FilingLevel = 'own' | 'county' | 'state';

/** The kinds of a local government whose offices may be filed for with its county. */
type LocalKind = 'city' | 'township' | 'school_district';

type Said = FilingLevel | 'nobody' | null;

const STATE_OFFICER =
  /secretary of (?:the )?(?:state|commonwealth)|state (?:board of elections?(?: commissioners)?|elections? board|elections? commission|board)\b|department of elections office.*|department of (?:elections|state)|(?:indiana|state) election division|director of elections|lieutenant governor|^(?:the )?office of elections$|^the office of the elections commission$/g;

const COUNTY_OFFICER =
  /\bcounty\b|supervisor of elections|circuit clerk|^the (?:local )?board of elections$|^the election administrator$/;

const LOCAL_OFFICER = new RegExp(
  [
    // "the city clerk", "the municipal finance officer", "the school district business manager"
    String.raw`\b(?:city|town|township|village|municipal|borough|district)(?: elections?)? (?:clerk|recorder|secretary|auditor|manager|administrator|treasurer|finance officer|business manager|official|officer|superintendent|elections division)\b`,
    // "the clerk of the political subdivision", "the secretary of the board of education"
    String.raw`\b(?:clerk|secretary|manager|president|registrars? of voters)(?: of the party)? (?:of|in) the (?:[a-z]+ )?(?:board|district|municipality|political subdivision|council|commissioners|town|city)\b`,
    String.raw`^the (?:clerk|mayor|secretary of the district)$`,
    String.raw`\bdesignated election official\b`,
    String.raw`\bmunicipality's election superintendent\b`,
    String.raw`\bboard of canvassers\b`,
    String.raw`^(?:the )?(?:honolulu elections division|district of columbia board of elections)$`,
    String.raw`^the board of election commissioners\b`,
    String.raw`\bcity board of (?:elections|election commissioners)\b`,
    String.raw`^the board of elections in the city of\b`,
  ].join('|'),
);

/** An officer of the county or of its court who is not its election office. */
const OTHER_OFFICER =
  /clerk of court|judge of probate|\bcounty judge\b|school superintendent|clerk of the board of supervisors|officer for the community college/;

/** A party's officer takes the papers of its primary; that says nothing of a public office. */
const PARTY_OFFICER = /\bchair(?:man)?\b|executive committee/;

/**
 * Whose officer takes the filing, by the words of the filing rule. Null where they name nobody, as
 * "the proper election authority"; nobody where the officer is no election office, or where the text
 * leaves open whether it is the local officer or the county's.
 */
export function filingLevelSaid(text: string | null): Said {
  if (text === null || PARTY_OFFICER.test(text.toLowerCase())) {
    return null;
  }
  const words = text.toLowerCase().replaceAll('’', "'");
  if (OTHER_OFFICER.test(words)) {
    return 'nobody';
  }
  const rest = words.replaceAll(STATE_OFFICER, '-');
  const county = COUNTY_OFFICER.test(rest);
  if (LOCAL_OFFICER.test(rest)) {
    return county ? 'nobody' : 'own';
  }
  // "The county auditor, or the Secretary of State where the district lies in more than one county":
  // a county is only ever named where it is the only one.
  return county ? 'county' : rest === words ? null : 'state';
}

/**
 * The states whose rules (packages/rules) send the candidates for a kind of local office to an
 * officer of the county. No special districts: the one county of such a district is never certain.
 */
const COUNTY_TAKES: Readonly<Record<string, readonly LocalKind[]>> = {
  AR: ['city', 'school_district'], // Ark. Code 14-42-206(b)(1), 6-14-111(a)(1)
  CA: ['school_district'], // Elec. Code 10510(a), 10603
  FL: ['school_district'], // s. 105.031(1), F.S.
  GA: ['school_district'], // O.C.G.A. 21-2-132(c)(2)
  IA: ['city'], // Iowa Code 376.4(1)(a)
  IN: ['city', 'township', 'school_district'], // IC 3-8-2-5, 3-8-2-6
  KS: ['city', 'township', 'school_district'], // K.S.A. 25-21a03(b), 25-208, 25-2010
  KY: ['city', 'school_district'], // KRS 83A.045(1)(a), 118.365(2)
  MD: ['school_district'], // Elec. Law 5-302(c)(1)
  MS: ['school_district'], // Miss. Code 37-5-9, 37-7-225
  MT: ['city'], // MCA 13-10-201(2)(b)
  NC: ['city', 'school_district'], // G.S. 163-294.2, 115C-37(a)
  NE: ['city', 'township', 'school_district'], // Neb. Rev. Stat. 32-607(2)(b) to (d)
  NM: ['school_district'], // NMSA 1-1-5.9(C)
  NV: ['school_district'], // NRS 386.250(2)
  OH: ['city', 'township', 'school_district'], // R.C. 3513.05, 3513.251, 3513.253, 3513.254
  OK: ['city', 'school_district'], // State Election Board packet; 26 O.S. 13A-105
  OR: ['school_district'], // ORS 255.005(5)
  PA: ['city', 'township', 'school_district'], // 25 P.S. 2873(a)
  TN: ['city', 'school_district'], // Tenn. Code 2-5-104(a), (c)
  UT: ['school_district'], // Utah Code 20A-9-101(6)(c)
  VA: ['city', 'school_district'], // Code of Virginia 24.2-505(C)
  WA: ['city', 'school_district'], // RCW 29A.24.070
  WV: ['school_district'], // W. Va. Code 3-5-7(b)(2)
  WY: ['school_district'], // W.S. 22-22-202(a)
};

/** The states whose county desk on file is another office than the one that takes candidates' papers. */
const COUNTY_DESK_IS_ANOTHER = ['AL', 'LA'];

/**
 * Whose election office is named for an office (L-election-office, rules 3 to 6); null for nobody.
 * The text the office's page shows decides, then its filing rules where they agree, then the table.
 */
export function filingLevelOf(input: {
  unitKind: string;
  state: string;
  officeText: string | null;
  trackTexts: readonly string[];
}): FilingLevel | null {
  const { unitKind, state } = input;
  if (unitKind === 'state') {
    return 'state';
  }
  const ofTracks = new Set(input.trackTexts.map(filingLevelSaid).filter((said) => said !== null));
  const said =
    filingLevelSaid(input.officeText) ??
    (ofTracks.size > 1 ? 'nobody' : ([...ofTracks][0] ?? null));
  if (said === 'state') {
    return 'state';
  }
  if (unitKind === 'county') {
    return COUNTY_DESK_IS_ANOTHER.includes(state) ? null : 'own';
  }
  const level =
    said ??
    ((COUNTY_TAKES[state] as readonly string[] | undefined)?.includes(unitKind) ? 'county' : 'own');
  if (level === 'nobody' || state === 'LA') {
    return null;
  }
  return level === 'county' && COUNTY_DESK_IS_ANOTHER.includes(state) ? null : level;
}
