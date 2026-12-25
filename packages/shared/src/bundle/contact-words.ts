// The words an official contact point may be made of (B-contact_points, D-1125). A label, a role, a
// mailbox name, a handle or a path is taken only when every word is on a closed list, is a number, or
// belongs to the name of the unit itself, so a person's name is refused without knowing the person.

const list = (words: string): ReadonlySet<string> => new Set(words.trim().split(/\s+/));

/** What offices, bodies, desks, services and public places are called, and the words between. */
const OFFICE_WORDS = list(`
  absentee bills capitol chancery commissions coop course drain field golf ice measures orphans
  pantry party pay person rec tourist wills wwtp
  a academic access address addressing addresses accountability accountant accounting accounts acting action activities activity
  adjustment administration administrative administrator administrators admissions adult adults
  advisory affairs aging agencies agency agenda agendas agent agricultural agriculture aid air
  airport alderman aldermen aldermanic aldermanship alderperson alderwoman alert alerts all ambulance
  amendments and animal animals annex annual answering appeal appeals appellate application
  applications appointment appointments appraisal appraiser appraisers aquatic aquatics archives area
  arena arts assembly assemblymember assessing assessment assessments assessor assessors assistance
  assistant associate association at athletics attendance attorney attorneys attn attention
  auditing auditor auditors auditorium authority automated aviation bail ballot ballots basin beach
  benefits billing birth block board boards boating bond bonds bookkeeper box bookkeeping borough
  boroughs branch bridge bridges broadband budget building buildings bureau burgess burning
  bus buses business bylaw calendar campus canal care cemeteries cemetery census center centers
  central centre certificates chair chairman chairperson chairwoman chamber chambers chancellor
  charter chief child children childrens circuit cities citizen citizens city civic civil claims clerk
  clerks clinic closures coastal code codes collection collections collector collectors college
  combined commerce commission commissioner commissioners committee committeeperson committees common
  communicable communication communications community company complaint complaints compliance composting
  comptroller concerns conservation conservator consolidated constable constables constituent
  construction consumer contact contacts control controller cooperative coordinator coroner
  corporation correctional corrections correspondence council councillor councilman councilmember
  councilmembers councilor councilors councilperson councils councilwoman counsel counselor
  counselors counties county court courthouse courthouses courtroom courts credit crime criminal
  crisis cultural culture curator customer customers cyber dam data deaf death debt deed deeds
  defender defense delegate delinquent dental department departments depot deputies deputy design
  desk detention developer development dial dike direct director directors directory disability
  disabilities disease dispatch disposal distribution district districts division divisions dmv
  document documents dog dogs domestic drainage driver drivers drive drop dump early economic
  education egg elder elderly elected election elections elector electric electrical electricity elementary
  emergencies emergency employee employees employment energy enforcement engineer engineering
  engineers enrollment enterprise entry environment environmental equalization equipment estate
  ethics evaluation events exam examiner examiners executive exempt expressway extension facilities facility
  fair fairground fairgrounds fairs family farm farmers fax federal feedback fees ferry file finance finances
  financial fire firefighters firehouse fiscal fish fleet flood floodplain floor food for foreclosure
  forestry forms fraud free freeway front fuel fund funds games garage garbage gas gateway general
  geographic gis governance governing government governments governor governors grants greenways ground
  groundwater grounds guard guardian harbor harbormaster hazard hazardous hazards head headquarters
  health healthcare hearing hearings help helpdesk heritage high higher highway highways historic
  historical history hospital hospitals hotline hour hours house housing hr human humane hydrant i immunization
  impaired improvement improvements in incident incinerator independent indian industrial
  industry information infrastructure inquiries inquiry inspection inspections inspector inspectors
  institute insurance intake interim intermediate internal investigation investigations investigator
  irrigation issues it item items jail job jobs joint judge judges judicial jury justice justices juvenile
  k kindergarten kiosk labor laboratory lake lakes land landfill lands language large law leisure legal
  legislative legislature levee leisure level levy liaison librarian libraries library license licenses link links licensing
  lieutenant light lighting line lines lister listers literacy litigation livestock loan lobby local locks
  lost lot lots lower magistrate magistrates mail mailbox mailing mailroom main mains maintenance major
  management manager managers managing manufactured map mapping maps marina marine maritime market
  marriage marshal mass master material materials maternal mayor mayors meals media mediation medical meeting
  meetings member members memorial mental message messages meter meters metro metropolitan middle
  military mine mineral minerals mines mining minutes moderator monitoring mosquito motor mud multipurpose
  municipal municipality museum music national natural nature naturalization neighborhood neighborhoods
  network news no non notary notice notices noxious number numbers nurse nurses nursing nutrition occupational of
  office officer officers offices official officials oil ombudsman on online open operations operator
  option or order ordinance ordinances organization organizational other our outdoor outreach oversight
  overseer pageant paid parish parking parks parole partnership passport passports patrol pavilion payable
  payment payments payroll peace pension people pest permit permits permitting personnel petroleum
  pharmacy phone phones physical pier pipeline place plan planning plans plant plats plumbing po point
  police policy pollution pool pools port portal ports post postal pothole potholes power precinct
  precincts premises preparedness prescription presentations preservation president press prevention primary
  principal printing prison privacy probate probation problem procurement professional program
  programs project projects promotion properties property prosecuting prosecution prosecutor
  prosecutors protection protective prothonotary province psychiatric public publications pumping purchasing quality
  quarry question questions radio rail railroad ranger real receiving reception receptionist
  reclamation record recorder recorders recording records recovery recreation recreational recruiting
  recycling reeve referee refugee refuse regent regents region regional register registrar registrars
  registration registry regulation regulations regulator regulatory rehabilitation relations relay
  relief removal rental renewal repair repairs report reporting reports representative representatives
  request requests requisitions rescue research reservations reservoir resident residents resource
  resources response responsibility retirement returning revenue reverend review risk river riverfront road roads
  roadway roll room rural safe safety sales sanitary sanitation satellite savings scenic schedule scheduling school
  schools science seal seat secretary section security select selectboard selectman selectmen
  selectperson selectwoman senate senator senators senior seniors septic sergeant service services
  sewage sewer sewers sexton shelter sheriff sheriffs shop shore short sidewalk sidewalks sign signal signals signs site small snow social
  soil solicitor solid south spanish speaker special specialist sports stadium staff standards state statehouse states statewide station
  stations statistics status steward stormwater storm street streetlight streetlights streets student
  students substation substance suite superintendent superintendents superior supervising supervisor
  supervisors supervisory supply support supreme surface surveying surveyor surveyors switchboard system
  systems take tax taxes taxi taxation taxpayer tdd team technical technology telecommunications telephone
  temporary territory text the theater third tickets tip tips title titles to toll tolls tourism tow tower town towns township
  townships traffic training transfer transit translation transportation trash treasurer treasurers
  treasury treatment tree trees trial tribal tribunal truck trust trustee trustees tty tuition turnpike unclaimed
  underground undersheriff unified union united university unit units upper urban us use utilities
  utility vaccination valuation vector vehicle vehicles vendor vendors veteran veterans vice victim
  victims video village villages violations visitor visitors vital vocational volunteer volunteers
  voter voters voting ward wards warden wardens warrants waste wastewater water waters watershed waterway waterworks
  weather web webmaster website weed weeds weights welcome welfare well wellness wells west wetlands wide wildlife with witness women womens
  work workers workforce works yard year youth zone zoning zoo
  north northeast northwest east eastern northern southeast southern southwest western
  first second fourth fifth sixth seventh eighth ninth tenth eleventh twelfth
  one two three four five six seven eight nine ten
  phone voicemail telephone landlines dialup email
  mile square plaza avenue boulevard parkway
  dept depts bldg admin info govt gov
  facebook instagram youtube twitter linkedin nextdoor tiktok
`);

