// Content-based page router and four row-level content checks for governing-body discovery.
// Scores downloaded pages of a confirmed site by on-page roster signals, selects up to two best
// candidate pages, refuses template filler pages, strips street/home address lines before reader
// handoff, and filters candidate rows on four checks (right government, right board, member not
// staff, elected not appointed). Pure, in-memory only.
import { load } from 'cheerio';
import { holderName } from '../../../sources/state-local-rosters/types.ts';
import {
  isForeignSchoolCommitteeHeading,
  readBoardSizeFromPages,
  sliceTextForSchoolDistrict,
} from './board-size.ts';

export type RouterUnitKind =
  'city' | 'township' | 'county' | 'school_district' | 'special_district';

export type RouterUnit = {
  readonly name: string;
  readonly kind: RouterUnitKind;
  readonly state: string;
  readonly county?: string | null;
  readonly functionName?: string | null;
};

export type RouterLawOffice = {
  readonly slug: string;
  readonly officeType: string;
  readonly electedBoard: boolean;
  /** True when the statutory law record confirms this office is elected. */
  readonly elected?: boolean;
};

export type RouterLaw = {
  readonly outcome: 'offices' | 'not_elected';
  readonly offices: readonly RouterLawOffice[];
};

export type DownloadedPage = {
  readonly url: string;
  readonly html: string;
};

export type PageSignals = {
  readonly ruleA: number;
  readonly personRoleCount: number;
  readonly personCount: number;
  readonly ownBody: boolean;
  readonly otherBody: boolean;
  readonly agenda: boolean;
  readonly isHome: boolean;
  readonly chars: number;
  readonly people: readonly string[];
  readonly isFiller: boolean;
  readonly subjectOther?: boolean;
};

export type ParsedRosterRow = {
  readonly person: readonly [string, string];
  readonly lineIndex: number;
  readonly line: string;
  readonly role: string;
  readonly roleType: 'staff' | 'seat' | 'soft' | 'listed';
  readonly heading: string;
  readonly realHeading: boolean;
  /** Member-town or geographic sub-group label when listed under a grouped committee heading. */
  readonly groupLabel?: string;
};

export type CheckedRosterRow = {
  readonly url: string;
  readonly person: readonly [string, string];
  readonly role: string;
  readonly heading: string;
  readonly government: string | null;
  readonly body: string | null;
  readonly staff: string | null;
  readonly appointed: string | null;
};

export type RouteAndCheckResult = {
  readonly send: readonly string[];
  readonly rows: readonly CheckedRosterRow[];
  readonly kept: readonly CheckedRosterRow[];
};

const STATE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawaii',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Louisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Michigan',
  MN: 'Minnesota',
  MS: 'Mississippi',
  MO: 'Missouri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'New Hampshire',
  NJ: 'New Jersey',
  NM: 'New Mexico',
  NY: 'New York',
  NC: 'North Carolina',
  ND: 'North Dakota',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregon',
  PA: 'Pennsylvania',
  RI: 'Rhode Island',
  SC: 'South Carolina',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'West Virginia',
  WI: 'Wisconsin',
  WY: 'Wyoming',
  DC: 'District of Columbia',
});

const TEMPLATE_FILLER_PATTERNS: readonly RegExp[] = [
  /\blorem\s+ipsum\b/i,
  /\bdolor\s+sit\s+amet\b/i,
  /\bconsectetur\s+adipiscing\b/i,
  /\bsed\s+do\s+eiusmod\b/i,
  /\but\s+labore\s+et\s+dolore\b/i,
  /\bquis\s+nostrud\s+exercitation\b/i,
  /\bduis\s+aute\s+irure\b/i,
  /\bexcepteur\s+sint\s+occaecat\b/i,
  /\bvestibulum\s+ante\s+ipsum\b/i,
  /\bpellentesque\s+habitant\b/i,
];

/** True when page text contains placeholder Latin template filler. */
export function isTemplateFillerPage(text: string): boolean {
  let matches = 0;
  for (const pattern of TEMPLATE_FILLER_PATTERNS) {
    if (pattern.test(text)) matches += 1;
    if (matches >= 2 || /\blorem\s+ipsum\b/i.test(text)) return true;
  }
  return false;
}

const STREET_ADDRESS_LINE =
  /\b\d{1,6}\s+(?:(?:N|S|E|W|NE|NW|SE|SW|North|South|East|West)\.?\s+)?[A-Za-z0-9.'-]{2,}(?:\s+[A-Za-z0-9.'-]{2,}){0,3}\s+(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Boulevard|Ct|Court|Pl|Place|Cir|Circle|Way|Hwy|Highway|Pkwy|Parkway|Trl|Trail|Ter|Terrace|Sq|Square|Loop|Pike|Turnpike|Tpke|Alley|Pass|Crossing|Xing|Run)\b\.?(?:\s*(?:,|#|Apt\.?|Suite|Ste\.?|Unit|Bldg\.?|\d{5}))?/i;

const PO_BOX_ZIP_LINE =
  /\b(?:P\.?\s*O\.?|Post\s+Office)\s+(?:Box|Drawer)\s+[A-Za-z0-9-]+(?:\s*,?\s*[A-Za-z .'-]+,?\s+[A-Z]{2}\s+\d{5})?/i;

const STREET_WITH_UNIT_AND_ZIP =
  /\b\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){1,5},?\s+[A-Za-z .'-]+,?\s+[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/;

/** True when a single line contains a street or home postal address. */
export function hasStreetOrHomeAddress(line: string): boolean {
  return (
    STREET_ADDRESS_LINE.test(line) ||
    PO_BOX_ZIP_LINE.test(line) ||
    STREET_WITH_UNIT_AND_ZIP.test(line)
  );
}

/** Drops any line containing a street or home postal address before reader handoff. */
export function stripAddressLines(lines: readonly string[]): string[] {
  return lines.filter((line) => !hasStreetOrHomeAddress(line));
}

const STRONG_HEADING =
  /\b(?:board of (?:\w+ )?(?:supervisors|commissioners|education|directors|trustees|alder\w+|select\w+|freeholders|regents|governors|legislators|representatives|burgesses|managers|control)|(?:city|town|village|borough|township|county|common|municipal|metro\w*|parish|consolidated) (?:council|board|commission(?:ers)?|legislature|trustees|supervisors|assembly)|township committee|school (?:board|committee)|select ?board|fiscal court|commissioners'? court|quorum court|police jury|governing (?:board|body)|mayor (?:and|&|\/)|mayor$|^(?:the |our |your )?(?:board|council|commission|commissioners|trustees|supervisors|directors|mayor|members)$|(?:board|council) ?members|elected (?:officials|officers)|(?:town|city|village|county|township|borough|public|local) (?:officials|officers)|city council|meet (?:the|your|our) (?:board|council|trustees|commission\w*))\b/i;

const OTHER_BODY =
  /\b(?:planning|zoning|library|parks?|recreation|appeals|adjustments?|historic\w*|preservation|advisory|housing|foundation|chamber|forestry|tree|cemetery|ethics|arts?|airport|personnel|civil service|human (?:rights|relations)|youth|senior|beautification|design|tourism|economic|redevelopment|health|equalization|elections?|staff|police|fire|public works|utilit\w*|employment|jobs?|history|candidates?|former|past|scholarship|booster|alumni|pta|pto)\b/i;

const AGENDA_HEADING =
  /\b(?:agendas?|minutes|agenda ?center|packets?|news|events?|calendar|press|notices?|archive\w*|bids?|ordinances?|resolutions?|polic(?:y|ies)|privacy|terms)\b/i;

const ROLE_A =
  /\b(?:mayor|council ?(?:member|man|woman|person)|alder\w+|trustee|supervisor|commissioner|select(?:man|men|person)|chair\w*|president|director|member|treasurer|secretary|ward|district|seat|position \d|term)\b/i;

const NAME_A = /\b[A-Z][a-z]+(?: [A-Z]\.?| “?[A-Z][a-z]+”?)? [A-Z][a-zA-Z'’-]{2,}\b/;

const ROLE_B =
  /\b(?:mayor(?: pro[- ]?tem\w*)?|(?:vice|deputy) mayor|council(?:l?or| ?member| ?man| ?woman| ?person)s?|alder(?:man|men|woman|person)s?|trustees?|supervisors?|commissioners?|select ?(?:man|men|woman|person|board)|freeholder|burgess|juror|chair(?:man|woman|person)?|president|director|board member|member|treasurer|secretary|clerk|reeve|legislator|representative|ward (?:\d+|[ivx]+|one|two|three|four|five|six)|district (?:\d+|[a-g]|one|two|three|four|five|six|seven)|seat (?:\d+|[a-z])\b|position (?:\d+|#)|place \d+|zone \d+|division \d+|subdistrict|area \d+|at[- ]large|term (?:exp|end|of|:)\w*|expires?|elected)\b/i;

const STAFF_TITLE =
  /\b(?:manager|administrator|administrative|superintendent|assistant|asst\.? (?:city|town|to)|coordinator|inspector|foreman|operator|specialist|engineer|attorney|solicitor|counsel|lawyer|auditor(?! general)|accountant|bookkeeper|chief|ceo|cfo|coo|cio|cto|officer(?! of the board)|director of|executive director|general manager|principal|teacher|librarian|custodian|technician|supervisor of|deputy clerk|receptionist|planner|building official|public works|recording secretary|board secretary|staff|consultant|dispatcher|marshal|constable|finance director|chancellor|provost|dean|bursar|registrar|faculty|counselor|coach|cabinet|(?:board|district) liaison|ex[- ]?officio|non[- ]?voting|(?:college|campus|university|district) president|president (?:of the college|(?:&|and|\/) (?:ceo|superintendent))|(?:vice|associate|assistant) president (?:of|for)|student (?:board |school board )?(?:member|trustee|representative|liaison)|(?:streets?|water|sewer|electric|utility|utilities|parks?|recreation|maintenance|cemetery|office|library|it|hr|human resources) (?:supervisor|director|commissioner|department))\b/i;

// Unambiguous staff or non-voting roles that never represent an elected seat even when the line
// also mentions president, trustee, chair, director or member (e.g. "Superintendent / President",
// "Vice President of Student Services", "Student Trustee", "Assistant to the Board President",
// "Judicial Assistant", "Court Administrator").
const HARD_STAFF_ROLE =
  /(?:to the (?:mayor|board|council|supervisor|superintendent|president|judge)|supervisor.?s? secretary|mayor.?s? secretary|superintendent.?s? (?:secretary|office)|recording secretary|board secretary|\bjudicial assistant\b|\bcourt (?:administrator|coordinator|reporter)\b|\blaw clerk\b|\bstaff attorney\b|\bbailiff\b|\bclerk of (?:the )?(?:state |county |district |superior |circuit |municipal |probate )?court\b|\bsuperintendent\b|\b(?:vice |assistant |associate |building |school )?principal\b|\bprovost\b|\b(?:vice )?chancellor\b|\b(?:associate |assistant )?dean\b|\b(?:ceo|cfo|coo|cio|cto)\b|\b(?:college|campus|university) president\b|\bpresident (?:of the college|(?:&|and|\/) (?:ceo|superintendent))\b|\b(?:vice|associate|assistant) president (?:of|for)\b|\b(?:vice|associate|assistant) president,\s*(?:academic|student|business|finance|administrative|human|instruction|operations|institutional)\b|\bstudent (?:board |school board )?(?:member|trustee|representative|liaison)\b|\b(?:ex[- ]?officio|non[- ]?voting)\b|\bexecutive director\b|\bdirector of\b|\bgeneral manager\b|\bbusiness (?:manager|administrator)\b)/i;

/** Stop words that disqualify a one-person county or town officer from passing on the own site alone. */
const SINGLE_OFFICER_STOP_WORDS =
  /\b(?:deputy|assistant|asst\.?|acting|interim|appointed|executive\s+assistant|office\s+of|city\s+manager|town\s+manager|administrator|pro\s+tem\w*)\b/i;

// Section headings that introduce administrative or school/college staff rather than a board.
const STAFF_HEADING =
  /\b(?:department heads?|departments?|administration|administrative team|management|personnel|office staff|employees|staff directory|district staff|school staff|faculty|superintendent(?:'s|’s)?(?: office)?|central office|district office|(?:executive |senior |district |school |college )?(?:cabinet|leadership team)|(?:district|senior|executive|school) leadership|executive directors?|principals?|building principals?|deans?)\b/i;

const SOFT_TITLE =
  /\b(?:clerk|treasurer|secretary|assessor|collector|recorder|fiscal officer|judge|comptroller|controller|registrar|moderator)\b/i;

const SEAT_TITLE =
  /\b(?:mayor|council(?:l?or| ?member| ?man| ?woman| ?person)?s?|alder\w+|trustees?|supervisors?|commissioners?|select ?(?:man|men|woman|person|board)\w*|freeholder|burgess|juror|chair(?:man|woman|person)?|president|director|board member|member|regent|legislator|representative)\b/i;

const SEAT_ROLE_STRICT =
  /\b(?:mayor|vice mayor|council ?(?:member|man|woman|person)s?|council(?:l)?or|alder\w+|trustee|supervisor(?! of)|commissioner|select(?:man|woman|person|board member)|president|chair(?:man|woman|person)?|vice chair\w*|board member|director)\b/i;

const OFFICER_ROLE =
  /\b(?:assistant|asst\.?|ass['’]?t\.?) (?:secretary|treasurer)|secretary ?\/ ?treasurer|\bsecretary\b|\btreasurer\b/i;

const FORMER_V1 =
  /\b(?:former|past|previous|retired|emeritus|in memory|deceased|served (?:as|from)|candidates?|sponsor|contact:)\b/i;

const FORMER_V2 = /\b(?:former|past|previous|retired|emeritus|in memory|deceased|candidates?)\b/i;

const APPOINTED_PATTERN =
  /(?:appointed by|appoint(?:s|ed)? (?:the |all |its |one |two |three |four |five |board )?(?:members|commissioners|directors|trustees)|are appointed|is appointed|appointing authorit|appointed board|members? appointed)/i;

const USUALLY_APPOINTED_KIND =
  /\b(?:housing|parking|redevelopment|port authority|airport|transit|joint|regional|council of governments|library|authority|development|planning|solid waste|convention|visitors|stadium|convocation|agency|association)\b/i;

const BODY_WORD =
  /\b(?:commission|committee|board|authority|association|foundation|department|division)\b/i;

const BARE_BODY_HEADING =
  /^(?:the |our |your )?(?:members|board|council|commission|commissioners|trustees|supervisors|directors|board members|council members)$/i;

const CIVIC_STOP_WORDS: ReadonlySet<string> = new Set([
  'city',
  'town',
  'village',
  'borough',
  'township',
  'county',
  'parish',
  'district',
  'districts',
  'state',
  'states',
  'united',
  'school',
  'schools',
  'board',
  'council',
  'commission',
  'committee',
  'commissioners',
  'trustees',
  'directors',
  'supervisors',
  'department',
  'office',
  'officer',
  'officers',
  'street',
  'st',
  'road',
  'rd',
  'avenue',
  'ave',
  'drive',
  'dr',
  'lane',
  'ln',
  'way',
  'blvd',
  'boulevard',
  'highway',
  'hwy',
  'route',
  'circle',
  'court',
  'ct',
  'place',
  'square',
  'plaza',
  'park',
  'parks',
  'center',
  'centre',
  'hall',
  'building',
  'room',
  'suite',
  'floor',
  'box',
  'po',
  'north',
  'south',
  'east',
  'west',
  'northern',
  'southern',
  'eastern',
  'western',
  'new',
  'old',
  'upper',
  'lower',
  'lake',
  'river',
  'creek',
  'valley',
  'hills',
  'hill',
  'mountain',
  'springs',
  'beach',
  'island',
  'port',
  'bay',
  'harbor',
  'falls',
  'grove',
  'high',
  'middle',
  'elementary',
  'junior',
  'senior',
  'primary',
  'academy',
  'college',
  'university',
  'library',
  'fire',
  'water',
  'sewer',
  'sanitary',
  'utility',
  'utilities',
  'police',
  'sheriff',
  'public',
  'works',
  'planning',
  'zoning',
  'appeals',
  'finance',
  'budget',
  'audit',
  'tax',
  'taxes',
  'assessor',
  'clerk',
  'treasurer',
  'secretary',
  'president',
  'chair',
  'chairman',
  'chairwoman',
  'chairperson',
  'vice',
  'mayor',
  'manager',
  'administrator',
  'director',
  'superintendent',
  'principal',
  'attorney',
  'judge',
  'member',
  'members',
  'trustee',
  'supervisor',
  'commissioner',
  'councilman',
  'councilwoman',
  'councilmember',
  'alderman',
  'alderwoman',
  'alderperson',
  'selectman',
  'selectmen',
  'meeting',
  'meetings',
  'agenda',
  'agendas',
  'minutes',
  'calendar',
  'events',
  'news',
  'notice',
  'notices',
  'contact',
  'us',
  'about',
  'home',
  'page',
  'search',
  'menu',
  'login',
  'sign',
  'quick',
  'links',
  'site',
  'map',
  'privacy',
  'policy',
  'accessibility',
  'statement',
  'copyright',
  'rights',
  'reserved',
  'powered',
  'by',
  'website',
  'web',
  'design',
  'read',
  'more',
  'learn',
  'view',
  'click',
  'here',
  'download',
  'print',
  'email',
  'phone',
  'fax',
  'address',
  'hours',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
  'spring',
  'winter',
  'fall',
  'summer',
  'annual',
  'report',
  'reports',
  'documents',
  'forms',
  'permits',
  'licenses',
  'services',
  'service',
  'resources',
  'information',
  'government',
  'community',
  'development',
  'economic',
  'emergency',
  'management',
  'human',
  'health',
  'safety',
  'recreation',
  'youth',
  'special',
  'regular',
  'session',
  'general',
  'election',
  'elections',
  'voter',
  'registration',
  'ordinance',
  'ordinances',
  'code',
  'codes',
  'resolution',
  'resolutions',
  'request',
  'requests',
  'records',
  'foia',
  'freedom',
  'act',
  'law',
  'laws',
  'rules',
  'regulations',
  'bylaws',
  'handbook',
  'staff',
  'directory',
  'employment',
  'opportunities',
  'jobs',
  'careers',
  'bids',
  'rfp',
  'proposals',
  'project',
  'projects',
  'program',
  'programs',
  'student',
  'students',
  'parent',
  'parents',
  'family',
  'families',
  'teacher',
  'teachers',
  'education',
  'technology',
  'transportation',
  'food',
  'lunch',
  'athletics',
  'facebook',
  'twitter',
  'instagram',
  'youtube',
  'linkedin',
  'google',
  'microsoft',
  'adobe',
  'acrobat',
  'reader',
  'pdf',
  'wordpress',
  'all',
  'the',
  'and',
  'of',
  'for',
  'to',
  'in',
  'on',
  'at',
  'a',
  'an',
  'our',
  'your',
  'my',
  'this',
  'that',
  'with',
  'from',
  'is',
  'are',
  'no',
  'not',
  'skip',
  'main',
  'content',
  'toggle',
  'navigation',
  'close',
  'open',
  'next',
  'previous',
  'back',
  'top',
  'welcome',
  'first',
  'second',
  'third',
  'fourth',
  'national',
  'american',
  'america',
  'federal',
  'regional',
  'central',
  'area',
  'authority',
  'association',
  'foundation',
  'chamber',
  'commerce',
  'historical',
  'society',
  'museum',
  'cemetery',
  'memorial',
  'church',
  'bank',
  'credit',
  'union',
  'insurance',
  'company',
  'inc',
  'llc',
  'corp',
  'corporation',
  'group',
  'partners',
  'consulting',
  'engineering',
  'construction',
  'environmental',
  'conservation',
  'soil',
  'land',
  'natural',
  'resource',
  'energy',
  'electric',
  'gas',
  'power',
  'solar',
  'trash',
  'recycling',
  'waste',
  'garbage',
  'animal',
  'control',
  'inspection',
  'inspector',
  'enforcement',
  'streets',
  'maintenance',
  'billing',
  'pay',
  'payment',
  'payments',
  'online',
  'bill',
  'bills',
  'customer',
  'support',
  'help',
  'faq',
  'faqs',
  'frequently',
  'asked',
  'questions',
  'subscribe',
  'newsletter',
  'alerts',
  'alert',
  'sitemap',
  'translate',
  'language',
  'english',
  'spanish',
  'term',
  'expires',
  'position',
  'seat',
  'ward',
  'precinct',
  'zone',
  'division',
  'subdistrict',
  'at-large',
  'large',
  'elected',
  'appointed',
  'former',
  'past',
  'current',
  'vacant',
  'vacancy',
  'pro',
  'tem',
  'tempore',
  'municipal',
  'metro',
  'metropolitan',
  'consolidated',
  'independent',
  'unified',
  'charter',
  'civic',
  'local',
  'official',
  'officials',
  'minutes',
  'packet',
  'packets',
  'schedule',
  'agenda',
  'meeting',
  'meetings',
  'board',
  'trustee',
  'selectboard',
  'aldermen',
]);

const PLACE_OR_WORD_AMBIGUOUS: ReadonlySet<string> = new Set([
  'will',
  'grant',
  'summer',
  'hope',
  'faith',
  'grace',
  'park',
  'may',
  'dallas',
  'austin',
  'jackson',
  'clay',
  'van',
  'guy',
  'art',
  'joy',
  'rose',
  'pat',
  'dale',
  'glen',
  'glenn',
  'forest',
  'forrest',
  'marshall',
  'warren',
  'wayne',
  'madison',
  'lincoln',
  'washington',
  'franklin',
  'clinton',
  'douglas',
  'clark',
  'lee',
  'nelson',
  'monroe',
  'jordan',
  'logan',
  'mason',
  'carroll',
  'russell',
  'harrison',
]);

const NON_NAME_WORDS: ReadonlySet<string> = new Set([
  'lorem',
  'ipsum',
  'dolor',
  'amet',
  'consectetur',
  'adipiscing',
  'elit',
  'eiusmod',
  'tempor',
  'incididunt',
  'labore',
  'dolore',
  'magna',
  'aliqua',
  'about',
  'access',
  'account',
  'action',
  'active',
  'admin',
  'adult',
  'advisory',
  'affairs',
  'agency',
  'agenda',
  'aging',
  'airport',
  'alert',
  'alerts',
  'animal',
  'annual',
  'appeal',
  'appeals',
  'apply',
  'archive',
  'archives',
  'arena',
  'art',
  'arts',
  'assessing',
  'assessment',
  'assessor',
  'athletic',
  'athletics',
  'audit',
  'auditor',
  'auto',
  'award',
  'awards',
  'ballot',
  'band',
  'bank',
  'banking',
  'banner',
  'basic',
  'benefit',
  'benefits',
  'bid',
  'bidding',
  'bids',
  'bill',
  'billing',
  'bills',
  'blog',
  'blue',
  'board',
  'boards',
  'bond',
  'bonds',
  'book',
  'books',
  'bridge',
  'broadband',
  'budget',
  'budgets',
  'build',
  'building',
  'buildings',
  'bulletin',
  'bus',
  'business',
  'businesses',
  'button',
  'bylaw',
  'bylaws',
  'cable',
  'calendar',
  'call',
  'camp',
  'campaign',
  'campus',
  'canal',
  'capital',
  'card',
  'care',
  'career',
  'careers',
  'case',
  'cases',
  'cash',
  'catalog',
  'cemetery',
  'census',
  'center',
  'central',
  'chamber',
  'change',
  'channel',
  'chapter',
  'charge',
  'charter',
  'check',
  'child',
  'children',
  'choice',
  'church',
  'citizen',
  'citizens',
  'civic',
  'civil',
  'claim',
  'claims',
  'class',
  'clean',
  'clean-up',
  'cleanup',
  'clear',
  'clerk',
  'click',
  'climate',
  'clinic',
  'close',
  'club',
  'coach',
  'code',
  'codes',
  'collect',
  'collection',
  'collector',
  'college',
  'color',
  'commerce',
  'commercial',
  'committee',
  'committees',
  'common',
  'community',
  'compact',
  'company',
  'complaint',
  'complete',
  'compliance',
  'comprehensive',
  'computer',
  'concert',
  'conduct',
  'conference',
  'connect',
  'consent',
  'conservation',
  'constable',
  'construction',
  'consumer',
  'contact',
  'contacts',
  'content',
  'contract',
  'contracts',
  'control',
  'convention',
  'coroner',
  'corporate',
  'corrections',
  'cost',
  'council',
  'councils',
  'counsel',
  'county',
  'course',
  'court',
  'courts',
  'covid',
  'create',
  'credit',
  'crime',
  'crisis',
  'cross',
  'cultural',
  'culture',
  'current',
  'curriculum',
  'customer',
  'daily',
  'data',
  'database',
  'date',
  'dates',
  'day',
  'days',
  'debt',
  'decision',
  'deed',
  'deeds',
  'default',
  'defense',
  'delta',
  'democrat',
  'democratic',
  'demo',
  'department',
  'departments',
  'deputy',
  'design',
  'detail',
  'details',
  'detention',
  'development',
  'digital',
  'dining',
  'direct',
  'direction',
  'directions',
  'director',
  'directory',
  'disability',
  'disaster',
  'disclosure',
  'dispatch',
  'display',
  'disposal',
  'district',
  'districts',
  'division',
  'document',
  'documents',
  'dog',
  'domestic',
  'donate',
  'donation',
  'download',
  'downloads',
  'downtown',
  'drain',
  'drainage',
  'drive',
  'driver',
  'drop',
  'drug',
  'dump',
  'duty',
  'early',
  'earth',
  'east',
  'eastern',
  'economic',
  'economy',
  'edit',
  'edition',
  'education',
  'educational',
  'elder',
  'elect',
  'elected',
  'election',
  'elections',
  'electric',
  'electrical',
  'elementary',
  'email',
  'emergency',
  'employee',
  'employees',
  'employment',
  'energy',
  'enforce',
  'enforcement',
  'engineer',
  'engineering',
  'enroll',
  'enrollment',
  'enter',
  'enterprise',
  'entry',
  'environment',
  'environmental',
  'equal',
  'equity',
  'error',
  'estate',
  'ethics',
  'event',
  'events',
  'exam',
  'exchange',
  'excise',
  'executive',
  'exempt',
  'exemption',
  'exhibits',
  'expand',
  'expense',
  'explore',
  'export',
  'express',
  'extension',
  'external',
  'facility',
  'facilities',
  'fact',
  'facts',
  'faculty',
  'fair',
  'family',
  'farm',
  'farmer',
  'farmers',
  'fax',
  'federal',
  'fee',
  'feedback',
  'fees',
  'festival',
  'fiber',
  'field',
  'file',
  'files',
  'filing',
  'filter',
  'final',
  'finance',
  'financial',
  'find',
  'fine',
  'fines',
  'fire',
  'first',
  'fiscal',
  'fish',
  'fitness',
  'fleet',
  'flood',
  'floor',
  'flow',
  'food',
  'football',
  'forest',
  'forestry',
  'form',
  'format',
  'forms',
  'forum',
  'forward',
  'foster',
  'found',
  'foundation',
  'free',
  'freedom',
  'freight',
  'front',
  'fuel',
  'full',
  'fund',
  'funding',
  'funds',
  'funeral',
  'future',
  'gallery',
  'game',
  'garage',
  'garbage',
  'garden',
  'gas',
  'gate',
  'gateway',
  'general',
  'geographic',
  'gift',
  'gis',
  'global',
  'goal',
  'goals',
  'gold',
  'golf',
  'good',
  'goods',
  'gov',
  'govern',
  'governance',
  'governing',
  'government',
  'governor',
  'grade',
  'grand',
  'grant',
  'grants',
  'graphic',
  'grass',
  'green',
  'grid',
  'ground',
  'group',
  'groups',
  'growth',
  'guard',
  'guide',
  'guidelines',
  'guides',
  'gun',
  'gym',
  'hall',
  'hand',
  'handbook',
  'harbor',
  'hazard',
  'head',
  'health',
  'hearing',
  'hearings',
  'heat',
  'help',
  'heritage',
  'high',
  'highway',
  'highways',
  'hill',
  'hills',
  'hire',
  'hiring',
  'historic',
  'historical',
  'history',
  'holiday',
  'holidays',
  'home',
  'homeland',
  'homeless',
  'homes',
  'honor',
  'hospital',
  'host',
  'hotline',
  'hour',
  'hours',
  'house',
  'household',
  'housing',
  'human',
  'humane',
  'hunting',
  'hybrid',
  'hydrant',
  'icon',
  'id',
  'idea',
  'ideas',
  'image',
  'images',
  'impact',
  'import',
  'improve',
  'improvement',
  'incident',
  'include',
  'income',
  'index',
  'indoor',
  'industrial',
  'industry',
  'info',
  'information',
  'infrastructure',
  'initiative',
  'inmate',
  'input',
  'inquire',
  'inquiry',
  'inspect',
  'inspection',
  'inspections',
  'inspector',
  'install',
  'institute',
  'instruction',
  'insurance',
  'intake',
  'integrity',
  'interactive',
  'interest',
  'interim',
  'internal',
  'internet',
  'intern',
  'internship',
  'invest',
  'investigation',
  'investment',
  'invoice',
  'irrigation',
  'island',
  'issue',
  'issues',
  'item',
  'items',
  'jail',
  'job',
  'jobs',
  'join',
  'joint',
  'journal',
  'judge',
  'judges',
  'judicial',
  'junior',
  'jury',
  'justice',
  'juvenile',
  'keep',
  'key',
  'kids',
  'kind',
  'kitchen',
  'know',
  'lab',
  'label',
  'labor',
  'lake',
  'land',
  'landfill',
  'landscape',
  'lane',
  'language',
  'large',
  'last',
  'late',
  'latest',
  'launch',
  'law',
  'laws',
  'lawyer',
  'lead',
  'leader',
  'leaders',
  'leadership',
  'league',
  'learn',
  'learning',
  'lease',
  'leave',
  'legal',
  'legislation',
  'legislative',
  'legislature',
  'leisure',
  'letter',
  'levee',
  'level',
  'levy',
  'liability',
  'liaison',
  'liberty',
  'library',
  'libraries',
  'license',
  'licenses',
  'licensing',
  'life',
  'light',
  'lighting',
  'limit',
  'line',
  'link',
  'links',
  'liquor',
  'list',
  'listing',
  'listings',
  'literacy',
  'litter',
  'live',
  'living',
  'load',
  'loan',
  'loans',
  'lobby',
  'local',
  'locate',
  'location',
  'locations',
  'lock',
  'log',
  'login',
  'logo',
  'long',
  'look',
  'lookup',
  'loop',
  'lost',
  'lot',
  'lottery',
  'low',
  'lower',
  'lunch',
  'mail',
  'mailing',
  'main',
  'maintain',
  'maintenance',
  'major',
  'make',
  'manage',
  'management',
  'manager',
  'manual',
  'map',
  'mapping',
  'maps',
  'marathon',
  'marina',
  'marine',
  'market',
  'marketing',
  'marriage',
  'marshal',
  'mass',
  'master',
  'match',
  'material',
  'materials',
  'math',
  'matter',
  'mayor',
  'meal',
  'meals',
  'measure',
  'media',
  'mediation',
  'medical',
  'meeting',
  'meetings',
  'member',
  'members',
  'membership',
  'memo',
  'memorial',
  'mental',
  'menu',
  'menus',
  'merge',
  'merit',
  'message',
  'meter',
  'method',
  'metro',
  'metropolitan',
  'middle',
  'military',
  'mill',
  'mine',
  'mineral',
  'minimum',
  'minor',
  'minute',
  'minutes',
  'mission',
  'mobile',
  'mode',
  'model',
  'modern',
  'money',
  'monitor',
  'month',
  'monthly',
  'monument',
  'more',
  'morning',
  'mortgage',
  'mosquito',
  'motion',
  'motor',
  'mount',
  'mountain',
  'move',
  'moving',
  'multi',
  'municipal',
  'municipality',
  'museum',
  'music',
  'mutual',
  'name',
  'names',
  'nation',
  'national',
  'native',
  'natural',
  'nature',
  'nav',
  'navigate',
  'navigation',
  'near',
  'need',
  'needs',
  'neighbor',
  'neighborhood',
  'network',
  'new',
  'news',
  'newsletter',
  'newsletters',
  'next',
  'night',
  'noise',
  'non',
  'nonprofit',
  'north',
  'northern',
  'notary',
  'note',
  'notes',
  'notice',
  'notices',
  'notify',
  'number',
  'nurse',
  'nursing',
  'nutrition',
  'oath',
  'object',
  'obtain',
  'occupancy',
  'occupational',
  'office',
  'officer',
  'officers',
  'offices',
  'official',
  'officials',
  'oil',
  'old',
  'older',
  'ombudsman',
  'online',
  'open',
  'opening',
  'openings',
  'operate',
  'operating',
  'operation',
  'operations',
  'operator',
  'opinion',
  'opportunity',
  'option',
  'options',
  'order',
  'orders',
  'ordinance',
  'ordinances',
  'org',
  'organization',
  'other',
  'out',
  'outage',
  'outdoor',
  'outreach',
  'outside',
  'overview',
  'owner',
  'owners',
  'ownership',
  'package',
  'packet',
  'packets',
  'page',
  'pages',
  'paid',
  'panel',
  'paper',
  'parade',
  'parcel',
  'parcels',
  'parent',
  'parents',
  'parish',
  'park',
  'parking',
  'parks',
  'part',
  'partner',
  'partners',
  'partnership',
  'party',
  'pass',
  'passport',
  'past',
  'path',
  'patrol',
  'paved',
  'paving',
  'pay',
  'payment',
  'payments',
  'payroll',
  'peace',
  'pedestrian',
  'penalty',
  'pending',
  'pension',
  'people',
  'percent',
  'perform',
  'performance',
  'period',
  'permit',
  'permits',
  'permitting',
  'person',
  'personal',
  'personnel',
  'pest',
  'pet',
  'petition',
  'pets',
  'phase',
  'phone',
  'photo',
  'photos',
  'physical',
  'pick',
  'pickup',
  'picture',
  'pilot',
  'pipe',
  'place',
  'plan',
  'planner',
  'planning',
  'plans',
  'plant',
  'plat',
  'play',
  'playground',
  'plaza',
  'pledge',
  'plus',
  'point',
  'police',
  'policy',
  'policies',
  'political',
  'poll',
  'polling',
  'polls',
  'pollution',
  'pond',
  'pool',
  'popular',
  'population',
  'port',
  'portal',
  'position',
  'positions',
  'post',
  'postal',
  'posting',
  'posts',
  'potable',
  'power',
  'practice',
  'precinct',
  'precincts',
  'premier',
  'prep',
  'preparedness',
  'preschool',
  'present',
  'presentation',
  'preservation',
  'preserve',
  'president',
  'press',
  'prev',
  'prevent',
  'prevention',
  'previous',
  'price',
  'primary',
  'prime',
  'principal',
  'print',
  'prior',
  'priority',
  'prison',
  'privacy',
  'private',
  'probate',
  'probation',
  'problem',
  'procedure',
  'procedures',
  'process',
  'procurement',
  'produce',
  'product',
  'professional',
  'profile',
  'profiles',
  'program',
  'programs',
  'progress',
  'project',
  'projects',
  'promise',
  'promote',
  'promotion',
  'proof',
  'property',
  'proposal',
  'proposals',
  'proposed',
  'prosecutor',
  'protect',
  'protection',
  'protest',
  'provide',
  'provider',
  'public',
  'publication',
  'publications',
  'publish',
  'pump',
  'purchase',
  'purchasing',
  'purpose',
  'push',
  'quality',
  'quarter',
  'quarterly',
  'query',
  'question',
  'questions',
  'quick',
  'quiet',
  'quit',
  'quiz',
  'quorum',
  'race',
  'races',
  'radio',
  'rail',
  'railroad',
  'rain',
  'range',
  'rank',
  'rapid',
  'rate',
  'rates',
  'rating',
  'ratio',
  'read',
  'reader',
  'reading',
  'ready',
  'real',
  'realty',
  'recall',
  'receipt',
  'receive',
  'recent',
  'reception',
  'record',
  'recorder',
  'recording',
  'records',
  'recovery',
  'recreation',
  'recruit',
  'recruiting',
  'recycle',
  'recycling',
  'red',
  'redevelopment',
  'redistricting',
  'reduce',
  'reduction',
  'refer',
  'reference',
  'referendum',
  'reform',
  'refuse',
  'regent',
  'region',
  'regional',
  'register',
  'registrar',
  'registration',
  'registry',
  'regular',
  'regulation',
  'regulations',
  'rehab',
  'reimbursement',
  'related',
  'relations',
  'release',
  'relief',
  'remit',
  'remote',
  'removal',
  'remove',
  'renew',
  'renewal',
  'rent',
  'rental',
  'repair',
  'repairs',
  'repeal',
  'replace',
  'reply',
  'report',
  'reporting',
  'reports',
  'represent',
  'representative',
  'republican',
  'request',
  'requests',
  'require',
  'required',
  'requirement',
  'requirements',
  'rescue',
  'research',
  'reserve',
  'reserved',
  'reserves',
  'resident',
  'residential',
  'residents',
  'resign',
  'resolution',
  'resolutions',
  'resolve',
  'resort',
  'resource',
  'resources',
  'response',
  'restoration',
  'restore',
  'restrict',
  'result',
  'results',
  'retail',
  'retain',
  'retention',
  'retire',
  'retired',
  'retirement',
  'return',
  'revenue',
  'revenues',
  'review',
  'reviews',
  'revised',
  'revision',
  'revitalization',
  'reward',
  'rfp',
  'rfq',
  'ride',
  'right',
  'rights',
  'risk',
  'river',
  'road',
  'roads',
  'roadway',
  'role',
  'roles',
  'roll',
  'room',
  'rooms',
  'roster',
  'round',
  'route',
  'routes',
  'row',
  'rule',
  'rules',
  'run',
  'runoff',
  'rural',
  'safe',
  'safety',
  'salary',
  'salaries',
  'sale',
  'sales',
  'sample',
  'sanitary',
  'sanitation',
  'save',
  'savings',
  'scale',
  'scan',
  'schedule',
  'schedules',
  'scholarship',
  'scholarships',
  'school',
  'schools',
  'science',
  'scope',
  'score',
  'screen',
  'script',
  'seal',
  'search',
  'season',
  'seasonal',
  'seat',
  'seats',
  'second',
  'secondary',
  'secretary',
  'section',
  'sector',
  'secure',
  'security',
  'see',
  'seed',
  'seek',
  'select',
  'selectboard',
  'selection',
  'selectman',
  'selectmen',
  'self',
  'sell',
  'senate',
  'senator',
  'send',
  'senior',
  'seniors',
  'septic',
  'series',
  'serve',
  'server',
  'service',
  'services',
  'session',
  'sessions',
  'set',
  'setting',
  'settle',
  'sewage',
  'sewer',
  'share',
  'shared',
  'sheet',
  'shelter',
  'sheriff',
  'shift',
  'ship',
  'shipping',
  'shop',
  'shore',
  'short',
  'show',
  'shuttle',
  'side',
  'sidewalk',
  'sign',
  'signal',
  'signature',
  'signs',
  'simple',
  'single',
  'site',
  'sitemap',
  'sites',
  'size',
  'skill',
  'skip',
  'slide',
  'small',
  'smart',
  'smoke',
  'snow',
  'social',
  'society',
  'software',
  'soil',
  'solar',
  'solicitation',
  'solicitor',
  'solid',
  'solution',
  'solutions',
  'sort',
  'sound',
  'source',
  'sources',
  'south',
  'southern',
  'space',
  'spanish',
  'speaker',
  'special',
  'specialist',
  'specific',
  'speech',
  'speed',
  'spend',
  'spending',
  'sponsor',
  'sport',
  'sports',
  'spot',
  'spring',
  'springs',
  'square',
  'stadium',
  'staff',
  'stage',
  'standard',
  'standards',
  'standing',
  'star',
  'start',
  'state',
  'statement',
  'statements',
  'states',
  'statewide',
  'station',
  'stations',
  'statistics',
  'stats',
  'status',
  'statute',
  'statutes',
  'stay',
  'step',
  'steps',
  'stewardship',
  'stipend',
  'stop',
  'storage',
  'store',
  'storm',
  'stormwater',
  'story',
  'strategic',
  'strategy',
  'stream',
  'street',
  'streets',
  'strike',
  'strong',
  'structure',
  'student',
  'students',
  'study',
  'style',
  'sub',
  'subcommittee',
  'subdistrict',
  'subdivision',
  'subject',
  'submit',
  'subscribe',
  'subscription',
  'subsidy',
  'substance',
  'suburban',
  'success',
  'suggest',
  'suite',
  'summary',
  'summer',
  'summit',
  'sun',
  'sunshine',
  'super',
  'superintendent',
  'superior',
  'supervision',
  'supervisor',
  'supervisors',
  'supplement',
  'supply',
  'support',
  'supreme',
  'surface',
  'surplus',
  'survey',
  'surveyor',
  'surveys',
  'sustainability',
  'sustainable',
  'swap',
  'swim',
  'swimming',
  'switch',
  'system',
  'systems',
  'table',
  'tag',
  'take',
  'talent',
  'talk',
  'target',
  'tariff',
  'task',
  'tax',
  'taxation',
  'taxes',
  'taxpayer',
  'teach',
  'teacher',
  'teachers',
  'team',
  'tech',
  'technical',
  'technology',
  'teen',
  'telecom',
  'telephone',
  'television',
  'temp',
  'template',
  'temporary',
  'tenant',
  'tender',
  'tennis',
  'term',
  'terms',
  'terrace',
  'test',
  'testing',
  'text',
  'thank',
  'theater',
  'theatre',
  'theme',
  'third',
  'through',
  'ticket',
  'tickets',
  'time',
  'timeline',
  'times',
  'tip',
  'tips',
  'title',
  'titles',
  'today',
  'toggle',
  'toll',
  'tomorrow',
  'tool',
  'toolbar',
  'toolkit',
  'tools',
  'top',
  'topic',
  'topics',
  'total',
  'tour',
  'tourism',
  'tourist',
  'tours',
  'town',
  'towns',
  'township',
  'townships',
  'track',
  'tracking',
  'trade',
  'traffic',
  'trail',
  'trails',
  'train',
  'training',
  'trans',
  'transcript',
  'transfer',
  'transit',
  'transition',
  'translate',
  'translation',
  'transparency',
  'transport',
  'transportation',
  'trash',
  'travel',
  'treasurer',
  'treasury',
  'treatment',
  'tree',
  'trees',
  'trend',
  'trial',
  'tribal',
  'tribe',
  'trip',
  'truck',
  'trust',
  'trustee',
  'trustees',
  'truth',
  'try',
  'tuition',
  'tunnel',
  'turn',
  'turnout',
  'turnpike',
  'tutorial',
  'tv',
  'type',
  'types',
  'unclaimed',
  'under',
  'unemployment',
  'unified',
  'uniform',
  'union',
  'unit',
  'united',
  'units',
  'universal',
  'university',
  'unknown',
  'upcoming',
  'update',
  'updated',
  'updates',
  'upgrade',
  'upload',
  'upper',
  'urban',
  'urgent',
  'use',
  'used',
  'user',
  'users',
  'uses',
  'utility',
  'utilities',
  'vacancies',
  'vacancy',
  'vacant',
  'vacation',
  'vaccine',
  'valid',
  'valley',
  'valuation',
  'value',
  'values',
  'variance',
  'variety',
  'vector',
  'vehicle',
  'vehicles',
  'vendor',
  'vendors',
  'venue',
  'verify',
  'version',
  'veteran',
  'veterans',
  'veto',
  'via',
  'vice',
  'victim',
  'victims',
  'video',
  'videos',
  'view',
  'views',
  'village',
  'villages',
  'violation',
  'violations',
  'virtual',
  'vision',
  'visit',
  'visiting',
  'visitor',
  'visitors',
  'vital',
  'voice',
  'volunteer',
  'volunteers',
  'vote',
  'voter',
  'voters',
  'votes',
  'voting',
  'voucher',
  'wage',
  'wages',
  'waiver',
  'walk',
  'walking',
  'want',
  'ward',
  'wards',
  'warehouse',
  'warning',
  'warrant',
  'warrants',
  'waste',
  'wastewater',
  'watch',
  'water',
  'waters',
  'watershed',
  'waterway',
  'way',
  'ways',
  'weather',
  'web',
  'webcast',
  'webinar',
  'webmail',
  'webpage',
  'website',
  'websites',
  'weed',
  'week',
  'weekday',
  'weekend',
  'weekly',
  'weight',
  'welcome',
  'welfare',
  'well',
  'wellness',
  'west',
  'western',
  'wetland',
  'wetlands',
  'what',
  'when',
  'where',
  'which',
  'white',
  'who',
  'whole',
  'why',
  'wide',
  'width',
  'wifi',
  'wild',
  'wildfire',
  'wildlife',
  'wind',
  'window',
  'winter',
  'wire',
  'wireless',
  'with',
  'women',
  'wood',
  'word',
  'work',
  'worker',
  'workers',
  'workforce',
  'working',
  'works',
  'workshop',
  'workshops',
  'world',
  'write',
  'written',
  'yard',
  'year',
  'yearly',
  'years',
  'yellow',
  'yes',
  'yield',
  'you',
  'young',
  'your',
  'youth',
  'zero',
  'zip',
  'zone',
  'zones',
  'zoning',
  'zoo',
]);

const TITLE_CASE_RUN =
  /\b[A-Z]{2,}(?:[-'’][A-Z]+)?(?:[ ,.]+(?:[A-Z]\.?|[A-Z]{2,}(?:[-'’][A-Z]+)?))+\b\.?/g;

const LAST_FIRST_NAME =
  /^(?:\W*)([A-Z][a-zA-ZÀ-ÿ'’-]+), ([A-Z][a-zà-ÿ]+)(?: [A-Z]\.?)?(?=$|[^a-z])/;

const CANDIDATE_NAME =
  /(?<![A-Za-z.&'’-])((?:[A-Z]\. ?)?[A-Z][a-zà-ÿ]+(?:-[A-Z][a-zà-ÿ]+)?|[A-Z]\.? ?[A-Z]\.)((?: [A-Z]\.?| ["“(‘'][A-Za-z .]+["”)’']| [A-Z][a-zà-ÿ]+)?) ((?:Mc|Mac|De|Di|Du|La|Le|Van|Von|Vander|St\.|O['’]|D['’])? ?[A-Z][a-zà-ÿ]+(?:[A-Z][a-zà-ÿ]+)?(?:[-'’][A-Z]?[a-zà-ÿ]+)*)(?=$|[^A-Za-z])/g;

const HONORIFIC_PREFIX =
  /\b(?:mr|mrs|ms|miss|dr|hon|rev|the honorable|honorable|sgt|capt|lt|col)\b\.? /gi;

const LAW_OFFICER_RULES: readonly (readonly [string, RegExp])[] = [
  ['clerk', /clerk/i],
  ['treasurer', /treasurer/i],
  ['fiscal', /fiscal officer|finance officer/i],
  ['assessor', /assessor/i],
  ['collector', /collector/i],
  ['recorder', /recorder|register of deeds/i],
  ['auditor', /auditor/i],
  ['attorney', /attorney|solicitor|prosecutor/i],
  ['constable', /constable/i],
  ['marshal', /marshal/i],
  ['judge', /judge|justice/i],
  ['moderator', /moderator/i],
  ['comptroller', /comptroller|controller/i],
  ['sheriff', /sheriff/i],
  ['coroner', /coroner|medical examiner/i],
  ['surveyor', /surveyor/i],
  ['superintendent', /superintendent of schools/i],
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function unescapeHtmlText(raw: string): string {
  return load(`<div>${raw}</div>`)('div').text();
}

/** Extracts normalized structural lines from HTML, preserving heading depth markers and table cells. */
export function extractStructuredLines(html: string): string[] {
  let s = html;
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(script|style|noscript|svg|select|template)\b[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<img\b[^>]*?alt\s*=\s*"([^"]{3,80})"[^>]*>/gi, ' [img $1] ');
  s = s.replace(/<h([1-6])\b[^>]*>/gi, (_, level: string) => `\n${'#'.repeat(Number(level))} `);
  s = s.replace(/<\/t[dh]>/gi, ' | ');
  s = s.replace(
    /<(?:br|\/?p|\/?div|\/?li|\/?tr|\/?h[1-6]|\/?ul|\/?ol|\/?table|\/?section|\/?article|\/?header|\/?footer|\/?nav|\/?dt|\/?dd|\/?figure|\/?figcaption|\/?option|\/?button)\b[^>]*>/gi,
    '\n',
  );
  s = s.replace(/<[^>]+>/g, '');
  s = unescapeHtmlText(s)
    .replace(/\u00a0/g, ' ')
    .replace(/\u200b/g, '')
    .normalize('NFKC');
  const out: string[] = [];
  for (const rawLine of s.split('\n')) {
    const cleaned = rawLine.replace(/\s+/g, ' ').trim();
    if (cleaned !== '' && !/^[|#\s*•·-]*$/.test(cleaned)) {
      out.push(cleaned);
    }
  }
  return out;
}

/** Extracts the trimmed `<title>` text from HTML, capped at 160 characters. */
export function extractHtmlTitle(html: string): string {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (match?.[1] === undefined) return '';
  return unescapeHtmlText(match[1]).replace(/\s+/g, ' ').trim().slice(0, 160);
}

/** Extracts page lines with home-page chrome removed and street/home address lines dropped. */
export function extractBodyLines(
  pageHtml: string,
  homeLines: ReadonlySet<string> | null,
  isHome: boolean,
): string[] {
  const lines = extractStructuredLines(pageHtml);
  const withoutChrome =
    isHome || homeLines === null
      ? lines
      : lines.filter((line) => !homeLines.has(line) || line.length < 4);
  return stripAddressLines(withoutChrome);
}

function ownWordsOf(text: string): ReadonlySet<string> {
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  return new Set(words.filter((w) => w.length > 2));
}

function normalizeAllCapsRuns(line: string): string {
  return line.replace(TITLE_CASE_RUN, (run) =>
    run.replace(/[A-Z]{2,}/g, (word) => (word[0] ?? '') + word.slice(1).toLowerCase()),
  );
}

function looksLikePersonPair(
  firstRaw: string,
  midRaw: string,
  lastRaw: string,
  lineLength: number,
  ownWords: ReadonlySet<string>,
): readonly [string, string] | null {
  const firstLower = firstRaw.toLowerCase().replace(/^[a-z]\. ?/, '');
  const lastLower = lastRaw.toLowerCase().replace(/’/g, "'");
  const lastParts = lastLower.split(' ');
  const lastWord = lastParts[lastParts.length - 1] ?? lastLower;

  if (CIVIC_STOP_WORDS.has(lastWord) || CIVIC_STOP_WORDS.has(firstLower)) {
    // Handle inline "Mary Smith President" where the trailing word is a role/stop word.
    const midClean = midRaw.toLowerCase().replace(/[."]/g, '');
    if (
      !CIVIC_STOP_WORDS.has(firstLower) &&
      midRaw !== '' &&
      CIVIC_STOP_WORDS.has(lastWord) &&
      !CIVIC_STOP_WORDS.has(midClean) &&
      midClean.length > 2 &&
      !NON_NAME_WORDS.has(midClean) &&
      !ownWords.has(midClean)
    ) {
      const candidate = holderName(`${firstRaw} ${midRaw}`);
      if (candidate !== null && !NON_NAME_WORDS.has(firstLower)) {
        return [firstLower, midClean];
      }
    }
    return null;
  }

  const midLower = midRaw.toLowerCase().replace(/\./g, '');
  if (midRaw !== '' && CIVIC_STOP_WORDS.has(midLower) && midRaw.length > 2) {
    return null;
  }

  const hasInitial =
    /^[A-Z]\.?$/.test(midRaw) ||
    /^[A-Z]\.? ?[A-Z]\.$/.test(firstRaw) ||
    /^[A-Z]\. ?/.test(firstRaw);

  if (ownWords.has(firstLower) && ownWords.has(lastWord)) return null;
  if (NON_NAME_WORDS.has(firstLower) && NON_NAME_WORDS.has(lastWord)) return null;

  const firstBase = firstLower.split('-')[0] ?? firstLower;
  const fullCandidate = [firstRaw, midRaw, lastRaw].filter(Boolean).join(' ');
  const parsed = holderName(fullCandidate);
  if (parsed === null) return null;

  if (PLACE_OR_WORD_AMBIGUOUS.has(firstBase)) {
    if (!hasInitial && NON_NAME_WORDS.has(lastWord)) return null;
    if (ownWords.has(firstBase) && !hasInitial) return null;
  } else if (NON_NAME_WORDS.has(firstBase)) {
    if (!hasInitial) return null;
    if (NON_NAME_WORDS.has(lastWord)) return null;
  } else if (NON_NAME_WORDS.has(lastWord) && !hasInitial && lineLength > 90) {
    return null;
  }

  return [firstLower, lastWord];
}

function extractPersons(
  line: string,
  ownWords: ReadonlySet<string>,
): readonly (readonly [string, string])[] {
  const out: (readonly [string, string])[] = [];
  const cleaned = normalizeAllCapsRuns(line.replace(/\[img ([^\]]*)\]/g, '$1')).replace(
    HONORIFIC_PREFIX,
    '',
  );

  const lf = LAST_FIRST_NAME.exec(cleaned);
  if (lf?.[1] !== undefined && lf[2] !== undefined) {
    const last = lf[1].toLowerCase();
    const first = lf[2].toLowerCase();
    if (!CIVIC_STOP_WORDS.has(first) && !CIVIC_STOP_WORDS.has(last) && !NON_NAME_WORDS.has(first)) {
      if (holderName(`${lf[2]} ${lf[1]}`) !== null) {
        out.push([first, last]);
      }
    }
  }

  CANDIDATE_NAME.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CANDIDATE_NAME.exec(cleaned)) !== null) {
    const first = match[1] ?? '';
    const mid = (match[2] ?? '').trim();
    const last = (match[3] ?? '').trim();
    const pair = looksLikePersonPair(first, mid, last, cleaned.length, ownWords);
    if (pair !== null) out.push(pair);
  }
  return out;
}

function ruleACount(lines: readonly string[]): number {
  let count = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.length < 140 && NAME_A.test(line)) {
      const window = lines
        .slice(Math.max(0, i - 1), i + 3)
        .filter((x) => x.length < 160)
        .join(' ');
      if (ROLE_A.test(window)) count += 1;
    }
  }
  return count;
}

function rulePCounts(
  lines: readonly string[],
  ownWords: ReadonlySet<string>,
): { readonly withRole: Map<string, number>; readonly allPeople: Map<string, number> } {
  const withRole = new Map<string, number>();
  const allPeople = new Map<string, number>();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.length > 400) continue;
    const people = extractPersons(line, ownWords);
    if (people.length === 0) continue;
    const window = lines
      .slice(Math.max(0, i - 1), i + 3)
      .map((x) => x.slice(0, 300))
      .join(' ');
    const ownRole = roleNearLine(lines, i, ownWords);
    const hasRole = ownRole.type !== 'staff' && ROLE_B.test(window);
    for (const pair of people) {
      const key = `${pair[0]}|${pair[1]}`;
      if (!allPeople.has(key)) allPeople.set(key, i);
      if (hasRole && !withRole.has(key)) withRole.set(key, i);
    }
  }
  return { withRole, allPeople };
}

/** Extracts title parts, top headings, and final URL path segment words for a page. */
export function extractPageHeadings(url: string, lines: readonly string[], html: string): string[] {
  const titleText = extractHtmlTitle(html);
  const titleParts = titleText
    .split(/\s+[|•·–—:»⋆-]\s+|\s*\|\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  const topHeadings = lines
    .filter((line) => /^#{1,2} /.test(line))
    .map((line) => line.replace(/^#+ ?/, '').trim())
    .slice(0, 3);

  let pathWord = '';
  try {
    const rawPath = decodeURIComponent(new URL(url).pathname);
    const segments = rawPath
      .split(/[/|]|%7C/i)
      .filter((seg) => seg !== '' && !/^(?:\d+|index\.\w+|default\.\w+)$/i.test(seg));
    const lastSeg = segments[segments.length - 1] ?? '';
    pathWord = lastSeg
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/\.(?:aspx?|php|html?|cfm|jsp)$/i, '')
      .replace(/[^A-Za-z0-9]+/g, ' ')
      .trim();
  } catch {
    pathWord = '';
  }

  return [...(titleParts[0] ? [titleParts[0]] : []), ...topHeadings, pathWord]
    .map((x) => x.trim())
    .filter((x) => x !== '' && x.length < 120);
}

/** Computes content-routing signals for one downloaded page of a confirmed site. */
export function extractPageSignals(
  page: DownloadedPage,
  isHome: boolean,
  unit: RouterUnit,
  homeLines: ReadonlySet<string>,
): PageSignals {
  const lines = extractBodyLines(page.html, homeLines, isHome);
  const joinedText = lines.join('\n');
  const isFiller = isTemplateFillerPage(joinedText);
  const ownWords = ownWordsOf(`${unit.name} ${unit.county ?? ''}`);
  const { withRole, allPeople } = rulePCounts(lines, ownWords);

  // "Name, Council": the body word sits on the person's own short line.
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.length <= 90 && /\b(?:council|board)\b/i.test(line)) {
      for (const pair of extractPersons(line, ownWords)) {
        const key = `${pair[0]}|${pair[1]}`;
        if (!withRole.has(key)) withRole.set(key, i);
      }
    }
  }

  const headings = isHome ? [] : extractPageHeadings(page.url, lines, page.html);
  const unitNameLower = unit.name.toLowerCase();
  const ownBody = headings.some((h) => STRONG_HEADING.test(h));
  const otherBody = headings.some((h) => {
    if (STAFF_HEADING.test(h) && !STRONG_HEADING.test(h)) return true;
    const matches = [...h.matchAll(new RegExp(OTHER_BODY.source, 'gi'))];
    if (matches.length === 0) return false;
    return !matches.some((m) => unitNameLower.includes(m[0].toLowerCase()));
  });
  const agendaHeadings = [
    ...(headings.length > 0 ? [headings[0] as string] : []),
    ...(headings.length > 0 ? [headings[headings.length - 1] as string] : []),
  ];
  const agenda =
    agendaHeadings.some((h) => AGENDA_HEADING.test(h)) &&
    !agendaHeadings.some((h) => STRONG_HEADING.test(h) && !AGENDA_HEADING.test(h));

  return {
    ruleA: ruleACount(lines),
    personRoleCount: withRole.size,
    personCount: allPeople.size,
    ownBody,
    otherBody,
    agenda,
    isHome,
    chars: lines.reduce((sum, l) => sum + l.length, 0),
    people: [...withRole.keys()].sort(),
    isFiller,
  };
}

/** True when a page carries enough on-page roster signals to be a candidate board page. */
export function isRosterCandidate(signals: PageSignals): boolean {
  if (signals.isFiller) return false;
  return (
    signals.personRoleCount >= 3 ||
    signals.ruleA >= 4 ||
    (signals.ownBody && (signals.personCount >= 3 || signals.ruleA >= 2)) ||
    (signals.personCount >= 5 && signals.chars < 2500 && !signals.agenda)
  );
}

/** Scores a candidate page so own-body roster pages rank ahead of home, agenda, and long pages. */
export function scoreRosterCandidate(signals: PageSignals): number {
  let score =
    (signals.ownBody ? 4 : 0) +
    0.5 * Math.min(signals.personRoleCount, 8) +
    0.25 * Math.min(signals.ruleA, 12);
  if (signals.otherBody) score -= signals.ownBody ? 1.5 : 3;
  if (signals.agenda) score -= 4;
  if (signals.isHome) score -= 1.5;
  if (signals.chars > 6000) score -= 1.5;
  return score;
}

/**
 * Selects up to `cap` (default 2) best candidate pages for a site by content signals.
 * A second page is sent only when it passes the score threshold and brings at least 3 new people
 * (or has an own-body heading with no pre-counted people). Filler pages are never selected.
 */
export function routeContentPages(
  pages: readonly DownloadedPage[],
  unit: RouterUnit,
  opts: { readonly cap?: number; readonly floor?: number; readonly homeIndex?: number } = {},
): {
  readonly selectedIndices: readonly number[];
  readonly signalsByIndex: ReadonlyMap<number, PageSignals>;
} {
  const cap = opts.cap ?? 2;
  const floor = opts.floor ?? 1.0;
  const homeIndex = opts.homeIndex ?? 0;
  if (pages.length === 0) {
    return { selectedIndices: [], signalsByIndex: new Map() };
  }
  const homePage = pages[homeIndex] ?? pages[0];
  const homeLines = new Set(homePage ? extractStructuredLines(homePage.html) : []);
  const signalsByIndex = new Map<number, PageSignals>();

  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i];
    if (page === undefined) continue;
    signalsByIndex.set(i, extractPageSignals(page, i === homeIndex, unit, homeLines));
  }

  const ranked = [...signalsByIndex.entries()]
    .filter(([, sig]) => isRosterCandidate(sig))
    .sort((a, b) => scoreRosterCandidate(b[1]) - scoreRosterCandidate(a[1]));

  const selected: number[] = [];
  const seenPeople = new Set<string>();
  for (const [index, sig] of ranked) {
    if (selected.length >= cap) break;
    const score = scoreRosterCandidate(sig);
    if (score < floor && selected.length > 0) break;
    const newPeopleCount = sig.people.filter((p) => !seenPeople.has(p)).length;
    if (
      selected.length > 0 &&
      ((newPeopleCount < 3 && !(sig.ownBody && sig.people.length === 0)) || score < 2.5)
    ) {
      continue;
    }
    selected.push(index);
    for (const p of sig.people) seenPeople.add(p);
  }

  return { selectedIndices: selected, signalsByIndex };
}

function headingLevel(line: string): number {
  const match = /^(#{1,6}) /.exec(line);
  return match?.[1]?.length ?? 0;
}

function enclosingHeadingLevel(
  lines: readonly string[],
  index: number,
  ownWords: ReadonlySet<string>,
): number {
  for (let j = index - 1; j >= 0 && j >= index - 25; j -= 1) {
    const candidate = lines[j] ?? '';
    const level = headingLevel(candidate);
    if (level === 0) continue;
    const stripped = candidate.replace(/^#+ ?/, '');
    if (
      extractPersons(stripped, ownWords).length === 0 ||
      STRONG_HEADING.test(stripped) ||
      OTHER_BODY.test(stripped) ||
      STAFF_HEADING.test(stripped) ||
      SOFT_TITLE.test(stripped)
    ) {
      return level;
    }
  }
  return 0;
}

function isTownSubheadingLabel(text: string): boolean {
  const cleaned = text
    .replace(/^(?:town|city)\s+of\s+/i, '')
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/\s*(?:representatives?|members?|delegates?)\s*$/i, '')
    .replace(/[:\s]+$/, '')
    .trim();
  if (cleaned === '' || cleaned.length > 40 || /\d|@/.test(cleaned)) return false;
  const words = cleaned.split(/[\s-]+/).filter(Boolean);
  if (words.length < 1 || words.length > 3) return false;
  if (!words.every((w) => /^[A-Z][A-Za-z.'-]*$/.test(w))) return false;
  if (
    /\b(?:board|committee|commission|council|district|school|staff|admin\w*|minutes|agenda|meeting|contact|office|former|past|member|president|chair|clerk|treasurer|secretary|superintendent)\b/i.test(
      cleaned,
    )
  ) {
    return false;
  }
  return true;
}

function roleNearLine(
  lines: readonly string[],
  index: number,
  ownWords: ReadonlySet<string>,
): { readonly role: string; readonly type: 'staff' | 'seat' | 'soft' | null } {
  const curLine = lines[index] ?? '';
  const prevRaw = index > 0 ? (lines[index - 1] ?? '') : '';
  const nextRaw = index + 1 < lines.length ? (lines[index + 1] ?? '') : '';
  const next2Raw = index + 2 < lines.length ? (lines[index + 2] ?? '') : '';

  const prevLine = extractPersons(prevRaw, ownWords).length === 0 ? prevRaw : '';
  const nextLine = extractPersons(nextRaw, ownWords).length === 0 ? nextRaw : '';
  const next2Line =
    nextLine !== '' && extractPersons(next2Raw, ownWords).length === 0 ? next2Raw : '';

  // When the next line is a heading of the same or higher level as the heading over this name,
  // it begins the next section (for example "### Town Clerk" followed by a name and then
  // "### Town Treasurer"). Never borrow the following section's heading as this person's title.
  const prevH = headingLevel(prevRaw);
  const nextH = headingLevel(nextRaw);
  const aboveH = enclosingHeadingLevel(lines, index, ownWords);
  const nextStartsSiblingSection =
    nextH > 0 && ((prevH > 0 && nextH <= prevH) || (aboveH > 0 && nextH <= aboveH));

  const candidates = nextStartsSiblingSection
    ? [curLine, prevLine]
    : [curLine, nextLine, prevLine, next2Line];

  for (const cand of candidates) {
    if (cand === '' || cand.length > 160) continue;
    const isHardStaff = HARD_STAFF_ROLE.test(cand);
    const isStaffMatch = isHardStaff || STAFF_TITLE.test(cand);
    const isSeatMatch = SEAT_TITLE.test(cand);
    const isSoftMatch = SOFT_TITLE.test(cand);
    if (isStaffMatch || isSeatMatch || isSoftMatch) {
      const staffSpecific =
        isHardStaff ||
        (isStaffMatch &&
          !/\b(?:mayor|council ?(?:member|man|woman)|trustee|president|chair)\b/i.test(cand));
      return {
        role: cand,
        type: staffSpecific ? 'staff' : isSeatMatch ? 'seat' : 'soft',
      };
    }
  }
  return { role: '', type: null };
}

/**
 * Extracts candidate person rows with nearby roles and nearest section heading above them.
 * When a heading itself is only a member's name (with no body/section term), preserves the
 * enclosing section heading above the list so members of another board are not misclassified.
 * On regional school committees grouped by town, deeper town subheadings preserve the enclosing
 * committee heading and are recorded as `groupLabel`.
 */
const ROLE_CARD_HEADING =
  /^(?:(?:town|village|city|board|common\s+council)\s+)?(?:(?:town\s+)?chair(?:man|woman|person)?(?:\s*[-–—]\s*(?:town\s+)?board)?|(?:\d+(?:st|nd|rd|th)\s+)?supervisor(?:\s+(?:i{1,3}|iv|v|[1-5]|#\d+))?|(?:\d+(?:st|nd|rd|th)\s+)?trustee(?:\s+#?\d+|\s*\/.*)?|(?:village\s+)?(?:vice\s+)?president|mayor(?:\s+pro\s+tem(?:pore)?)?|alder(?:man|woman|person)(?:\s+(?:district|ward)\s+\d+)?|council\s*(?:member|man|woman|person)(?:\s+(?:district|ward|at[-\s]large)\s*\d*)?)\s*:?$/i;

export function extractRosterRows(
  lines: readonly string[],
  ownWords: ReadonlySet<string>,
  unit?: RouterUnit,
): ParsedRosterRow[] {
  const effectiveLines =
    unit?.kind === 'school_district'
      ? sliceTextForSchoolDistrict(lines.join('\n'), unit.name).split('\n')
      : lines;

  const byPerson = new Map<string, ParsedRosterRow>();
  let heading = '';
  let headingLevelNum = 0;
  let realHeading = false;
  let currentGroupLabel: string | undefined;

  for (let i = 0; i < effectiveLines.length; i += 1) {
    const line = effectiveLines[i] ?? '';
    const level = headingLevel(line);
    const isMarkdownHeading = level > 0;
    const strippedHeading = line.replace(/^#+ ?/, '');
    const headingHasPeople = extractPersons(strippedHeading, ownWords).length > 0;
    const headingHasBodyOrOther =
      STRONG_HEADING.test(strippedHeading) ||
      OTHER_BODY.test(strippedHeading) ||
      STAFF_HEADING.test(strippedHeading);

    if (
      unit?.kind === 'school_district' &&
      isForeignSchoolCommitteeHeading(strippedHeading, unit.name)
    ) {
      heading = strippedHeading;
      headingLevelNum = level;
      realHeading = isMarkdownHeading;
      currentGroupLabel = undefined;
      continue;
    }

    const isRoleCardHeading =
      ROLE_CARD_HEADING.test(strippedHeading) &&
      !STAFF_HEADING.test(strippedHeading) &&
      (!OTHER_BODY.test(strippedHeading) || /^trustee\s*\//i.test(strippedHeading));
    if (isMarkdownHeading) {
      const isTownGroup =
        unit?.kind === 'school_district' &&
        STRONG_HEADING.test(heading) &&
        (headingLevelNum === 0 || level > headingLevelNum) &&
        !headingHasBodyOrOther &&
        !headingHasPeople &&
        isTownSubheadingLabel(strippedHeading);
      if (isTownGroup) {
        currentGroupLabel = strippedHeading.replace(/[:\s]+$/, '').trim();
        continue;
      }
      // Preserve enclosing section heading when each person's name is styled as its own heading.
      if (!isRoleCardHeading && (!headingHasPeople || headingHasBodyOrOther)) {
        heading = strippedHeading;
        headingLevelNum = level;
        realHeading = true;
        currentGroupLabel = undefined;
      }
    } else if (
      unit?.kind === 'school_district' &&
      STRONG_HEADING.test(heading) &&
      !headingHasBodyOrOther &&
      !headingHasPeople &&
      line.length <= 45 &&
      /:$|\(\d+\)$/.test(line) &&
      isTownSubheadingLabel(line)
    ) {
      currentGroupLabel = line.replace(/[:\s]+$/, '').trim();
      continue;
    } else if (
      line.length <= 60 &&
      headingHasBodyOrOther &&
      !headingHasPeople &&
      !isRoleCardHeading
    ) {
      heading = strippedHeading;
      headingLevelNum = 0;
      realHeading = false;
      currentGroupLabel = undefined;
    }

    if (line.length > 400) continue;
    for (const pair of extractPersons(line, ownWords)) {
      const { role, type } = roleNearLine(effectiveLines, i, ownWords);
      const resolvedType = type ?? (STRONG_HEADING.test(heading) ? 'listed' : null);
      if (resolvedType === null) continue;
      const key = `${pair[0]}|${pair[1]}`;
      const existing = byPerson.get(key);
      if (existing === undefined || (existing.roleType === 'listed' && resolvedType !== 'listed')) {
        byPerson.set(key, {
          person: pair,
          lineIndex: i,
          line: line.slice(0, 140),
          role: role.slice(0, 120),
          roleType: resolvedType,
          heading: heading.slice(0, 80),
          realHeading,
          ...(currentGroupLabel !== undefined ? { groupLabel: currentGroupLabel } : {}),
        });
      }
    }
  }

  return [...byPerson.values()];
}

function subjectOther(headings: readonly string[], unit: RouterUnit): boolean {
  const inspect = [
    ...headings.slice(0, 2),
    ...(headings.length > 0 ? [headings[headings.length - 1] as string] : []),
  ];
  const unitLower = unit.name.toLowerCase();
  const genericBodyWords = new Set([
    'board',
    'commission',
    'committee',
    'authority',
    'council',
    'department',
    'office',
    'district',
  ]);
  for (const h of inspect) {
    const bare = h.replace(/[^A-Za-z ]+/g, ' ').trim();
    if (BARE_BODY_HEADING.test(bare) || (STRONG_HEADING.test(h) && !OTHER_BODY.test(h))) {
      return false;
    }
    if (BODY_WORD.test(h) && h.length < 90 && !/boards? (?:&|and) comm|agenda|minutes/i.test(h)) {
      const words = h.toLowerCase().match(/[a-z]{5,}/g) ?? [];
      if (words.some((w) => !genericBodyWords.has(w) && unitLower.includes(w))) {
        return false;
      }
      return true;
    }
  }
  return false;
}

function checkGovernmentBase(
  unit: RouterUnit,
  homeText: string,
  homeTitle: string,
  homeUrl: string,
): string | null {
  const st = unit.state.toUpperCase();
  const stateName = STATE_NAMES[st] ?? st;
  const hits = new Map<string, number>();
  let bestCount = 0;
  for (const [code, full] of Object.entries(STATE_NAMES)) {
    const rx = new RegExp(`\\b${escapeRegExp(full)}\\b|,\\s*${code}\\b(?:\\s+\\d{5})?`, 'g');
    const count = (homeText.match(rx) ?? []).length;
    hits.set(code, count);
    if (count > bestCount) bestCount = count;
  }
  const mine = hits.get(st) ?? 0;
  const urlMatchesState = new RegExp(
    `[.-]${st.toLowerCase()}\\.(?:us|gov)|${st.toLowerCase()}\\.gov|${escapeRegExp(stateName.replace(/\s+/g, '').toLowerCase())}`,
    'i',
  ).test(homeUrl);
  const okState = (mine > 0 && mine >= bestCount * 0.5) || urlMatchesState;

  const rawWords = unit.name.toLowerCase().match(/[a-z]+/g) ?? [];
  const coreFiltered = rawWords.filter((w) => !CIVIC_STOP_WORDS.has(w) && w.length > 2);
  const core = coreFiltered.length > 0 ? coreFiltered : rawWords;
  const titleLower = homeTitle.toLowerCase();
  let reason: string | null = null;
  if (!okState) {
    reason = bestCount > 0 ? 'state not stated or another state leads' : 'no state on page';
  }

  if (
    (unit.kind === 'city' || unit.kind === 'township' || unit.kind === 'county') &&
    core.length > 0
  ) {
    const corePhrase = core.join(' ');
    const escapedCore = escapeRegExp(corePhrase);
    const kindHits = new Set<string>();
    const preRx = new RegExp(
      `(city|town|village|borough|township|charter township|county|parish) of ${escapedCore}`,
      'g',
    );
    const postRx = new RegExp(
      `${escapedCore} (city|town|village|borough|township|county|parish)\\b`,
      'g',
    );
    for (const m of titleLower.matchAll(preRx)) if (m[1]) kindHits.add(m[1]);
    for (const m of titleLower.matchAll(postRx)) if (m[1]) kindHits.add(m[1]);

    const wanted: ReadonlySet<string> =
      unit.kind === 'county'
        ? new Set(['county', 'parish', 'borough'])
        : unit.kind === 'township'
          ? new Set(['township', 'town', 'charter township'])
          : new Set(['city', 'town', 'village', 'borough']);
    if (kindHits.size > 0 && ![...kindHits].some((k) => wanted.has(k))) {
      reason = `site names another kind: ${[...kindHits].sort().join('/')}`;
    }

    const unitLower = unit.name.toLowerCase();
    const pairs: readonly (readonly [string, string])[] = [
      ['village of', 'town of'],
      ['town of', 'village of'],
      ['city of', 'town of'],
      ['town of', 'city of'],
    ];
    for (const [a, b] of pairs) {
      if (
        unitLower.startsWith(a) &&
        titleLower.includes(`${b} ${corePhrase}`) &&
        !titleLower.includes(`${a} ${corePhrase}`)
      ) {
        reason = `site is the ${b} same name`;
      }
    }
  }
  return reason;
}

/** Check 1: right government — rejects wrong state postal addresses, chamber/spam sites, and wrong government kinds. */
export function checkRightGovernment(
  unit: RouterUnit,
  homeText: string,
  homeTitle: string,
  homeUrl: string,
  sameNameElsewhere = false,
): string | null {
  const st = unit.state.toUpperCase();
  const stateName = STATE_NAMES[st] ?? st;
  let bestStateCount = 0;
  let ownStateCount = 0;
  for (const [code, full] of Object.entries(STATE_NAMES)) {
    const rx = new RegExp(`(?:\\b${escapeRegExp(full)}|,\\s*${code})\\.?,?\\s+\\d{5}\\b`, 'g');
    const count = (homeText.match(rx) ?? []).length;
    if (code === st) ownStateCount = count;
    if (count > bestStateCount) bestStateCount = count;
  }
  const urlMatchesState = new RegExp(
    `[.-]${st.toLowerCase()}\\.(?:us|gov)|${st.toLowerCase()}\\.gov|${escapeRegExp(stateName.replace(/\s+/g, '').toLowerCase())}`,
    'i',
  ).test(homeUrl);
  if (bestStateCount >= 1 && ownStateCount === 0 && !urlMatchesState) {
    return 'every postal address on the home page is in another state';
  }
  if (
    /\b(?:chamber of commerce|tourism|visitors? bureau|casino|domain (?:is )?for sale)\b/i.test(
      homeTitle,
    ) &&
    !/chamber|tourism|visitors/i.test(unit.name)
  ) {
    return 'site of another body';
  }
  const base = checkGovernmentBase(unit, homeText, homeTitle, homeUrl);
  if (base !== null && base.startsWith('site is the') && !sameNameElsewhere) return null;
  if (
    base !== null &&
    base.startsWith('site names another kind') &&
    (sameNameElsewhere || base.includes('county'))
  ) {
    return base;
  }
  if (base !== null && base.startsWith('site is the')) return base;
  return null;
}

function checkRightBoardBase(
  unit: RouterUnit,
  row: ParsedRosterRow,
  signals: PageSignals,
): string | null {
  const unitLower = unit.name.toLowerCase();
  const otherHeading = row.realHeading || !signals.ownBody ? OTHER_BODY.exec(row.heading) : null;
  const staffHeading =
    (row.realHeading || !signals.ownBody) &&
    STAFF_HEADING.test(row.heading) &&
    !STRONG_HEADING.test(row.heading);
  if (staffHeading) {
    const unambiguousBoardRole =
      !HARD_STAFF_ROLE.test(row.role) &&
      !STAFF_TITLE.test(row.role) &&
      /\b(?:mayor|council ?(?:member|man|woman|person)s?|council(?:l)?or|alder\w+|select(?:man|woman|person|board)|commissioner|supervisor(?! of)|trustee|regent|board member|board president|board chair\w*|school board)\b/i.test(
        row.role,
      );
    if (!unambiguousBoardRole) {
      return 'under a staff heading';
    }
  }
  if (
    otherHeading?.[0] !== undefined &&
    !unitLower.includes(otherHeading[0].toLowerCase()) &&
    !STRONG_HEADING.test(row.heading.replace(otherHeading[0], ''))
  ) {
    return 'under heading of another body';
  }
  const otherRole = OTHER_BODY.exec(row.role);
  if (
    otherRole?.[0] !== undefined &&
    !unitLower.includes(otherRole[0].toLowerCase()) &&
    /(?:commission|committee|board|authority|foundation)/i.test(row.role) &&
    !/\b(?:mayor|council ?(?:member|man|woman)|trustee|president|chair)\b/i.test(row.role)
  ) {
    return 'role names another body';
  }
  if (signals.otherBody && !signals.ownBody) return 'page is another body';
  if (
    (unit.kind === 'city' || unit.kind === 'township' || unit.kind === 'county') &&
    /\b(?:school board|board of education|chamber|foundation|senator|state representative|congress\w*|governor|assembly ?(?:man|woman|member))\b/i.test(
      `${row.heading} ${row.role}`,
    )
  ) {
    return 'another government';
  }
  return null;
}

/** Check 2: right board — verifies the row belongs to the unit's governing body, not a subcommittee or other body. */
export function checkRightBoard(
  unit: RouterUnit,
  row: ParsedRosterRow,
  signals: PageSignals,
): string | null {
  const ownHeading = STRONG_HEADING.test(row.heading);
  if (
    signals.subjectOther &&
    !/\b(?:mayor|council ?(?:member|man|woman)|alder\w+)\b/i.test(row.role)
  ) {
    return 'the page is about another body';
  }
  const base = checkRightBoardBase(unit, row, signals);
  if (base === null) {
    const specificRole =
      /\b(?:mayor|council ?(?:member|man|woman|person)s?|council(?:l)?or|council|alder\w+|select(?:man|woman|men|board)|supervisor|commissioner)\b/i.test(
        row.role,
      );
    if (
      (unit.kind === 'city' || unit.kind === 'township' || unit.kind === 'county') &&
      !signals.ownBody &&
      !ownHeading &&
      !specificRole
    ) {
      return 'nothing on the page says this is the governing body';
    }
    if (
      unit.kind === 'school_district' &&
      !signals.ownBody &&
      !ownHeading &&
      (HARD_STAFF_ROLE.test(row.role) ||
        !/\b(?:school board|board of education|board of trustees|board of directors|governing board|board member|trustee|regent)\b/i.test(
          row.role,
        ))
    ) {
      return 'nothing on the page says this is the governing body';
    }
    return null;
  }
  if (base === 'another government') return base;
  const specificSeat =
    /\b(?:mayor|council ?(?:member|man|woman|person)|council(?:l)?or|alder\w+|selectman|selectwoman|township trustee|city trustee)\b/i.test(
      row.role,
    );
  if (base === 'page is another body' && (ownHeading || specificSeat)) return null;
  if (base === 'under heading of another body') {
    const match = OTHER_BODY.exec(row.heading);
    const word = match?.[0]?.toLowerCase() ?? '';
    const allowedHeadingWords = new Set([
      'staff',
      'elections',
      'election',
      'history',
      'employment',
      'jobs',
      'job',
      'police',
      'fire',
      'public works',
    ]);
    if (specificSeat || (allowedHeadingWords.has(word) && SEAT_ROLE_STRICT.test(row.role))) {
      return null;
    }
  }
  return base;
}

/** Returns the first matching statutory officer entry for `role`, or null when none matches. */
export function matchLawOfficer(
  role: string,
  law: RouterLaw | null | undefined,
): RouterLawOffice | null {
  if (!law || law.outcome !== 'offices') return null;
  for (const office of law.offices) {
    if (office.elected === false) continue;
    const key = office.officeType.toLowerCase();
    if (LAW_OFFICER_RULES.some(([word, rx]) => rx.test(role) && key.includes(word))) {
      return office;
    }
  }
  return null;
}

/** True when `role` matches a statutory elected officer in `law`. */
export function isLawOfficer(role: string, law: RouterLaw | null | undefined): boolean {
  return matchLawOfficer(role, law) !== null;
}

/** Base staff/officer check used by both governing-body routing and one-person post verification. */
export function checkStaffBase(
  row: ParsedRosterRow,
  unit: RouterUnit,
  signals: PageSignals,
  law: RouterLaw | null | undefined,
): string | null {
  let reason: string | null = null;
  if (FORMER_V1.test(row.role) || FORMER_V1.test(row.heading)) {
    reason = 'former or candidate';
  } else if (row.roleType === 'staff') {
    reason = 'staff title';
  } else if (
    row.roleType === 'soft' &&
    !(
      (unit.kind === 'special_district' || unit.kind === 'school_district') &&
      signals.ownBody &&
      /secretary|treasurer/i.test(row.role)
    )
  ) {
    reason = 'clerk, treasurer or like: needs the state list';
  }

  if (
    (reason === 'staff title' || reason === 'clerk, treasurer or like: needs the state list') &&
    isLawOfficer(row.role, law) &&
    !SINGLE_OFFICER_STOP_WORDS.test(row.role) &&
    !SINGLE_OFFICER_STOP_WORDS.test(row.line) &&
    !/\b(?:office of|deputy|assistant|executive assistant)\b/i.test(row.heading)
  ) {
    return null;
  }
  if (reason !== null && reason.startsWith('clerk')) {
    return 'clerk, treasurer or like, not on the state list';
  }
  return reason;
}

/** Check 3: member not staff — filters out staff, former officials, candidates, and unverified officers. */
export function checkMemberNotStaff(
  row: ParsedRosterRow,
  unit: RouterUnit,
  signals: PageSignals,
  law?: RouterLaw | null,
): string | null {
  if (FORMER_V2.test(row.role) || FORMER_V2.test(row.heading)) {
    return 'former or candidate';
  }
  let base = checkStaffBase(row, unit, signals, law);
  if (base === null) return null;
  if (base === 'former or candidate') {
    const cleanedRole = row.role.replace(/contact:|sponsor|served (?:as|from)/gi, '');
    base = checkStaffBase({ ...row, role: cleanedRole }, unit, signals, law);
    if (base === null) return null;
  }

  const ownHeading = STRONG_HEADING.test(row.heading) || signals.ownBody;
  const lineLower = row.line.toLowerCase();
  if (
    unit.kind === 'special_district' &&
    /\b(?:assistant|asst\.?) (?:secretary|treasurer)\b|^\W*(?:secretary|treasurer)\W*$/i.test(
      row.role,
    )
  ) {
    return null;
  }
  const rolePrefix = row.role.replace(/^[# ]+|[# ]+$/g, '').slice(0, 25);
  if (
    base !== 'staff title' &&
    !HARD_STAFF_ROLE.test(row.role) &&
    !STAFF_TITLE.test(row.role) &&
    STRONG_HEADING.test(row.heading) &&
    !signals.otherBody &&
    !STAFF_TITLE.test(row.line) &&
    row.role !== '' &&
    !row.line.includes(rolePrefix)
  ) {
    return null;
  }
  if (
    (unit.kind === 'special_district' || unit.kind === 'school_district') &&
    ownHeading &&
    !HARD_STAFF_ROLE.test(row.role) &&
    OFFICER_ROLE.test(row.role) &&
    !/\b(?:board secretary|recording|administrative|clerk|staff|manager|office)\b/i.test(row.role)
  ) {
    return null;
  }
  if (
    row.role.includes('|') &&
    !HARD_STAFF_ROLE.test(row.role) &&
    SEAT_ROLE_STRICT.test(row.line)
  ) {
    return null;
  }
  if (
    base !== 'staff title' &&
    !HARD_STAFF_ROLE.test(row.role) &&
    !STAFF_TITLE.test(row.role) &&
    !STAFF_TITLE.test(row.line) &&
    ownHeading &&
    !lineLower.includes(row.role.slice(0, 20).toLowerCase()) &&
    SEAT_ROLE_STRICT.test(row.line)
  ) {
    return null;
  }
  return base;
}

function checkAppointedBase(unit: RouterUnit, siteText: string): string | null {
  const mentionsAppointed = APPOINTED_PATTERN.test(siteText);
  const usuallyAppointed =
    unit.kind === 'special_district' &&
    USUALLY_APPOINTED_KIND.test(`${unit.name} ${unit.functionName ?? ''}`);

  if (unit.kind === 'special_district') {
    const mentionsElected =
      /(?:elected (?:by|at|to|from|board|members|directors|commissioners|trustees)|publicly elected|locally elected|general election|board (?:member )?election|are elected|is elected)/i.test(
        siteText,
      );
    if (mentionsAppointed && !mentionsElected) return 'page says appointed';
    if (usuallyAppointed && !mentionsElected) return 'kind usually appointed, no word of election';
  } else if (
    mentionsAppointed &&
    unit.kind === 'school_district' &&
    /(?:appointed by the (?:mayor|city council|county|governor|town)|board of managers)/i.test(
      siteText,
    )
  ) {
    return 'page says appointed';
  }
  return null;
}

/** Check 4: elected not appointed — rejects boards proven appointed by law or site statements. */
export function checkElectedNotAppointed(
  unit: RouterUnit,
  siteText: string,
  law?: RouterLaw | null,
): string | null {
  if (law?.outcome === 'not_elected') {
    if (
      /(?:pre-?filing notice|board members are elected|trustees are elected|elected board of|consolidated election)/i.test(
        siteText,
      )
    ) {
      return null;
    }
    return 'law block: board not elected';
  }

  if (
    /community development district|metropolitan district|municipal utility|water|sanit|irrigation|fire/i.test(
      unit.name,
    ) &&
    !/authority|agency|joint|regional/i.test(unit.name)
  ) {
    const explicitlyAppointed =
      /(?:board|commissioners|directors|trustees)[^.\n]{0,60}\b(?:are|is) appointed by/i.test(
        siteText,
      ) && !/\belected\b/i.test(siteText);
    return explicitlyAppointed ? 'page says appointed' : null;
  }

  let base: string | null;
  if (
    unit.kind === 'special_district' &&
    law?.outcome === 'offices' &&
    !(law.offices[0]?.electedBoard ?? false)
  ) {
    base =
      checkAppointedBase(unit, siteText) === 'page says appointed' ? 'page says appointed' : null;
  } else {
    base = checkAppointedBase(unit, siteText);
  }

  if (
    base === 'page says appointed' &&
    /(?:governed by an elected|\belected\b[^.\n]{0,40}(?:board|commissioners|directors|trustees))/i.test(
      siteText,
    )
  ) {
    return null;
  }
  return base;
}

/**
 * End-to-end content router and four-check filter over one confirmed site's downloaded pages
 * (home page first). Returns routed URLs, all extracted rows with check reasons, and rows
 * passing all four checks.
 */
export function routeAndCheckPages(
  unit: RouterUnit,
  pages: readonly DownloadedPage[],
  opts: {
    readonly law?: RouterLaw | null;
    readonly sameNameElsewhere?: boolean;
    readonly cap?: number;
    readonly floor?: number;
  } = {},
): RouteAndCheckResult {
  if (pages.length === 0) return { send: [], rows: [], kept: [] };
  const home = pages[0] as DownloadedPage;
  const homeStructured = extractStructuredLines(home.html);
  const homeLines = new Set(homeStructured);
  const { selectedIndices, signalsByIndex } = routeContentPages(pages, unit, {
    ...(opts.cap !== undefined ? { cap: opts.cap } : {}),
    ...(opts.floor !== undefined ? { floor: opts.floor } : {}),
    homeIndex: 0,
  });

  const ownWords = ownWordsOf(`${unit.name} ${unit.county ?? ''}`);
  // Keep raw homeText strictly in memory for check 1 state/ZIP comparison; never return or log it.
  const homeText = homeStructured.join('\n');
  const siteIndices = [0, ...selectedIndices.filter((i) => i !== 0)];
  const siteText = siteIndices
    .map((i) => {
      const p = pages[i];
      return p ? extractStructuredLines(p.html).join('\n') : '';
    })
    .join('\n');

  const government = checkRightGovernment(
    unit,
    homeText,
    extractHtmlTitle(home.html),
    home.url,
    opts.sameNameElsewhere ?? false,
  );
  const appointed = checkElectedNotAppointed(unit, siteText, opts.law);

  const rows: CheckedRosterRow[] = [];
  const seenPeople = new Set<string>();
  for (const idx of selectedIndices) {
    const page = pages[idx];
    const sig = signalsByIndex.get(idx);
    if (!page || !sig) continue;
    const bodyLines = extractBodyLines(page.html, homeLines, idx === 0);
    const headings = idx === 0 ? [] : extractPageHeadings(page.url, bodyLines, page.html);
    const enrichedSignals: PageSignals = {
      ...sig,
      subjectOther: headings.length > 0 && subjectOther(headings, unit),
    };
    for (const row of extractRosterRows(bodyLines, ownWords, unit)) {
      const key = `${row.person[0]}|${row.person[1]}`;
      if (seenPeople.has(key)) continue;
      seenPeople.add(key);
      rows.push({
        url: page.url,
        person: row.person,
        role: row.role,
        heading: row.heading,
        government,
        body: checkRightBoard(unit, row, enrichedSignals),
        staff: checkMemberNotStaff(row, unit, enrichedSignals, opts.law),
        appointed,
      });
    }
  }

  const kept = rows.filter(
    (r) => r.government === null && r.body === null && r.staff === null && r.appointed === null,
  );
  return {
    send: selectedIndices.map((i) => pages[i]?.url).filter((u): u is string => u !== undefined),
    rows,
    kept,
  };
}

// ---------------------------------------------------------------------------------------------
// One-person county and town officer pass rule (own site alone under three conditions)

export type ReviewHoldStatus = 'hold_for_review' | 'live';

export type SingleOfficerGateOptions = {
  readonly law: RouterLaw | null | undefined;
  /** Most recent election date (`YYYY-MM-DD`) for the post, or map by office slug. */
  readonly lastVoteDate?: string | Readonly<Record<string, string | null>> | null;
  /** Last known modification or edition date (`YYYY-MM-DD`) of the page, or map by URL. */
  readonly pageChangedOn?: string | Readonly<Record<string, string | null>> | null;
  readonly sameNameElsewhere?: boolean;
  /** Number of randomly sampled results already verified by eye (first 100 stay held for review). */
  readonly reviewedCount?: number;
};

export type SingleOfficerDecision = {
  readonly url: string;
  readonly person: readonly [string, string];
  readonly role: string;
  readonly officeSlug: string | null;
  readonly officeType: string | null;
  readonly verdict: 'pass' | 'hold';
  readonly reason: string;
  readonly reviewStatus: ReviewHoldStatus;
};

export type SingleOfficerGateResult = {
  readonly passed: readonly SingleOfficerDecision[];
  readonly held: readonly SingleOfficerDecision[];
  readonly reviewStatus: ReviewHoldStatus;
};

function resolveDateField(
  source: string | Readonly<Record<string, string | null>> | null | undefined,
  key: string,
): string | null {
  if (source === undefined || source === null) return null;
  if (typeof source === 'string') return source.trim() === '' ? null : source.trim();
  const val = source[key];
  return typeof val === 'string' && val.trim() !== '' ? val.trim() : null;
}

/**
 * Evaluates one-person posts (clerk, treasurer, or county officer) on a county or town/township's
 * own site alone. A candidate passes only when all three conditions hold:
 * 1. The title stands beside the name with no disqualifying stop words (deputy, assistant, acting,
 *    interim, appointed, executive assistant, manager, administrator, office of).
 * 2. The unit's statutory law row confirms the office is elected (`elected === true`).
 * 3. No election for that post occurred on or after the page's last recorded change date.
 *
 * The first 100 passing names stay marked `hold_for_review` until eye-checked against a second source.
 */
export function evaluateSingleOfficerPages(
  unit: RouterUnit,
  pages: readonly DownloadedPage[],
  opts: SingleOfficerGateOptions,
): SingleOfficerGateResult {
  const reviewStatus: ReviewHoldStatus =
    (opts.reviewedCount ?? 0) >= 100 ? 'live' : 'hold_for_review';
  if (pages.length === 0) return { passed: [], held: [], reviewStatus };

  const home = pages[0] as DownloadedPage;
  const homeStructured = extractStructuredLines(home.html);
  const homeLines = new Set(homeStructured);
  const homeText = homeStructured.join('\n');
  const siteText = pages.map((p) => extractStructuredLines(p.html).join('\n')).join('\n');
  const ownWords = ownWordsOf(`${unit.name} ${unit.county ?? ''}`);

  const government = checkRightGovernment(
    unit,
    homeText,
    extractHtmlTitle(home.html),
    home.url,
    opts.sameNameElsewhere ?? false,
  );
  const appointed = checkElectedNotAppointed(unit, siteText, opts.law);

  const passed: SingleOfficerDecision[] = [];
  const held: SingleOfficerDecision[] = [];
  const seenKey = new Set<string>();

  for (let idx = 0; idx < pages.length; idx += 1) {
    const page = pages[idx];
    if (page === undefined) continue;
    const bodyLines = extractBodyLines(page.html, homeLines, idx === 0);
    if (isTemplateFillerPage(bodyLines.join('\n'))) continue;
    const sig = extractPageSignals(page, idx === 0, unit, homeLines);
    const extracted = extractRosterRows(bodyLines, ownWords, unit);

    for (const row of extracted) {
      // Only consider rows whose title stands directly beside the name and matches a statutory officer pattern.
      if (row.role.trim() === '' || row.roleType === 'listed') continue;
      const matchesAnyOfficerTitle = LAW_OFFICER_RULES.some(([, rx]) => rx.test(row.role));
      if (!matchesAnyOfficerTitle) continue;

      const dedupeKey = `${row.person[0]}|${row.person[1]}|${row.role.toLowerCase()}`;
      if (seenKey.has(dedupeKey)) continue;
      seenKey.add(dedupeKey);

      const matchedOffice = matchLawOfficer(row.role, opts.law);
      const officeSlug = matchedOffice?.slug ?? null;
      const officeType = matchedOffice?.officeType ?? null;

      let holdReason: string | null = null;
      if (unit.kind !== 'county' && unit.kind !== 'township') {
        holdReason = 'not a county or town single-officer scope';
      } else if (government !== null) {
        holdReason = government;
      } else if (appointed !== null) {
        holdReason = appointed;
      } else if (
        FORMER_V2.test(row.role) ||
        FORMER_V2.test(row.heading) ||
        FORMER_V2.test(row.line)
      ) {
        holdReason = 'former or candidate';
      } else if (
        SINGLE_OFFICER_STOP_WORDS.test(row.role) ||
        SINGLE_OFFICER_STOP_WORDS.test(row.line) ||
        /\b(?:office of|deputy|assistant|executive assistant)\b/i.test(row.heading)
      ) {
        holdReason = 'disqualifying stop word in title';
      } else if (HARD_STAFF_ROLE.test(row.role) || HARD_STAFF_ROLE.test(row.line)) {
        holdReason = 'staff title';
      } else if (matchedOffice === null || matchedOffice.elected !== true) {
        holdReason = 'law row does not confirm elected office';
      } else {
        const staffCheck = checkStaffBase(row, unit, sig, opts.law);
        if (staffCheck !== null) {
          holdReason = staffCheck;
        } else {
          const voteDate = resolveDateField(opts.lastVoteDate, matchedOffice.slug);
          const changedOn = resolveDateField(opts.pageChangedOn, page.url);
          if (voteDate !== null && (changedOn === null || changedOn <= voteDate)) {
            holdReason = 'vote since last change of page';
          }
        }
      }

      const decision: SingleOfficerDecision = {
        url: page.url,
        person: row.person,
        role: row.role.replace(/^#+ ?/, '').trim(),
        officeSlug,
        officeType,
        verdict: holdReason === null ? 'pass' : 'hold',
        reason: holdReason ?? 'title beside name, elected by law, no vote since page changed',
        reviewStatus,
      };
      if (holdReason === null) passed.push(decision);
      else held.push(decision);
    }
  }

  return { passed, held, reviewStatus };
}

// ---------------------------------------------------------------------------------------------
// Grouped regional school committees (by town) and multi-judge local courts

export type RouterSizeQuestion = {
  readonly url: string;
  readonly namesCount: number;
  readonly modelSeats: number | null;
  readonly pageSeats: number | null;
  readonly reason: string;
};

export type GroupedSchoolCommitteeMember = {
  readonly url: string;
  readonly person: readonly [string, string];
  readonly role: string;
  readonly townLabel: string | null;
};

export type GroupedSchoolCommitteeResult = {
  readonly url: string;
  readonly members: readonly GroupedSchoolCommitteeMember[];
  readonly pageSeats: number | null;
  readonly modelSeats: number | null;
  readonly sizeQuestion: RouterSizeQuestion | null;
  readonly reviewStatus: ReviewHoldStatus;
};

/**
 * Reads a regional school committee page where members are grouped under town subheadings.
 * Cuts the page at any second district's heading, treats town subheadings as district labels
 * rather than block-ending headings, reads the printed committee size when present, and emits
 * a size question without dropping any names whenever the extracted count disagrees with our
 * modeled seat count or the page's stated size.
 */
export function readGroupedSchoolCommittee(
  unit: RouterUnit,
  pages: readonly DownloadedPage[],
  opts: {
    readonly modelSeats?: number | null;
    readonly sameNameElsewhere?: boolean;
    readonly reviewedCount?: number;
  } = {},
): GroupedSchoolCommitteeResult {
  const reviewStatus: ReviewHoldStatus =
    (opts.reviewedCount ?? 0) >= 100 ? 'live' : 'hold_for_review';
  const modelSeats = opts.modelSeats ?? null;
  if (pages.length === 0) {
    return {
      url: '',
      members: [],
      pageSeats: null,
      modelSeats,
      sizeQuestion: null,
      reviewStatus,
    };
  }

  const home = pages[0] as DownloadedPage;
  const homeStructured = extractStructuredLines(home.html);
  const homeLines = new Set(homeStructured);
  const homeText = homeStructured.join('\n');
  const ownWords = ownWordsOf(`${unit.name} ${unit.county ?? ''}`);

  const government = checkRightGovernment(
    unit,
    homeText,
    extractHtmlTitle(home.html),
    home.url,
    opts.sameNameElsewhere ?? false,
  );
  if (government !== null) {
    return {
      url: home.url,
      members: [],
      pageSeats: null,
      modelSeats,
      sizeQuestion: null,
      reviewStatus,
    };
  }

  const candidatePages = pages.length > 1 ? pages.slice(1) : pages;
  let bestUrl = candidatePages[0]?.url ?? home.url;
  let bestMembers: GroupedSchoolCommitteeMember[] = [];
  let bestPageSeats: number | null = null;

  for (const page of candidatePages) {
    const isHome = page === home;
    const rawBodyLines = extractBodyLines(page.html, homeLines, isHome);
    if (isTemplateFillerPage(rawBodyLines.join('\n'))) continue;
    const slicedText = sliceTextForSchoolDistrict(rawBodyLines.join('\n'), unit.name);
    const slicedLines = slicedText.split('\n').filter(Boolean);
    const title = extractHtmlTitle(page.html);

    const rows = extractRosterRows(slicedLines, ownWords, unit);
    const sig = extractPageSignals(page, isHome, unit, homeLines);
    const members: GroupedSchoolCommitteeMember[] = [];
    const seen = new Set<string>();

    for (const row of rows) {
      if (isForeignSchoolCommitteeHeading(row.heading, unit.name)) continue;
      if (checkMemberNotStaff(row, unit, sig, null) !== null) continue;
      if (OTHER_BODY.test(row.heading) && !STRONG_HEADING.test(row.heading)) continue;
      if (STAFF_HEADING.test(row.heading) && !STRONG_HEADING.test(row.heading)) continue;
      const key = `${row.person[0]}|${row.person[1]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      members.push({
        url: page.url,
        person: row.person,
        role: row.role.replace(/^#+ ?/, '').trim(),
        townLabel: row.groupLabel ?? null,
      });
    }

    const sizeRead = readBoardSizeFromPages({
      kind: 'school_district',
      state: unit.state,
      unitName: unit.name,
      best: { url: page.url, title, main: slicedText },
    });

    if (
      members.length > bestMembers.length ||
      (members.length === bestMembers.length && bestPageSeats === null && sizeRead.size !== null)
    ) {
      bestUrl = page.url;
      bestMembers = members;
      bestPageSeats = sizeRead.size;
    }
  }

  let sizeQuestion: RouterSizeQuestion | null = null;
  if (bestMembers.length > 0) {
    const exceedsModel = modelSeats !== null && bestMembers.length > modelSeats;
    const differsFromPage = bestPageSeats !== null && bestPageSeats !== bestMembers.length;
    const pageDiffersFromModel =
      bestPageSeats !== null && modelSeats !== null && bestPageSeats !== modelSeats;
    if (exceedsModel || differsFromPage || pageDiffersFromModel) {
      const parts: string[] = [`${String(bestMembers.length)} names extracted`];
      if (bestPageSeats !== null) parts.push(`page states ${String(bestPageSeats)}`);
      if (modelSeats !== null) parts.push(`model has ${String(modelSeats)}`);
      sizeQuestion = {
        url: bestUrl,
        namesCount: bestMembers.length,
        modelSeats,
        pageSeats: bestPageSeats,
        reason: parts.join('; '),
      };
    }
  }

  return {
    url: bestUrl,
    members: bestMembers,
    pageSeats: bestPageSeats,
    modelSeats,
    sizeQuestion,
    reviewStatus,
  };
}

const COURT_STAFF_RE =
  /\b(?:judicial\s+assistant|administrative\s+assistant|legal\s+assistant|executive\s+assistant|assistant(?:\s+to)?|court\s+(?:administrator|coordinator|reporter|clerk|manager|director|specialist|officer)|clerk\s+of\s+(?:the\s+)?(?:state\s+|county\s+|district\s+|superior\s+|circuit\s+|municipal\s+|probate\s+)?court|deputy\s+clerk|staff\s+attorney|law\s+clerk|bailiff|paralegal|secretary|receptionist|probation|solicitor(?:-general)?|district\s+attorney|prosecut\w+|public\s+defender|mediator|interpreter|case\s+manager|calendar\s+clerk|marshal|sheriff)\b/i;

const COURT_INACTIVE_JUDGE_RE =
  /\b(?:former|past|previous|retired|emeritus|deceased|late|acting|interim|visiting|pro\s+tem\w*|candidate|senior\s+status)\b/i;

const JUDGE_TITLE_INLINE_RE =
  /\b(?:(?:the\s+)?honorable|hon\.|(?:chief|presiding|associate|state\s+court|county\s+court|district\s+court|municipal\s+court|probate\s+court|superior\s+court|circuit\s+court|magistrate\s+court|county|district|municipal|probate|superior|circuit|magistrate|state|town|city|village)\s+judge|\bjudge\b)\b/i;

const JUDGE_LABEL_ONLY_RE =
  /^(?:#{1,6}\s+)?(?:(?:the\s+)?honorable|(?:chief|presiding|associate|state\s+court|county\s+court|district\s+court|municipal\s+court|probate\s+court|superior\s+court|circuit\s+court|magistrate\s+court|county|district|municipal|probate|superior|circuit|magistrate|state|town|city|village)\s+judge|judge|judges)\s*:?$/i;

const JUDGE_TITLE_STRIP_RE =
  /\b(?:(?:the\s+)?honorable|hon\.|(?:chief|presiding|associate|state\s+court|county\s+court|district\s+court|municipal\s+court|probate\s+court|superior\s+court|circuit\s+court|magistrate\s+court|county|district|municipal|probate|superior|circuit|magistrate|state|town|city|village)\s+judge|judge)\b\.?:?\s*/gi;

function extractJudgePersons(
  line: string,
  ownWords: ReadonlySet<string>,
): readonly (readonly [string, string])[] {
  const direct = extractPersons(line, ownWords);
  if (direct.length > 0) return direct;
  const withoutJudgeTitle = line.replace(JUDGE_TITLE_STRIP_RE, ' ').replace(/\s+/g, ' ').trim();
  if (withoutJudgeTitle === '' || withoutJudgeTitle === line) return [];
  return extractPersons(withoutJudgeTitle, ownWords);
}

export type CourtJudgeRow = {
  readonly url: string;
  readonly person: readonly [string, string];
  readonly title: string;
};

export type MultiJudgeCourtResult = {
  readonly url: string;
  readonly judges: readonly CourtJudgeRow[];
  readonly droppedStaff: readonly {
    readonly person: readonly [string, string];
    readonly line: string;
  }[];
  readonly pageSeats: number | null;
  readonly modelSeats: number | null;
  readonly sizeQuestion: RouterSizeQuestion | null;
  readonly reviewStatus: ReviewHoldStatus;
};

/**
 * Reads a local court page with one or more judges: extracts one judge name after each judge
 * or honorable title, strictly drops judicial assistants and other court staff, reads any
 * stated bench size, and emits a size question without dropping names whenever the page lists
 * more judges than the modeled seat count.
 */
export function readMultiJudgeCourt(
  unit: RouterUnit,
  pages: readonly DownloadedPage[],
  opts: {
    readonly modelSeats?: number | null;
    readonly sameNameElsewhere?: boolean;
    readonly reviewedCount?: number;
  } = {},
): MultiJudgeCourtResult {
  const reviewStatus: ReviewHoldStatus =
    (opts.reviewedCount ?? 0) >= 100 ? 'live' : 'hold_for_review';
  const modelSeats = opts.modelSeats ?? null;
  if (pages.length === 0) {
    return {
      url: '',
      judges: [],
      droppedStaff: [],
      pageSeats: null,
      modelSeats,
      sizeQuestion: null,
      reviewStatus,
    };
  }

  const home = pages[0] as DownloadedPage;
  const homeStructured = extractStructuredLines(home.html);
  const homeLines = new Set(homeStructured);
  const homeText = homeStructured.join('\n');
  const ownWords = ownWordsOf(`${unit.name} ${unit.county ?? ''}`);

  const government = checkRightGovernment(
    unit,
    homeText,
    extractHtmlTitle(home.html),
    home.url,
    opts.sameNameElsewhere ?? false,
  );
  if (government !== null) {
    return {
      url: home.url,
      judges: [],
      droppedStaff: [],
      pageSeats: null,
      modelSeats,
      sizeQuestion: null,
      reviewStatus,
    };
  }

  const candidatePages = pages.length > 1 ? pages.slice(1) : pages;
  const judges: CourtJudgeRow[] = [];
  const droppedStaff: { readonly person: readonly [string, string]; readonly line: string }[] = [];
  const seenJudges = new Set<string>();
  let resultUrl = candidatePages[0]?.url ?? home.url;
  let pageSeats: number | null = null;

  for (const page of candidatePages) {
    const isHome = page === home;
    const bodyLines = extractBodyLines(page.html, homeLines, isHome);
    if (isTemplateFillerPage(bodyLines.join('\n'))) continue;
    const title = extractHtmlTitle(page.html);
    const sizeRead = readBoardSizeFromPages({
      kind: unit.kind,
      state: unit.state,
      unitName: unit.name,
      court: true,
      best: { url: page.url, title, main: bodyLines.join('\n') },
    });
    if (pageSeats === null && sizeRead.size !== null) {
      pageSeats = sizeRead.size;
    }

    let inStaffSection = false;
    let staffHeadingLevel = 0;

    for (let i = 0; i < bodyLines.length; i += 1) {
      const rawLine = bodyLines[i] ?? '';
      const stripped = rawLine.replace(/^#{1,6}\s+/, '').trim();
      const level = headingLevel(rawLine);

      if (level > 0 && extractPersons(stripped, ownWords).length === 0) {
        if (COURT_STAFF_RE.test(stripped) || STAFF_HEADING.test(stripped)) {
          inStaffSection = true;
          staffHeadingLevel = level;
          continue;
        }
        if (inStaffSection && level <= staffHeadingLevel) {
          inStaffSection = false;
          staffHeadingLevel = 0;
        }
      }

      const prevLine = i > 0 ? (bodyLines[i - 1] ?? '') : '';
      const nextLine = i + 1 < bodyLines.length ? (bodyLines[i + 1] ?? '') : '';
      const prevStripped = prevLine.replace(/^#{1,6}\s+/, '').trim();
      const nextStripped = nextLine.replace(/^#{1,6}\s+/, '').trim();

      const people = extractJudgePersons(stripped, ownWords);
      if (people.length === 0) continue;

      const isStaffLine =
        inStaffSection ||
        COURT_STAFF_RE.test(stripped) ||
        (extractPersons(prevStripped, ownWords).length === 0 &&
          COURT_STAFF_RE.test(prevStripped)) ||
        (extractPersons(nextStripped, ownWords).length === 0 &&
          headingLevel(nextLine) === 0 &&
          COURT_STAFF_RE.test(nextStripped) &&
          !JUDGE_TITLE_INLINE_RE.test(stripped));

      if (isStaffLine) {
        for (const p of people) droppedStaff.push({ person: p, line: stripped.slice(0, 140) });
        continue;
      }

      const isInactive =
        COURT_INACTIVE_JUDGE_RE.test(stripped) ||
        (extractPersons(prevStripped, ownWords).length === 0 &&
          COURT_INACTIVE_JUDGE_RE.test(prevStripped)) ||
        (extractPersons(nextStripped, ownWords).length === 0 &&
          headingLevel(nextLine) === 0 &&
          COURT_INACTIVE_JUDGE_RE.test(nextStripped));
      if (isInactive) continue;

      const hasInlineJudgeTitle = JUDGE_TITLE_INLINE_RE.test(stripped);
      const hasAboveJudgeLabel =
        extractPersons(prevStripped, ownWords).length === 0 && JUDGE_LABEL_ONLY_RE.test(prevLine);
      const hasBelowJudgeLabel =
        extractPersons(nextStripped, ownWords).length === 0 &&
        !COURT_STAFF_RE.test(nextStripped) &&
        headingLevel(nextLine) === 0 &&
        JUDGE_LABEL_ONLY_RE.test(nextStripped);

      if (!hasInlineJudgeTitle && !hasAboveJudgeLabel && !hasBelowJudgeLabel) continue;

      // Take one name per judge title (the first person named on the line).
      const [firstJudge] = people;
      if (firstJudge === undefined) continue;
      const key = `${firstJudge[0]}|${firstJudge[1]}`;
      if (seenJudges.has(key)) continue;
      seenJudges.add(key);

      const resolvedTitle = hasInlineJudgeTitle
        ? stripped
        : hasAboveJudgeLabel
          ? prevStripped
          : nextStripped;
      resultUrl = page.url;
      judges.push({
        url: page.url,
        person: firstJudge,
        title: resolvedTitle.slice(0, 120),
      });
    }
  }

  let sizeQuestion: RouterSizeQuestion | null = null;
  if (judges.length > 0) {
    const exceedsModel = modelSeats !== null && judges.length > modelSeats;
    const differsFromPage = pageSeats !== null && pageSeats !== judges.length;
    const pageDiffersFromModel =
      pageSeats !== null && modelSeats !== null && pageSeats !== modelSeats;
    if (exceedsModel || differsFromPage || pageDiffersFromModel) {
      const parts: string[] = [`${String(judges.length)} judges extracted`];
      if (pageSeats !== null) parts.push(`page states ${String(pageSeats)}`);
      if (modelSeats !== null) parts.push(`model has ${String(modelSeats)}`);
      sizeQuestion = {
        url: resultUrl,
        namesCount: judges.length,
        modelSeats,
        pageSeats,
        reason: parts.join('; '),
      };
    }
  }

  return {
    url: resultUrl,
    judges,
    droppedStaff,
    pageSeats,
    modelSeats,
    sizeQuestion,
    reviewStatus,
  };
}

// --- Multi-board & New England all-elected-offices block-by-block parsing ---

/** End of March 2027: New England towns and schools voting in March 2027 require terms past this cutoff. */
export const NEW_ENGLAND_MARCH_2027_CUTOFF = '2027-03-31';

const NEW_ENGLAND_MARCH_VOTE_STATES: ReadonlySet<string> = new Set(['NH', 'VT', 'ME', 'MA', 'RI']);

const MONTH_INDEX: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
});

/**
 * Extracts a normalized ISO end date (`YYYY-MM-DD`) from a printed term string such as
 * `Term expires 2028`, `2025-2029`, `May 2027`, `04/15/2028`, or `2027-03-09`.
 * Bare year `YYYY` in New England town/school pages resolves to `YYYY-03-31` so a bare `2027`
 * does not bypass the March 2027 turnover guard, whereas `2028` (`2028-03-31`) passes.
 */
export function parsePrintedTermEndIso(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = raw.replace(/\s+/gu, ' ').trim();
  if (text === '') return null;

  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(text);
  if (iso?.[0] !== undefined) return iso[0];

  const slashMdy = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(text);
  if (slashMdy?.[1] && slashMdy[2] && slashMdy[3]) {
    return `${slashMdy[3]}-${slashMdy[1].padStart(2, '0')}-${slashMdy[2].padStart(2, '0')}`;
  }

  const slashMy = /\b(0?[1-9]|1[0-2])\/(20\d{2})\b/u.exec(text);
  if (slashMy?.[1] && slashMy[2]) {
    const mm = slashMy[1].padStart(2, '0');
    return `${slashMy[2]}-${mm}-28`;
  }

  const namedDay =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (namedDay?.[1] && namedDay[2] && namedDay[3]) {
    const mm = MONTH_INDEX[namedDay[1].toLowerCase()];
    if (mm !== undefined) {
      return `${namedDay[3]}-${mm}-${namedDay[2].padStart(2, '0')}`;
    }
  }

  const namedMonth =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (namedMonth?.[1] && namedMonth[2]) {
    const mm = MONTH_INDEX[namedMonth[1].toLowerCase()];
    if (mm !== undefined) {
      return `${namedMonth[2]}-${mm}-28`;
    }
  }

  const yearRange = /\b20\d{2}\s*[-–—]\s*(20\d{2})\b/u.exec(text);
  if (yearRange?.[1]) {
    return `${yearRange[1]}-03-31`;
  }

  const termYear =
    /\b(?:term|exp(?:ires?)?|ends?|until|thru|through)[^0-9]{0,12}(20[2-3]\d)\b/iu.exec(text);
  if (termYear?.[1]) {
    return `${termYear[1]}-03-31`;
  }

  const bareYear = /\b(20[2-3]\d)\b/u.exec(text);
  if (bareYear?.[1]) {
    return `${bareYear[1]}-03-31`;
  }

  return null;
}

/** True when a printed term runs strictly past March 2027 (`> 2027-03-31`). */
export function isTermPastMarch2027(termText: string | null | undefined): boolean {
  const iso = parsePrintedTermEndIso(termText);
  return iso !== null && iso > NEW_ENGLAND_MARCH_2027_CUTOFF;
}

const EXCLUDED_INTERMEDIARY_BOARD =
  /\b(?:boces|board of cooperative educational services|cooperative educational services|advisory (?:board|committee|council)|appointed (?:board|committee|officials)|budget committee|library trustees?|cemetery (?:commissioners?|trustees?)|light board|planning board|zoning board|conservation commission)\b/i;

/** True when a multi-board page heading names a non-voter intermediary or unmodeled board (e.g. BOCES). */
export function isExcludedIntermediaryBoardHeading(heading: string): boolean {
  return EXCLUDED_INTERMEDIARY_BOARD.test(heading);
}

export type MultiBoardUnitTarget = RouterUnit & {
  readonly unitKey: string;
  readonly aliases?: readonly string[];
};

export type MultiBoardBlockMember = {
  readonly unitKey: string;
  readonly unitName: string;
  readonly heading: string;
  readonly person: readonly [string, string];
  readonly role: string;
  readonly termEnd: string | null;
};

export type MultiBoardBlockResult = {
  readonly members: readonly MultiBoardBlockMember[];
  readonly skippedBlocks: readonly { readonly heading: string; readonly reason: string }[];
  readonly heldForMarchTurnover: number;
};

function normalizeMatchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/gu, ' and ')
    .replace(/\b(?:central|union free|unified|regional|public)?\s*school district\b/giu, ' ')
    .replace(/\b(?:school board|board of education|prudential committee|fire district)\b/giu, ' ')
    .replace(/\b(?:town|city|village) of\b/giu, ' ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function matchMultiBoardTarget(
  heading: string,
  targets: readonly MultiBoardUnitTarget[],
): MultiBoardUnitTarget | null {
  const rawLower = heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  const normHeading = normalizeMatchText(heading);
  if (rawLower === '' && normHeading === '') return null;

  let best: { target: MultiBoardUnitTarget; score: number } | null = null;
  for (const target of targets) {
    const candidates = [target.name, ...(target.aliases ?? [])];
    for (const candidate of candidates) {
      const candRaw = candidate
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, ' ')
        .trim();
      const candNorm = normalizeMatchText(candidate);
      if (candRaw !== '' && rawLower === candRaw) {
        return target;
      }
      if (candNorm !== '' && normHeading === candNorm) {
        const score = candNorm.length + 100;
        if (best === null || score > best.score) best = { target, score };
      } else if (
        candRaw.length >= 4 &&
        (rawLower.includes(candRaw) || candRaw.includes(rawLower)) &&
        rawLower.length >= 4
      ) {
        const score = Math.min(candRaw.length, rawLower.length) + 50;
        if (best === null || score > best.score) best = { target, score };
      } else if (
        candNorm.length >= 4 &&
        normHeading.length >= 4 &&
        (normHeading.includes(candNorm) || candNorm.includes(normHeading))
      ) {
        const score = Math.min(candNorm.length, normHeading.length);
        if (best === null || score > best.score) best = { target, score };
      }
    }
  }
  return best?.target ?? null;
}

/**
 * Parses a multi-board or multi-school HTML page block by block at headings that match target
 * units (e.g. association school-board listings, New Hampshire SAU multi-board pages, or Vermont
 * town fire-district listings). Excludes non-voter intermediary boards such as BOCES, isolates
 * each heading block so members never bleed into a neighbor, strips street addresses, and enforces
 * the March 2027 New England turnover guard when enabled.
 */
export function extractMultiBoardBlocks(
  html: string,
  targets: readonly MultiBoardUnitTarget[],
  opts: {
    readonly requireTermPastMarch2027?: boolean;
  } = {},
): MultiBoardBlockResult {
  const structured = stripAddressLines(extractStructuredLines(html));
  const members: MultiBoardBlockMember[] = [];
  const skippedBlocks: { heading: string; reason: string }[] = [];
  let heldForMarchTurnover = 0;

  type Block = {
    readonly heading: string;
    readonly target: MultiBoardUnitTarget | null;
    readonly excludedReason: string | null;
    readonly lines: string[];
  };
  const blocks: Block[] = [];
  let current: Block | null = null;

  for (const line of structured) {
    const isHeading = /^#{1,6}\s+/.test(line);
    const clean = line.replace(/^#+\s*/, '').trim();
    if (clean === '') continue;

    if (isHeading) {
      if (isExcludedIntermediaryBoardHeading(clean)) {
        current = {
          heading: clean,
          target: null,
          excludedReason: 'intermediary_or_unmodeled',
          lines: [],
        };
        blocks.push(current);
        continue;
      }
      const matched = matchMultiBoardTarget(clean, targets);
      if (matched !== null) {
        current = { heading: clean, target: matched, excludedReason: null, lines: [] };
        blocks.push(current);
        continue;
      }
      if (STAFF_HEADING.test(clean) || OTHER_BODY.test(clean)) {
        current = { heading: clean, target: null, excludedReason: 'non_board_heading', lines: [] };
        blocks.push(current);
        continue;
      }
      // Unmatched heading closes the active board block so names never bleed across units.
      if (current !== null && current.target !== null && !STRONG_HEADING.test(clean)) {
        current = { heading: clean, target: null, excludedReason: 'unmatched_heading', lines: [] };
        blocks.push(current);
        continue;
      }
    }
    if (current !== null) {
      current.lines.push(line);
    }
  }

  for (const block of blocks) {
    if (block.target === null) {
      if (block.excludedReason !== null) {
        skippedBlocks.push({ heading: block.heading, reason: block.excludedReason });
      }
      continue;
    }
    const target = block.target;
    const ownWords = ownWordsOf(`${target.name} ${target.county ?? ''}`);
    const enforceMarchGuard =
      opts.requireTermPastMarch2027 ??
      NEW_ENGLAND_MARCH_VOTE_STATES.has(target.state.toUpperCase());
    const seenInBlock = new Set<string>();

    for (let i = 0; i < block.lines.length; i += 1) {
      const line = block.lines[i] ?? '';
      if (line.length > 400) continue;
      if (FORMER_V2.test(line) || HARD_STAFF_ROLE.test(line)) continue;
      const people = extractPersons(line, ownWords);
      if (people.length === 0) continue;

      const { role, type } = roleNearLine(block.lines, i, ownWords);
      if (type === 'staff' || HARD_STAFF_ROLE.test(role)) continue;

      const nextLine =
        i + 1 < block.lines.length &&
        extractPersons(block.lines[i + 1] ?? '', ownWords).length === 0
          ? (block.lines[i + 1] ?? '')
          : '';
      const termText = `${line} ${role} ${nextLine}`;
      const termEnd = parsePrintedTermEndIso(termText);

      for (const person of people) {
        const personKey = `${person[0]}|${person[1]}`;
        if (seenInBlock.has(personKey)) continue;
        if (enforceMarchGuard && !isTermPastMarch2027(termEnd)) {
          heldForMarchTurnover += 1;
          continue;
        }
        seenInBlock.add(personKey);
        members.push({
          unitKey: target.unitKey,
          unitName: target.name,
          heading: block.heading,
          person,
          role: role || 'Member',
          termEnd,
        });
      }
    }
  }

  return { members, skippedBlocks, heldForMarchTurnover };
}

type TownOfficePattern = {
  readonly officeKey: string;
  readonly pattern: RegExp;
  readonly states?: ReadonlySet<string>;
};

/** Modeled elected town offices on New England all-elected-officials pages. */
const NEW_ENGLAND_ELECTED_OFFICE_PATTERNS: readonly TownOfficePattern[] = [
  {
    officeKey: 'selectboard',
    pattern: /\b(?:select ?board|board of select(?:men|persons)|select(?:man|men|person|woman))\b/i,
  },
  {
    officeKey: 'town-council',
    pattern: /\b(?:town|city|village) (?:council|trustees?|board)\b/i,
  },
  {
    officeKey: 'mayor',
    pattern: /\bmayor\b/i,
  },
  {
    officeKey: 'town-clerk',
    pattern: /\b(?:town|city|village) clerk\b|^clerk$/i,
  },
  {
    officeKey: 'town-treasurer',
    pattern: /\b(?:town|city|village) treasurer\b|^treasurer$/i,
  },
  {
    officeKey: 'moderator',
    pattern: /\b(?:town |district )?moderator\b/i,
  },
  {
    officeKey: 'supervisors-of-the-checklist',
    pattern: /\bsupervisors? of the checklist\b/i,
    states: new Set(['NH']),
  },
  {
    officeKey: 'trustees-of-trust-funds',
    pattern: /\btrustees? of (?:the )?trust funds?\b/i,
    states: new Set(['NH', 'VT']),
  },
  {
    officeKey: 'listers',
    pattern: /\b(?:board of )?listers?\b/i,
    states: new Set(['VT']),
  },
  {
    officeKey: 'town-auditors',
    pattern: /\b(?:town )?auditors?\b/i,
    states: new Set(['VT']),
  },
  {
    officeKey: 'first-constable',
    pattern: /\bfirst constable\b/i,
    states: new Set(['VT']),
  },
  {
    officeKey: 'tax-collector',
    pattern: /\b(?:tax collector|collector of taxes)\b/i,
  },
  {
    officeKey: 'prudential-committee',
    pattern: /\bprudential committee\b/i,
    states: new Set(['MA', 'VT']),
  },
  {
    officeKey: 'water-fire-board',
    pattern: /\b(?:board of wardens|fire commissioners?|water commissioners?)\b/i,
    states: new Set(['RI', 'MA', 'VT']),
  },
];

const UNMODELED_TOWN_OFFICE_HEADING =
  /\b(?:library|cemetery|budget committee|second constable|light board|electric light|planning|zoning|conservation|historic|recreation|parks?|appointed|advisory|fence viewer|weigher|tree warden|surveyor of wood|health officer|agent to prosecute|grand juror|delinquent tax)\b/i;

export type TownElectedOfficeRow = {
  readonly officeKey: string;
  readonly heading: string;
  readonly person: readonly [string, string];
  readonly role: string;
  readonly termEnd: string | null;
};

export type TownAllElectedOfficesResult = {
  readonly rows: readonly TownElectedOfficeRow[];
  readonly skippedDelegates: number;
  readonly skippedUnmodeled: number;
  readonly heldForMarchTurnover: number;
};

function matchNewEnglandTownOffice(heading: string, state: string): string | null {
  if (UNMODELED_TOWN_OFFICE_HEADING.test(heading)) return null;
  if (/\bappointed\b/i.test(heading) && !/\belected\b/i.test(heading)) return null;
  const st = state.toUpperCase();
  for (const entry of NEW_ENGLAND_ELECTED_OFFICE_PATTERNS) {
    if (entry.states !== undefined && !entry.states.has(st)) continue;
    if (entry.pattern.test(heading)) return entry.officeKey;
  }
  return null;
}

/**
 * Reads a New England town "Elected Officials" page block by block, keeping only statutory
 * modeled elected offices (excluding library, cemetery, budget, second constable, light, and
 * appointed boards), deduplicating selectmen or officers who appear again as delegates on other
 * boards (first heading wins), stripping addresses, and enforcing the March 2027 turnover guard.
 */
export function extractTownAllElectedOffices(
  html: string,
  unit: RouterUnit,
  opts: {
    readonly requireTermPastMarch2027?: boolean;
  } = {},
): TownAllElectedOfficesResult {
  const structured = stripAddressLines(extractStructuredLines(html));
  const ownWords = ownWordsOf(`${unit.name} ${unit.county ?? ''}`);
  const enforceMarchGuard =
    opts.requireTermPastMarch2027 ?? NEW_ENGLAND_MARCH_VOTE_STATES.has(unit.state.toUpperCase());

  const rows: TownElectedOfficeRow[] = [];
  const seenPeople = new Set<string>();
  let currentHeading = '';
  let currentOfficeKey: string | null = null;
  let skippedDelegates = 0;
  let skippedUnmodeled = 0;
  let heldForMarchTurnover = 0;

  for (let i = 0; i < structured.length; i += 1) {
    const line = structured[i] ?? '';
    const isHeading = /^#{1,6}\s+/.test(line);
    const clean = line.replace(/^#+\s*/, '').trim();
    if (clean === '') continue;

    if (isHeading) {
      currentHeading = clean;
      if (UNMODELED_TOWN_OFFICE_HEADING.test(clean) || STAFF_HEADING.test(clean)) {
        currentOfficeKey = null;
        skippedUnmodeled += 1;
        continue;
      }
      currentOfficeKey = matchNewEnglandTownOffice(clean, unit.state);
      continue;
    }

    if (currentOfficeKey === null) {
      // Allow inline office label lines such as "Moderator: Jane Sample (Term expires 2028)".
      const colonIdx = clean.indexOf(':');
      if (colonIdx > 2 && colonIdx <= 48) {
        const label = clean.slice(0, colonIdx).trim();
        const rest = clean.slice(colonIdx + 1).trim();
        if (UNMODELED_TOWN_OFFICE_HEADING.test(label) || /\bappointed\b/i.test(clean)) {
          skippedUnmodeled += 1;
          continue;
        }
        const inlineKey = matchNewEnglandTownOffice(label, unit.state);
        if (inlineKey !== null) {
          const inlinePeople = extractPersons(rest, ownWords);
          const termEnd = parsePrintedTermEndIso(rest);
          for (const person of inlinePeople) {
            const pKey = `${person[0]}|${person[1]}`;
            if (seenPeople.has(pKey)) {
              skippedDelegates += 1;
              continue;
            }
            if (enforceMarchGuard && !isTermPastMarch2027(termEnd)) {
              heldForMarchTurnover += 1;
              continue;
            }
            seenPeople.add(pKey);
            rows.push({
              officeKey: inlineKey,
              heading: label,
              person,
              role: label,
              termEnd,
            });
          }
          continue;
        }
      }
      continue;
    }

    if (
      line.length > 400 ||
      FORMER_V2.test(line) ||
      HARD_STAFF_ROLE.test(line) ||
      /\b(?:by appointment|appointed by|appointed)\b/i.test(line)
    ) {
      continue;
    }

    const people = extractPersons(line, ownWords);
    if (people.length === 0) continue;

    const nextLine =
      i + 1 < structured.length && extractPersons(structured[i + 1] ?? '', ownWords).length === 0
        ? (structured[i + 1] ?? '')
        : '';
    const termEnd = parsePrintedTermEndIso(`${line} ${nextLine}`);

    for (const person of people) {
      const pKey = `${person[0]}|${person[1]}`;
      if (seenPeople.has(pKey)) {
        // Delegate or repeat mention on a later board: count only under the first heading.
        skippedDelegates += 1;
        continue;
      }
      if (enforceMarchGuard && !isTermPastMarch2027(termEnd)) {
        heldForMarchTurnover += 1;
        continue;
      }
      seenPeople.add(pKey);
      rows.push({
        officeKey: currentOfficeKey,
        heading: currentHeading,
        person,
        role: currentHeading,
        termEnd,
      });
    }
  }

  return { rows, skippedDelegates, skippedUnmodeled, heldForMarchTurnover };
}

// --- Structured Board-Page Block Rules (Town Web, WordPress, CivicPlus, Catalis, Wix, Revize) ---

export type BoardPageBlockKind =
  'role_heading_card' | 'inline_role_pair' | 'table_directory' | 'generic_block';

export type BoardPageBlockMember = {
  readonly person: readonly [string, string];
  readonly fullName: string;
  readonly role: string;
  readonly heading: string;
  readonly blockKind: BoardPageBlockKind;
};

const INLINE_EMAIL_STRIP = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const INLINE_PHONE_STRIP =
  /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?:\s*(?:ext\.?|x)\s*\d{1,5})?/giu;

const BOARD_MEMBER_ROLE_BLOCK_RE =
  /\b(?:(?:village|town)\s+president|(?:vice|deputy)\s+president|mayor(?:\s+pro\s+tem(?:pore)?)?|(?:vice|deputy)\s+mayor|(?:town\s+)?(?:board\s+)?chair(?:man|woman|person)?|(?:\d+(?:st|nd|rd|th)\s+)?(?:town\s+)?(?:board\s+)?supervisor(?:\s+(?:i{1,3}|iv|v|[1-5]|#\d+))?|(?:village|town|township)?\s*trustee(?:\s+#?\d+)?|alder(?:man|woman|person)(?:\s+(?:district|ward)\s+\d+)?|council\s*(?:member|man|woman|person)|council(?:l)?or|select(?:man|woman|person))\b/iu;

const BLOCK_OTHER_BODY_SECTION_RE =
  /\b(?:plan(?:ning)?\s+(?:commission|board|&\s*zoning)|board\s+of\s+(?:appeals|review|adjustment)|zoning\s+board|library\s+board|park(?:s)?\s+(?:board|commission)|police\s+(?:commission|department)|fire\s+(?:commission|department)|housing\s+authority|utility\s+commission|cemetery\s+board|committee\s+members?)\b/iu;

const BLOCK_NON_BOARD_ROLE_RE =
  /\b(?:clerk(?:\s*[-/]\s*treasurer)?|treasurer|assessor|building\s+inspector|zoning\s+administrator|administrator|manager|attorney|solicitor|engineer|public\s+works|road\s+supervisor|highway|patrolman|police\s+chief|fire\s+chief|constable|municipal\s+judge|court\s+clerk|librarian|superintendent|secretary|foreman|operator|animal\s+control|inspector|staff)\b/iu;

function cleanBlockLine(raw: string): string {
  return raw
    .replace(INLINE_EMAIL_STRIP, ' ')
    .replace(INLINE_PHONE_STRIP, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function isGoverningRoleBlock(roleText: string): boolean {
  if (roleText === '' || roleText.length > 140) return false;
  if (HARD_STAFF_ROLE.test(roleText) || FORMER_V2.test(roleText)) return false;
  if (BLOCK_OTHER_BODY_SECTION_RE.test(roleText)) return false;
  if (
    BLOCK_NON_BOARD_ROLE_RE.test(roleText) &&
    !/\b(?:president|trustee|supervisor|chair(?:man|woman|person)?|mayor|alder|council)\b/iu.test(
      roleText,
    )
  ) {
    return false;
  }
  if (
    /\b(?:road|highway|water|sewer|streets?|parks?|maintenance)\s+supervisor\b/iu.test(roleText)
  ) {
    return false;
  }
  if (
    /\b(?:plan(?:ning)?|zoning|appeals|review|library|park|ethics|housing)\b/iu.test(roleText) &&
    /\bchair/iu.test(roleText)
  ) {
    return false;
  }
  return BOARD_MEMBER_ROLE_BLOCK_RE.test(roleText);
}

/**
 * Extracts governing-body members from official municipal board pages across common CMS block
 * layouts (Town Web role-heading cards, WordPress inline `Role – Name` / `Name, Role` blocks,
 * CivicPlus directory tables, Catalis/eGov, Wix, GoDaddy, and Revize pages). Strips street
 * addresses, emails, and phones in memory, skips secondary boards (Plan Commission, Board of
 * Appeals, Board of Review) and staff/clerk/treasurer rows, and deduplicates by person.
 */
export function extractBoardPageBlocks(
  html: string,
  unit: RouterUnit,
): readonly BoardPageBlockMember[] {
  const lines = stripAddressLines(extractStructuredLines(html));
  const ownWords = ownWordsOf(`${unit.name} ${unit.county ?? ''}`);
  const out = new Map<string, BoardPageBlockMember>();

  let sectionHeading = '';
  let inOtherBody = false;

  const recordMember = (
    pair: readonly [string, string],
    role: string,
    blockKind: BoardPageBlockKind,
  ): void => {
    const key = `${pair[0]}|${pair[1]}`;
    if (out.has(key)) return;
    const cap = (s: string) =>
      s
        .split(/([-'])/u)
        .map((part) =>
          part === '-' || part === "'" || part === ''
            ? part
            : (part[0]?.toUpperCase() ?? '') + part.slice(1),
        )
        .join('');
    out.set(key, {
      person: pair,
      fullName: `${cap(pair[0])} ${cap(pair[1])}`,
      role: role
        .replace(/^#+ ?/u, '')
        .replace(/[:|]+$/u, '')
        .trim()
        .slice(0, 120),
      heading: sectionHeading.slice(0, 80),
      blockKind,
    });
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? '';
    const isHeading = /^#{1,6} /u.test(rawLine);
    const clean = cleanBlockLine(rawLine.replace(/^#+ ?/u, ''));
    if (clean === '') continue;

    // Detect section switches into non-governing boards (Plan Commission, Board of Appeals, etc.).
    if (isHeading || clean.length <= 70) {
      if (BLOCK_OTHER_BODY_SECTION_RE.test(clean) && !STRONG_HEADING.test(clean)) {
        inOtherBody = true;
        sectionHeading = clean;
        continue;
      }
      if (
        STRONG_HEADING.test(clean) ||
        /^(?:village|town|city)\s+(?:officials|board|government|council)\b/iu.test(clean) ||
        /^common\s+council$/iu.test(clean) ||
        /^officials$/iu.test(clean)
      ) {
        inOtherBody = false;
        sectionHeading = clean;
        if (extractPersons(clean, ownWords).length === 0) continue;
      }
    }
    if (inOtherBody) continue;

    // 1. Role-heading / label card: current line holds a single governing-body role (with no person),
    //    and one of the next two lines holds the member's name.
    const linePeople = extractPersons(clean, ownWords);
    if (linePeople.length === 0 && isGoverningRoleBlock(clean) && clean.length <= 90) {
      for (let offset = 1; offset <= 2 && i + offset < lines.length; offset += 1) {
        const nextRaw = lines[i + offset] ?? '';
        if (
          /^#{1,6} /u.test(nextRaw) &&
          isGoverningRoleBlock(cleanBlockLine(nextRaw.replace(/^#+ ?/u, '')))
        ) {
          break;
        }
        const nextClean = cleanBlockLine(nextRaw.replace(/^#+ ?/u, ''));
        if (BLOCK_OTHER_BODY_SECTION_RE.test(nextClean)) break;
        const nextPeople = extractPersons(nextClean, ownWords);
        if (nextPeople.length === 1 && nextPeople[0] !== undefined) {
          recordMember(nextPeople[0], clean, isHeading ? 'role_heading_card' : 'generic_block');
          break;
        }
      }
      continue;
    }

    // 2. Table directory row (`Name | Role | ...` or `Role | Name | ...`).
    if (clean.includes('|') && linePeople.length > 0 && isGoverningRoleBlock(clean)) {
      const cells = clean
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean);
      const roleCell =
        cells.find((c) => isGoverningRoleBlock(c) && extractPersons(c, ownWords).length === 0) ??
        clean;
      for (const pair of linePeople) {
        recordMember(pair, roleCell, 'table_directory');
      }
      continue;
    }

    // 3. Inline `Role – Name` / `Name, Role` / `Name - Role` pair on one line.
    if (linePeople.length > 0 && isGoverningRoleBlock(clean)) {
      for (const pair of linePeople) {
        recordMember(pair, clean, 'inline_role_pair');
      }
      continue;
    }

    // 4. Name line followed immediately by a role line (`Name\nTrustee` or `Name\nAlderman District 1`).
    if (linePeople.length === 1 && linePeople[0] !== undefined && i + 1 < lines.length) {
      const nextRaw = lines[i + 1] ?? '';
      const nextClean = cleanBlockLine(nextRaw.replace(/^#+ ?/u, ''));
      if (extractPersons(nextClean, ownWords).length === 0 && isGoverningRoleBlock(nextClean)) {
        recordMember(linePeople[0], nextClean, 'generic_block');
      }
    }
  }

  return [...out.values()];
}