/** Official words that are family names too: beside a person's title they may be one ("Mayor Hall"). */
const ALSO_NAMES = list(`
  bond bridges chambers chancellor child church commons east fair field flood forest free hall head house
  lake land law lot major marina north page park parks pier plant pool post power seal sexton short
  small snow south steward storm street ward waters weed wells west yard
`);

/** The titles of one person. */
const PERSON_TITLES = list(`
  administrator alderman alderperson alderwoman assessor assistant attorney auditor chair chairman
  chairperson chairwoman chief clerk collector commissioner constable controller coroner councilman
  councilmember councilor councilperson councilwoman deputy director governor judge justice
  lieutenant magistrate manager marshal mayor member moderator officer president prosecutor recorder
  reeve registrar representative secretary selectman selectwoman senator sheriff solicitor
  superintendent supervisor surveyor treasurer trustee warden
`);

/** Kinds of government: what stands before and after the own part of a unit's name. */
const UNIT_WORDS = list(`
  the city town village township borough county parish municipality municipal plantation charter
  state commonwealth of and government consolidated unified metropolitan metro
`);

/** Words of an address of a site, a mailbox or an account beside the office words. */
const WEB_WORDS = list(`
  about assets connect contacting find inside interact location locations pubs ask askus asp aspx bin board boarddocs cfm citizen contactus content default documentcenter en
  faq faqs form form-builder forms go help home htm html index jsp list listing main media more my node o online p page pages
  php portal request search sitemap site sites start streams submit topic topics user view viewer visit watch your www
  agendacenter calendaraspx directory facebook townhall cityhall villagehall boroughhall countyhall
  webform webforms live videos us
`);

/** Mailbox and handle words that are too short, or too close to a name, to be found inside another word. */
const SHORT_WEB_WORDS = list(`
  pd fd ems so hr it pw dpw eoc oem isd usd cusd csd cisd k12 pio cob gis dmv us hoa rec dev ada311 311 911
  twp cnty co ci dept admin info
`);

const BLANK = /[^a-z0-9]+/;
const FORMAT = /\p{Cf}/gu;
const MARKS = /\p{M}/gu;
const NOT_LATIN = /[^\p{Script=Latin}\P{L}]/u;

/** True when a text has letters of another script, which can be drawn like the Latin ones. */
export function hasOtherScript(text: string): boolean {
  return NOT_LATIN.test(text.normalize('NFKC'));
}

/** A text as the rules read it: compatibility forms, accents and invisible characters gone, lower case. */
export function plainText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(FORMAT, '')
    .normalize('NFKD')
    .replace(MARKS, '')
    .replace(/[\u2018\u2019\u02bb\u02bc`\u00b4]/g, "'")
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim();
}

const SAME_WORD: Readonly<Record<string, string>> = {
  st: 'saint',
  ste: 'saint',
  mt: 'mount',
  ft: 'fort',
};

/** The words of a text: without its punctuation and a possessive ending. */
export function wordsOf(text: string): string[] {
  return plainText(text)
    .replace(/'s?\b/g, '')
    .replace(/&/g, ' and ')
    .replace(/\b([a-z])\.(?=[a-z]\b)/g, '$1')
    .split(BLANK)
    .filter((word) => word !== '');
}

const sameWord = (a: string, b: string): boolean => (SAME_WORD[a] ?? a) === (SAME_WORD[b] ?? b);

const isNumber = (word: string): boolean => /^\d{1,4}(?:st|nd|rd|th|[a-z])?$/.test(word);
const isRoman = (word: string): boolean => /^(?:i{1,3}|iv|vi{0,3}|ix|x)$/.test(word);

/**
 * The own part of a unit's name: "Fixture" of "Town of Fixture" and of "Fixture Fire Protection
 * District No 3". Empty when the name is made of official words alone ("Water District 3").
 */
export function unitCore(name: string): string[] {
  const words = wordsOf(name);
  let from = 0;
  let to = words.length;
  while (from < to && UNIT_WORDS.has(words[from] ?? '')) {
    from += 1;
  }
  while (to > from) {
    const last = words[to - 1] ?? '';
    if (!OFFICE_WORDS.has(last) && !isNumber(last)) {
      break;
    }
    to -= 1;
  }
  return words.slice(from, to);
}

/** Where `core` stands in `words` from `at` on, or -1. */
function coreAt(words: readonly string[], core: readonly string[], at: number): number {
  for (let from = at; core.length > 0 && from + core.length <= words.length; from += 1) {
    if (core.every((word, index) => sameWord(word, words[from + index] ?? ''))) {
      return from;
    }
  }
  return -1;
}

/** Words that make a telephone or an address somebody's own. */
const OWN =
  '(?:home|homes|cell|cells|cellular|cellphones?|mobile|mobiles|residences?|residential|resides?|lives|personal|private|farm|house|evenings?|nights?|weekends?|hm|celular|movil|casa|domicilio)';

/** Official phrases with one of those words in them. */
const OFFICIAL_PHRASES = new RegExp(
  `\\b(?:${[
    '(?:nursing|county|veterans|soldiers|state veterans|funeral|group|childrens) homes?(?! (?:phone|number|address)? ?(?:of|for) )',
    'home (?:rule|health|economics|page|occupation|occupations|inspection|inspections|repair|improvement)',
    'home address assignment',
    'homestead',
    'mobile (?:homes?|library|unit|mail unit|food|app|friendly|clinic|crisis|integrated health|command)',
    'mobile number for (?:text )?alerts',
    'cell towers?',
    'ada(?= (?:coordinator|compliance|accessibility))',
    '4 h(?= (?:extension|office|program))',
    'co op',
    'washington dc',
    'personal property',
    'private (?:roads?|wells?|well line|sewage|schools?|property|septic)',
    'farm (?:to market|bureau|service agency|service)',
    '(?:fire|court|state|white|station|opera|custom|customs|school|power|pump|open) house',
    'house (?:of (?:representatives|delegates)|district|clerk|speaker)',
  ].join('|')})\\b`,
  'g',
);

const KING =
  /\b(?:rev )?(?:dr )?martin luther king(?: jr)?\b|\b(?:rev )?dr king(?= (?:jr )?(?:drive|boulevard|avenue|street|way|parkway)\b)/g;

/** Marks a place in a text that an official phrase or the unit's name took. */
const TAKEN = 'office';

/** A text as single words between single blanks, its official phrases replaced by a plain word. */
export function withoutPhrases(text: string): string {
  return wordsOf(text).join(' ').replace(OFFICIAL_PHRASES, TAKEN).replace(KING, TAKEN);
}

export const OWN_WORD = new RegExp(`\\b${OWN}\\b`);

/**
 * `words` without the unit's name. A name that is one of the words for a private line ("Mobile",
 * "Home") counts only beside the kind of the unit: "City of Mobile", "Mobile County".
 */
export function withoutUnit(words: readonly string[], core: readonly string[]): string[] {
  const guarded = OWN_WORD.test(core.join(' '));
  const left: string[] = [];
  let at = 0;
  for (;;) {
    const found = coreAt(words, core, at);
    if (found === -1) {
      return [...left, ...words.slice(at)];
    }
    const end = found + core.length;
    const beside =
      (words[found - 1] === 'of' && UNIT_WORDS.has(words[found - 2] ?? '')) ||
      /^(?:city|county|town|township|village|borough|parish)$/.test(words[end] ?? '');
    left.push(
      ...words.slice(at, found),
      ...(guarded && !beside ? words.slice(found, end) : [TAKEN]),
    );
    at = end;
  }
}

const NAVIGATION =
  /\bhome\b(?= ?\|? ?(?:about|contact|news|departments|government|menu|services|calendar|residents)\b)/g;

/**
 * A quote in plain letters with its punctuation, and without the places where a word for a private
 * line is official: a nursing home, a page's menu, the City of Mobile.
 */
export function withoutOfficialPhrases(quote: string, core: readonly string[]): string {
  const plain = plainText(quote).replace(OFFICIAL_PHRASES, TAKEN).replace(NAVIGATION, TAKEN);
  const name = core.join(' ');
  if (!OWN_WORD.test(name)) {
    return plain;
  }
  const kind = '(?:city|county|town|township|village|borough|parish)';
  return plain.replace(new RegExp(`\\b(?:${kind} of ${name}|${name} ${kind})\\b`, 'g'), TAKEN);
}

/** The words of a text that a check for private lines and for official words reads. */
export function readWords(text: string, core: readonly string[]): string[] {
  return withoutUnit(withoutPhrases(text).split(' '), core).filter((word) => word !== '');
}

/** True when a word for a private line, or one for the hours one is answered, is left in a label or role. */
export function hasOwnWord(text: string, core: readonly string[]): boolean {
  const words = readWords(text, core);
  return OWN_WORD.test(words.join(' ')) || afterHours(words);
}

/** "After hours" is a desk's only with what the desk is for: "after-hours water emergencies". */
function afterHours(words: readonly string[]): boolean {
  return (
    /\bafter (?:hours|\d)/.test(words.join(' ')) &&
    !words.some((word) =>
      /^(?:emergency|emergencies|breaks|utility|utilities|dispatch|police)$/.test(word),
    )
  );
}

const LETTERED =
  /^(?:ward|district|division|place|seat|zone|precinct|building|room|suite|section|unit|region|position|post|area|part|department|plan|title|floor|box|drawer|zone|subdistrict|line)$/;
const BESIDE_WORDS = list(`after water breaks supervisors chief codes`);

/** True when every word of `words` is an official one, a number, or the letter of a ward or room. */
export function allOfficial(words: readonly string[]): boolean {
  return words.every(
    (word, at) =>
      OFFICE_WORDS.has(word) ||
      ALSO_NAMES.has(word) ||
      BESIDE_WORDS.has(word) ||
      isNumber(word) ||
      ((/^[a-z]$/.test(word) || isRoman(word)) && LETTERED.test(words[at - 1] ?? '')),
  );
}

/** True for "Mayor Hall", "Page, Clerk": a title beside a word that is a family name too, and nothing else. */
function titleAndName(text: string, words: readonly string[]): boolean {
  const said = words.at(-1) === 'office' ? words.slice(0, -1) : words;
  const [first = '', second = ''] = words;
  return (
    (ALSO_NAMES.has(said.at(-1) ?? '') && PERSON_TITLES.has(said.at(-2) ?? '')) ||
    (ALSO_NAMES.has(first) && PERSON_TITLES.has(second) && /^[^\s,]+\s*,/.test(text.trim()))
  );
}

/** A building named after somebody: up to six words before one of these. */
const NAMED_BUILDING =
  /((?:[a-z0-9]+ ){1,6})(?:annex|auditorium|building|bldg|center|centre|complex|courthouse|library|plaza|school|schools)\b/;

/**
 * A text whose words are official, are the unit's name, or name a building in the very words of the
 * unit's own site (`ownQuote`, null when the source is another site).
 */
export function isOfficialText(
  text: string,
  core: readonly string[],
  ownQuote: string | null = null,
): boolean {
  if (hasOtherScript(text)) {
    return false;
  }
  const words = readWords(text, core);
  if (titleAndName(text, words)) {
    return false;
  }
  if (allOfficial(words)) {
    return true;
  }
  const building = ownQuote === null ? null : NAMED_BUILDING.exec(words.join(' '));
  if (building === null || ownQuote === null) {
    return false;
  }
  // The name must stand in the quote as it stands in the text, and no title of an office with it.
  const [named, before = ''] = building;
  return (
    !before
      .trim()
      .split(' ')
      .some((word) => PERSON_TITLES.has(word)) &&
    readWords(ownQuote, core).join(' ').includes(named) &&
    allOfficial(readWords(words.join(' ').replace(named, TAKEN), []))
  );
}

/** Words that name a campaign, a candidate or a gift to one. */
const CAMPAIGN =
  /(?:^|[^a-z])(?:re-?)?(?:vote(?!r|d)|elect(?!ion|ed|or|ric))|friends-?_?of|committee-?_?(?:to|for)|campaign|candidate|candidacy|donat(?:e|ion)|actblue|winred|anedot|(?:for|4)[-_.]?(?:mayor|council|sheriff|congress|senat|house(?!ing)|judge|justice|clerk|commission|trustee|supervisor|school|assembly|governor|treasurer|assessor|attorney|coroner|alder|select|auditor|recorder|constable|president|board)/i;

/** True when an address or a text is a campaign's. */
export function isCampaign(text: string): boolean {
  return CAMPAIGN.test(text.replace(/([a-z])([A-Z])/g, '$1-$2')) || CAMPAIGN.test(text);
}

const LONG_WORDS: ReadonlySet<string> = new Set(
  [...OFFICE_WORDS, ...WEB_WORDS].filter(
    (word) => (word.length >= 4 || word === 'tax' || word === 'law') && /^[a-z]+$/.test(word),
  ),
);
const JOINING = list(`of and the`);
// Never read in a mailbox or a handle: they are names, or make a campaign's.
const NEVER_WEB = list(
  `page hall park church forest street for vote elect friends committee select guard people chancellor house`,
);

/** True when `word` is official words written together: "townclerk", "citycouncil", "fixturetown". */
function isJoined(word: string, core: string, state: string | null): boolean {
  if (word.length > 60) {
    return false;
  }
  // reach[i]: 1 when the first i letters can be read, 2 when the unit's name is among them.
  const reach = new Uint8Array(word.length + 1);
  reach[0] = 1;
  for (let at = 0; at < word.length; at += 1) {
    const now = reach[at] ?? 0;
    if (now === 0) {
      continue;
    }
    for (let end = at + 1; end <= word.length; end += 1) {
      const piece = word.slice(at, end);
      if (core !== '' && piece === core) {
        reach[end] = 2;
      } else if (
        (LONG_WORDS.has(piece) && !NEVER_WEB.has(piece)) ||
        (at > 0 && JOINING.has(piece)) ||
        /^\d{1,3}$/.test(piece) ||
        (now === 2 && end === word.length && (piece === state || SHORT_WEB_WORDS.has(piece)))
      ) {
        reach[end] = Math.max(reach[end] ?? 0, now);
      }
    }
  }
  return (reach[word.length] ?? 0) > 0;
}

/** The unit as addresses of sites, mailboxes and accounts write it. */
export type WebUnit = { readonly core: readonly string[]; readonly states: readonly string[] };

/** The ways a state is written at the end of an address: "nc", "northcarolina". */
export function webUnit(name: string, state: string | null): WebUnit {
  const long = state === null ? undefined : STATE_NAMES[state.toUpperCase()];
  return {
    core: unitCore(name),
    states: [
      ...(state === null ? [] : [state.toLowerCase()]),
      ...(long === undefined ? [] : [long.replaceAll(' ', '')]),
    ],
  };
}

function webWords(text: string): string[] {
  return plainText(
    text.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2'),
  )
    .replace(/'/g, '')
    .split(BLANK)
    .filter((word) => word !== '');
}

/**
 * True when a mailbox name, a handle or one part of a path is made of official words and the unit's
 * name alone. `strict` leaves out the words that are a family name too and those of a page's address.
 */
export function isOfficialSlug(text: string, unit: WebUnit, strict: boolean): boolean {
  if (hasOtherScript(text)) {
    return false;
  }
  const words = withoutUnit(webWords(text), OWN_WORD.test(unit.core.join(' ')) ? [] : unit.core);
  const joined = unit.core.join('');
  return (
    words.length > 0 &&
    words.every((word, at) => {
      if (word === 'hall' && UNIT_WORDS.has(words[at - 1] ?? '')) {
        return true;
      }
      if (/^\d{1,8}$/.test(word) || word === joined || unit.states.includes(word)) {
        return true;
      }
      if (strict && NEVER_WEB.has(word)) {
        return false;
      }
      return (
        OFFICE_WORDS.has(word) ||
        (!strict && word.length > 5 && word.endsWith('s') && OFFICE_WORDS.has(word.slice(0, -1))) ||
        SHORT_WEB_WORDS.has(word) ||
        (!strict && (WEB_WORDS.has(word) || ALSO_NAMES.has(word))) ||
        isNumber(word) ||
        [null, ...unit.states].some((state) => isJoined(word, joined, state))
      );
    })
  );
}

/** True when a handle holds the unit's own name; always true for a unit without one. */
export function namesUnit(text: string, unit: WebUnit): boolean {
  const joined = unit.core.join('');
  return webWords(text).join('').includes(joined);
}

/** The states and territories by postal code, in lower case. */
export const STATE_NAMES: Readonly<Record<string, string>> = {
  AL: 'alabama',
  AK: 'alaska',
  AS: 'american samoa',
  AZ: 'arizona',
  AR: 'arkansas',
  CA: 'california',
  CO: 'colorado',
  CT: 'connecticut',
  DE: 'delaware',
  DC: 'district of columbia',
  FL: 'florida',
  GA: 'georgia',
  GU: 'guam',
  HI: 'hawaii',
  ID: 'idaho',
  IL: 'illinois',
  IN: 'indiana',
  IA: 'iowa',
  KS: 'kansas',
  KY: 'kentucky',
  LA: 'louisiana',
  ME: 'maine',
  MD: 'maryland',
  MA: 'massachusetts',
  MI: 'michigan',
  MN: 'minnesota',
  MS: 'mississippi',
  MO: 'missouri',
  MT: 'montana',
  NE: 'nebraska',
  NV: 'nevada',
  NH: 'new hampshire',
  NJ: 'new jersey',
  NM: 'new mexico',
  NY: 'new york',
  NC: 'north carolina',
  ND: 'north dakota',
  MP: 'northern mariana islands',
  OH: 'ohio',
  OK: 'oklahoma',
  OR: 'oregon',
  PA: 'pennsylvania',
  PR: 'puerto rico',
  RI: 'rhode island',
  SC: 'south carolina',
  SD: 'south dakota',
  TN: 'tennessee',
  TX: 'texas',
  UT: 'utah',
  VT: 'vermont',
  VI: 'virgin islands',
  VA: 'virginia',
  WA: 'washington',
  WV: 'west virginia',
  WI: 'wisconsin',
  WY: 'wyoming',
};
