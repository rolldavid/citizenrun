// Official-office contact point schema and validation helpers aligned with bundle schema
// revision 35. Every contact point carries a deterministic source_key, targets only a unit,
// body, or office (never a person), is confirmed or single_source (never held), and enforces
// all official-contact safety rules before publication.
import {
  BContactPointSchema,
  CONTACT_CONFIRMATIONS,
  CONTACT_KINDS,
  CONTACT_OWNER_KINDS,
  EMAIL,
  PO_BOX,
  STREET_ADDRESS,
  SafeUrlSchema,
  contactBodyKey,
  contactPlaceKeys,
  contactPointKey,
  contactPointSet,
  formatUsPhone as formatSharedUsPhone,
  mayLinkContact,
  normaliseUsPhone as normaliseSharedUsPhone,
} from '@citizenrun/shared';
import type {
  BContactPoint,
  ContactConfirmation,
  ContactKind,
  ContactOwnerKind,
  ContactPointProblem,
  ContactRules,
  ContactUnit,
} from '@citizenrun/shared';
import type { CheckResult } from '../bundle/checks.ts';

export {
  BContactPointSchema,
  CONTACT_CONFIRMATIONS,
  CONTACT_KINDS,
  CONTACT_OWNER_KINDS,
  contactBodyKey,
  contactPlaceKeys,
  contactPointKey,
  contactPointSet,
  mayLinkContact,
};
export type {
  BContactPoint,
  ContactConfirmation,
  ContactKind,
  ContactOwnerKind,
  ContactPointProblem,
  ContactRules,
  ContactUnit,
};

/** Schema for an official contact point written to a full bundle from schema revision 35. */
export const ContactPointSchema = BContactPointSchema;
export type ContactPoint = BContactPoint;

/** Personal free-mail and consumer ISP mail domains refused as official mailboxes. */
export const FREE_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  'aim.com',
  'ameritech.net',
  'aol.com',
  'arvig.net',
  'atlanticbb.net',
  'att.net',
  'bektel.com',
  'bellsouth.net',
  'bresnan.net',
  'cableone.net',
  'centurylink.net',
  'centurytel.net',
  'charter.net',
  'comcast.net',
  'consolidated.net',
  'cox.net',
  'duck.com',
  'earthlink.net',
  'email.com',
  'embarqmail.com',
  'epix.net',
  'excite.com',
  'fairpoint.net',
  'fastmail.com',
  'fastmail.fm',
  'frontier.com',
  'frontier.net',
  'frontiernet.net',
  'gci.net',
  'gmail.com',
  'gmx.com',
  'gmx.net',
  'gmx.us',
  'googlemail.com',
  'gwi.net',
  'hbci.com',
  'hey.com',
  'hotmail.co.uk',
  'hotmail.com',
  'hughes.net',
  'icloud.com',
  'inbox.com',
  'juno.com',
  'live.com',
  'localnet.com',
  'lycos.com',
  'mac.com',
  'mail.com',
  'mail.ru',
  'mchsi.com',
  'me.com',
  'mediacombb.net',
  'metrocast.net',
  'midco.net',
  'msn.com',
  'myfairpoint.net',
  'ncn.net',
  'nemont.net',
  'netscape.net',
  'netzero.com',
  'netzero.net',
  'optimum.net',
  'optonline.net',
  'outlook.com',
  'pacbell.net',
  'peoplepc.com',
  'pm.me',
  'prodigy.net',
  'proton.me',
  'protonmail.com',
  'ptd.net',
  'q.com',
  'qwest.net',
  'rcn.com',
  'roadrunner.com',
  'rocketmail.com',
  'rr.com',
  'rushmore.com',
  'sbcglobal.net',
  'snet.net',
  'sover.net',
  'sparklight.net',
  'spectrum.net',
  'srt.com',
  'starband.net',
  'suddenlink.net',
  'swbell.net',
  'tds.net',
  'tidewater.net',
  'together.net',
  'tuta.io',
  'tutanota.com',
  'twc.com',
  'usa.net',
  'verizon.net',
  'viasat.com',
  'wcta.net',
  'wildblue.net',
  'windstream.net',
  'xmission.com',
  'yahoo.co.uk',
  'yahoo.com',
  'ymail.com',
  'zoho.com',
  'zoominternet.net',
]);

/** Shared hosting and social domains that are never a government unit's own website host. */
export const SHARED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'angelfire.com',
  'blogspot.com',
  'business.site',
  'carrd.co',
  'duckdns.org',
  'facebook.com',
  'geocities.com',
  'github.io',
  'godaddysites.com',
  'google.com',
  'homestead.com',
  'instagram.com',
  'ionos.space',
  'jimdo.com',
  'jimdosite.com',
  'linkedin.com',
  'linktr.ee',
  'netlify.app',
  'nextdoor.com',
  'notion.site',
  'pages.dev',
  'square.site',
  'squarespace.com',
  'strikingly.com',
  'tripod.com',
  'tumblr.com',
  'twitter.com',
  'ucraft.net',
  'vercel.app',
  'web.app',
  'webflow.io',
  'webnode.page',
  'webs.com',
  'weebly.com',
  'wixsite.com',
  'wordpress.com',
  'x.com',
  'yolasite.com',
  'youtube.com',
]);

/** National government directory hosts accepted as official proof sources. */
export const NATIONAL_DIRECTORY_HOSTS: ReadonlySet<string> = new Set([
  'census.gov',
  'www2.census.gov',
  'fvap.gov',
  'fcc.gov',
  'opendata.fcc.gov',
  'nces.ed.gov',
  'imls.gov',
  'eac.gov',
  'usa.gov',
  'carto.nationalmap.gov',
]);

/** Exact HUD Public Housing Authorities ArcGIS FeatureServer path accepted on services.arcgis.com. */
export const HUD_PHA_ARCGIS_PATH_PREFIX =
  '/VTyQ9soqVukalItT/arcgis/rest/services/Public_Housing_Authorities/';

/** Closed set of role mailbox local parts accepted on a unit's own or government domain. */
export const OFFICIAL_ROLE_MAILBOX_LOCALS: ReadonlySet<string> = new Set(
  `info information contact contactus admin administration office mail email help
  support inquiries questions feedback general foia records jobs hr townhall cityhall villagehall
  boroughhall townoffice cityoffice villageoffice countyoffice boroughoffice townshipoffice clerk clerks
  clerksoffice deputyclerk townclerk cityclerk villageclerk countyclerk boroughclerk townshipclerk
  districtclerk municipalclerk clerktreasurer secretarytreasurer mayor council towncouncil citycouncil
  board commissioners supervisor manager citymanager townmanager countymanager villagemanager
  administrator cityadministrator townadministrator countyadministrator treasurer towntreasurer
  citytreasurer countytreasurer finance taxoffice taxcollector taxes assessor assessors assessing
  appraiser auditor recorder registrar elections voterregistration police policechief firechief
  firedept policedept fire dispatch sheriff ems publicworks dpw streets roads highway water sewer
  watersewer waterdept utilities utility utilitybilling billing payments ap ar accountspayable
  accountsreceivable purchasing procurement bids planning zoning planningandzoning permits building
  buildinginspector buildingdept inspections inspector codes codeenforcement library parks recreation
  parksandrec parksrec rec parksandrecreation animalcontrol courtclerk municipalcourt court treasury
  budget grants gis it helpdesk communications pio media press news tourism museum airport cemetery
  harbormaster housing health superintendent schoolboard boardclerk transportation enrollment
  registration attendance custodian foiaofficer recordsrequest publicrecords openrecords humanresources
  communitydevelopment economicdevelopment mainoffice main generalinfo`
    .trim()
    .split(/\s+/),
);

const STATE_NAMES: Readonly<Record<string, string>> = {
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

const OTHER_STATE_HOSTS: Readonly<Record<string, readonly string[]>> = {
  AL: ['alabamaag.gov'],
  CT: ['ctvotes.gov'],
  MA: ['mass.gov'],
  OH: ['ohiosos.gov', 'ohioattorneygeneral.gov'],
  AZ: ['azsos.gov', 'azag.gov'],
};

const EXACT_EMAIL = /^([a-z0-9]+(?:[._-][a-z0-9]+)*)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i;

/** Staff or institutional titles indicating an administrative office rather than a personal home. */
const STAFF_RECIPIENT_TITLE =
  /\b(?:administrator|city\s+manager|town\s+manager|county\s+manager|village\s+manager|township\s+manager|borough\s+manager|district\s+manager|general\s+manager|business\s+manager|office\s+manager|operations\s+manager|finance\s+director|director\s+of\s+\w+|executive\s+director|managing\s+director|superintendent|chief\s+financial|cfo|controller|comptroller|accountant|cpa|engineer|fire\s+chief|police\s+chief|administrative\s+assistant|bookkeeper|management\s+company|district\s+office|town\s+hall|city\s+hall|county\s+office|staff|coordinator|specialist|human\s+resources|payroll|accounts\s+payable)\b/i;

/** Elected or volunteer board titles whose mailing address on an unlisted unit may be a home. */
const ELECTED_RECIPIENT_TITLE =
  /\b(?:mayor|clerk|treasurer|supervisor|president|chair(?:man|woman|person)?|commissioner|trustee|select(?:man|woman|person)|alder(?:man|woman|person)|council\s*(?:member|man|woman|person)|director|secretary|assessor|collector|fiscal\s+officer|auditor|recorder|register|sheriff|coroner|constable|judge|justice|moderator|warden|burgess|reeve|board\s+member|member)\b/i;

/** Post office boxes, drawers, and rural-route boxes that are not residential street addresses. */
const POST_OFFICE_BOX =
  /\b(?:p\.?\s*o\.?\s*box|post\s+office\s+box|pob\s+\d+|box\s+#?\d+|drawer\s+[a-z0-9]+|rr\s+\d+\s+box)\b/i;

/**
 * Withheld judicial, prosecutorial, defense, chancellor, corporation counsel, and referee roles
 * (and their staff/chambers) for which zero contact points may be emitted, even on a unit owner.
 */
const WITHHELD_ROLE_PATTERN =
  /\b(?:(?:district|county|city|town|village|borough|township|municipal|circuit|state|states|commonwealth|prosecuting)\s+attorneys?|attorney\s+general|prosecut\w*|public\s+defenders?|defenders?|solicitors?|(?<!clerk\s+of\s+)(?<!clerk\s+of\s+the\s+)judges?|(?<!clerk\s+of\s+)(?<!clerk\s+of\s+the\s+)justices?(?:\s+of\s+the\s+peace)?|magistrates?|chancellors?(?!\s+district)|corporation\s+counsel|city\s+counsel|town\s+counsel|county\s+counsel|general\s+counsel|referees?|judicial\s+(?:chambers|assistant|staff)|judge['’]?s?\s+(?:chambers|staff|office|secretary)|prosecutor['’]?s?\s+(?:office|staff)|public\s+defender['’]?s?\s+(?:office|staff))\b/i;

const COURT_CLERK_ALLOW =
  /\b(?:clerk\s+of\s+(?:the\s+)?(?:circuit|superior|district|municipal|county|probate|orphans|surrogates?)?\s*courts?|court\s+clerk|court\s+administration|court\s+administrator|probate\s+office|register\s+of\s+wills|traffic\s+violations?)\b/i;

const PRIVATE_WORDS: ReadonlySet<string> = new Set(
  `home homes house household cell cells cellphone cellular cel mobile mobiles mob mbl moble
  residence residences residential res resid rsd personal personally private privately pager beeper
  whatsapp iphone smartphone spouse wife husband family apartment apt kitchen dwelling hm hme hmph
  pers unlisted afterhours`
    .trim()
    .split(/\s+/),
);

const JOINED_PRIVATE =
  /^(?:(?:home|cell|cellular|mobile|residence|personal|private)(?:phone|number|no|tel|telephone|address|office|line|fax|e?mail)|(?:clerk|mayor|treasurer|assessor|supervisor|collector|secretary|chief|office|work|phone|tel)(?:home|cell|mobile|residence|personal))$/;

const OWN_LIFE_WORDS: ReadonlySet<string> = new Set(
  'she he her hers his him lives farm farmhouse landline supper porch barn'.split(' '),
);

const OWN_LIFE_PHRASES =
  /\b(?:(?:of|at) the (?!(?:public|polling|voting|meeting|market|first|same) )[a-z]+ place|not (?:a )?public(?: (?:number|phone|line|address|information))?|(?:do not|dont|not to be|not for) (?:publish|publication|published|share|release)|my own|own (?:phone|telephone|line|number|place|house))\b/;

const PUBLIC_FARM =
  /\bfarm (?=(?:to market|market|rd|road|ln|lane|dr|drive|st|street|way|ct|court|bureau|service|hill|view|loan)\b)/g;

const CAMPAIGN_WORDS: ReadonlySet<string> = new Set(
  `candidate candidates candidacy candidacies campaign campaigns campaigning elect reelect vote
  votes nominee nominees nomination nominations petition filing filings filed donate donation
  donations donor donors contribution contributions actblue winred anedot declared slate slates
  challenger challengers incumbent incumbents sought seeking democrat democratic republican
  libertarian qualifying`
    .trim()
    .split(/\s+/),
);

const CAMPAIGN_PHRASES = [
  'committee to',
  'friends of',
  're elect',
  'paid for by',
  'statement of organization',
  'statement of candidacy',
  'write in',
  'running for',
  'qualified to run',
  'ballot order',
  'party rep',
  'party dem',
];

const CONTEST_PATH_SEGMENT =
  /candidat|declaration|voterguide|^(?:primar(?:y|ies)|contests?|races?|cands?|slates?|petitions?)$/;
const ELECTION_PATH_SEGMENT = /(?<!s)election|ballot/;
const PERSON_PATH_FOLDER =
  /^(?:staff|staffdirectory|directory|people|person|bio|bios|profile|profiles|officials|electedofficials|council|members|team|employees)$/;

const PUBLIC_BUILDING_LINE =
  /\b(?:(?:town|city|village|borough|township|county|municipal|civic|memorial)\s+hall|(?:town|city|village|borough|township|county|municipal|government|civic|administration|administrative|public\s+safety|public\s+works)\s+(?:center|building|bldg|complex|annex)|memorial\s+(?:building|bldg)|(?:county\s+)?courthouse(?:\s+annex)?|(?:county\s+)?court\s+house|statehouse|state\s+house|(?:state\s+)?capitol|police\s+(?:station|department)|fire\s+(?:station|hall|house|department)(?:\s+\d{1,2})?|firehouse|(?:public|town|city|county|village|branch)\s+library|(?:community|senior|recreation)\s+center)\s*(?:,|\n)\s*$/i;

const OFFICE_BUILDING_LINE =
  /\b(?:(?:town|city|village|borough|township|county|municipal|district|administrative|administration|school|school\s+district|water|utility|clerks?|main|business)\s+(?:offices?|office\s+(?:building|bldg))|(?:public\s+works|water|highway|road|street|parks|utility|utilities)\s+(?:department|dept|garage|shop)|public\s+works)\s*(?:,|\n)\s*$/i;

const PUBLIC_STREET_PATTERN =
  /^\s*\d+\s+(?:(?:city|town|village)\s+hall(?:\s+(?:plz|plaza|sq|square))?|government\s+center)\b/i;

const PLAIN_HOURS_DAY =
  '(?:mon(?:days?)?|tue(?:s(?:days?)?)?|wed(?:nesdays?)?|thu(?:r(?:s(?:days?)?)?)?|fri(?:days?)?|sat(?:urdays?)?|sun(?:days?)?|m|tu|t|w|th|r|f|sa|su|weekdays?|weekends?|daily|every\\s+day)';
const PLAIN_HOURS_TIME =
  '(?:(?:1[0-2]|0?[1-9]|1\\d|2[0-4])(?::[0-5]\\d)?\\s*(?:a\\.?\\s*m\\.?|p\\.?\\s*m\\.?)?|noon|midnight)';

const DIGIT_LETTERS: Readonly<Record<string, string>> = {
  0: 'o',
  1: 'l',
  3: 'e',
  4: 'a',
  5: 's',
};

const PLAIN_LATIN_CHARS =
  /^[\t\n\r\u0020-\u007e\u00a0\u2018\u2019\u201c\u201d\u2010-\u2014\u2022\u00b7\u2026\u00a7\u00a9\u00ae\u2122\u00b0]*$/;

const KIND_WORDS_PATTERN =
  /^(?:city|town|village|borough|township|twp|county|parish|municipality|plantation|charter|state|commonwealth|the|of)$/;

function normalisePlainText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'")
    .replace(/[\u2010-\u2014\u2212]/g, '-')
    .toLowerCase();
}

function wordsOfText(value: string): string[] {
  return normalisePlainText(value)
    .replace(/'s\b/g, '')
    .replace(/'/g, '')
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '');
}

function unglueText(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Za-z])/g, '$1 $2');
}

function spelledOutWords(words: readonly string[]): string[] {
  const joined = words
    .join(' ')
    .replace(/\b[a-z](?: [a-z]\b){2,}/g, (letters) => `${letters} ${letters.replaceAll(' ', '')}`)
    .split(' ')
    .filter((word) => word !== '');
  return joined.flatMap((word) =>
    /[a-z]/.test(word) && /\d/.test(word)
      ? [word, word.replace(/\d/g, (digit) => DIGIT_LETTERS[digit] ?? digit)]
      : [word],
  );
}

function unitCoreWords(unitName: string | undefined): string[] {
  if (unitName === undefined || unitName.trim() === '') return [];
  const words = wordsOfText(unitName);
  let from = 0;
  let to = words.length;
  while (from < to && KIND_WORDS_PATTERN.test(words[from] ?? '')) from += 1;
  while (to - from > 1 && KIND_WORDS_PATTERN.test(words[to - 1] ?? '')) to -= 1;
  return words.slice(from, to);
}

/** True for plain Latin characters and standard punctuation (no hidden scripts or invisible chars). */
export function isPlainLatinText(value: string): boolean {
  return PLAIN_LATIN_CHARS.test(value.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
}

/** Extracts the lower-case host portion of an email address or bare domain string. */
export function emailDomainOf(value: string): string | null {
  const trimmed = value.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at !== -1) {
    const match = EXACT_EMAIL.exec(trimmed);
    return match?.[2]?.toLowerCase() ?? null;
  }
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(trimmed) ? trimmed : null;
}

/** True when the domain (or email address) belongs to a consumer free-mail or ISP provider. */
export function isFreeMailDomain(domainOrEmail: string): boolean {
  const domain = emailDomainOf(domainOrEmail);
  if (domain === null) return false;
  if (FREE_MAIL_DOMAINS.has(domain)) return true;
  for (const blocked of FREE_MAIL_DOMAINS) {
    if (domain.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/** True when a host belongs to a shared hosting/social/free-mail provider. */
export function isSharedSiteHost(host: string): boolean {
  const clean = host
    .trim()
    .toLowerCase()
    .replace(/^www\d?\./, '');
  if (clean === '') return false;
  const labels = clean.split('.');
  return labels.some((_, idx) => {
    const suffix = labels.slice(idx).join('.');
    return SHARED_SITE_HOSTS.has(suffix) || FREE_MAIL_DOMAINS.has(suffix);
  });
}

/**
 * Normalises a U.S. telephone string to 10 NANP digits, or returns null when invalid, an
 * emergency/N11 service code (such as 911), a 900/976 pay line, or fictional 555-01xx.
 */
export function normaliseUsPhone(raw: string): string | null {
  return normaliseSharedUsPhone(raw);
}

/** Formats a validated 10-digit U.S. phone string as `(NPA) NXX-XXXX`. */
export function formatUsPhone(digits10: string): string {
  const formatted = formatSharedUsPhone(digits10);
  if (formatted === null) {
    throw new RangeError('formatUsPhone requires a valid 10-digit U.S. phone number');
  }
  return formatted;
}

/** Extracts a 7-digit local NANP telephone number (`NXX-XXXX`) when no 10-digit number is given. */
export function extractSevenDigitPhone(raw: string): string | null {
  const trimmed = raw.trim().replace(/\s*(?:ext\.?|extension|x)\s*\d+$/i, '');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length !== 7) return null;
  const nxx = digits.slice(0, 3);
  const line = Number(digits.slice(3));
  if (!/^[2-9]\d{2}$/.test(nxx) || nxx.endsWith('11') || nxx === '976') return null;
  if (nxx === '555' && line >= 100 && line <= 199) return null;
  if (/^(\d)\1{6}$/.test(digits)) return null;
  return digits;
}

/** True when a postal address string represents a P.O. Box rather than a physical street. */
export function isPoBoxAddress(address: string): boolean {
  return PO_BOX.test(address) || POST_OFFICE_BOX.test(address);
}

/** True when a postal address string contains a street address rather than a P.O. Box. */
export function isStreetAddress(address: string): boolean {
  if (isPoBoxAddress(address)) return false;
  return STREET_ADDRESS.test(address) || /^\s*\d{1,6}\s+[a-z0-9]/i.test(address);
}

/**
 * True when a mailing recipient title names an elected or volunteer board role rather than an
 * administrative staff office (used to refuse potential residential addresses on unlisted units).
 */
export function isElectedRecipientTitle(title: string | null | undefined): boolean {
  if (title === null || title === undefined) return false;
  const clean = title.trim();
  if (clean === '') return false;
  if (STAFF_RECIPIENT_TITLE.test(clean)) return false;
  return ELECTED_RECIPIENT_TITLE.test(clean);
}

/**
 * True when a label, title, role, or quote names a withheld judicial, prosecutorial, public
 * defender, chancellor, corporation counsel, or referee office (or their staff).
 */
export function isWithheldContactRole(text: string | null | undefined, unitName?: string): boolean {
  if (text === null || text === undefined) return false;
  const stripped =
    unitName !== undefined && unitName.trim() !== ''
      ? text.replaceAll(new RegExp(unitName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' ')
      : text;
  if (
    COURT_CLERK_ALLOW.test(stripped) &&
    !/\b(?:judge|justice|magistrate|prosecut|defender|attorney|solicitor|chancellor|counsel|referee)\b/i.test(
      stripped.replace(COURT_CLERK_ALLOW, ' '),
    )
  ) {
    return false;
  }
  return WITHHELD_ROLE_PATTERN.test(stripped);
}

/**
 * Detects private/residential/navigation words (`home_line`) or campaign/candidate/filing words
 * (`campaign`), including joined forms like `"Home336-555-2368"` and `"555-2368Cell"`.
 */
export function privateOrCampaignProblem(
  text: string,
  unitName?: string,
): 'home_line' | 'campaign' | null {
  const core = unitCoreWords(unitName);
  const fullUnit = unitName === undefined ? [] : wordsOfText(unitName);
  const checkOne = (candidate: string): 'home_line' | 'campaign' | null => {
    let plain = ` ${wordsOfText(candidate).join(' ')} `;
    if (fullUnit.length > core.length && fullUnit.length > 0) {
      plain = plain.replaceAll(` ${fullUnit.join(' ')} `, ' ');
    }
    plain = plain.trim().replace(/\b(court|fire|state) house\b/g, '$1');
    const words = spelledOutWords(plain === '' ? [] : plain.split(' '));
    if (
      words.some((word) => PRIVATE_WORDS.has(word) || JOINED_PRIVATE.test(word)) ||
      plain
        .replace(PUBLIC_FARM, '')
        .split(' ')
        .some((word) => OWN_LIFE_WORDS.has(word)) ||
      OWN_LIFE_PHRASES.test(plain) ||
      /\bafter (?:hours|work|\d)|\bemergency contact\b/.test(plain)
    ) {
      return 'home_line';
    }
    if (
      words.some((word) => CAMPAIGN_WORDS.has(word)) ||
      CAMPAIGN_PHRASES.some((phrase) => ` ${plain} `.includes(` ${phrase} `)) ||
      /\b(?:for|4) (?:mayor|council|sheriff|congress|senate|judge|clerk|commissioner|trustee|supervisor|assembly|governor|treasurer|assessor|president|reeve) (?:20\d\d|\d{3})/.test(
        plain,
      )
    ) {
      return 'campaign';
    }
    return null;
  };
  const results = [checkOne(text), checkOne(unglueText(text))];
  return results.find((r) => r === 'home_line') ?? results.find((r) => r !== null) ?? null;
}

/** True when a URL path or query names elections, ballots, candidates, filings, or a person bio. */
export function isPrivateOrCampaignPath(urlString: string, isElectionsDesk = false): boolean {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return true;
  }
  const raw = `${url.pathname} ${url.search} ${url.hash}`;
  let decodedPath = raw;
  try {
    decodedPath = decodeURIComponent(raw);
  } catch {
    decodedPath = raw;
  }
  const words = spelledOutWords(
    wordsOfText(
      unglueText(decodedPath).replace(/primary(?=[-_ ]?(?:schools?|care)(?![a-z]))/gi, ''),
    ),
  );
  const joined = ` ${words.join(' ')} `;
  if (
    words.some(
      (word) =>
        CAMPAIGN_WORDS.has(word) ||
        CONTEST_PATH_SEGMENT.test(word) ||
        (!isElectionsDesk && ELECTION_PATH_SEGMENT.test(word)) ||
        (PRIVATE_WORDS.has(word) && !/^(?:homes?|house|mobiles?|family|res)$/.test(word)),
    ) ||
    CAMPAIGN_PHRASES.some((phrase) => joined.includes(` ${phrase} `))
  ) {
    return true;
  }
  const segments = url.pathname
    .split('/')
    .map((segment) => segment.trim().toLowerCase())
    .filter((segment) => segment !== '');
  for (let i = 1; i < segments.length; i += 1) {
    const parent = (segments[i - 1] ?? '').replace(/[^a-z0-9]/g, '');
    const segment = (segments[i] ?? '').replace(/\.(?:html?|php|aspx?|cfm|jsp)$/i, '');
    if (
      PERSON_PATH_FOLDER.test(parent) &&
      !/^\d+$/.test(segment) &&
      !/^(?:index|default|home|contact|clerk|mayor|treasurer|council|board|agendas?|minutes|meetings?|directory|departments?|offices?|services?)$/i.test(
        segment.replace(/[^a-z0-9]/g, ''),
      )
    ) {
      return true;
    }
  }
  return false;
}

/** True when `text` names any listed holder or candidate (full name, reversed, title+last, or non-unit surname). */
export function namesListedPerson(
  text: string,
  people: readonly string[],
  unitName?: string,
): boolean {
  if (people.length === 0) return false;
  const words = wordsOfText(text);
  const joined = ` ${words.join(' ')} `;
  const unitOwn = new Set(unitCoreWords(unitName));
  return people.some((person) => {
    const parts = wordsOfText(person).filter(
      (word) => !/^(?:jr|sr|ii|iii|iv|dr|mr|mrs|ms|hon)$/.test(word),
    );
    const first = parts[0] ?? '';
    const last = parts.at(-1) ?? '';
    if (parts.length < 2 || last.length < 2) return false;
    return (
      joined.includes(` ${first} ${last} `) ||
      joined.includes(` ${last} ${first} `) ||
      (words.includes(first) && words.includes(last)) ||
      new RegExp(
        ` (?:${first.charAt(0)}|mr|mrs|ms|mayor|clerk|treasurer|sheriff|chief|judge|supervisor|assessor|trustee|commissioner) ${last} `,
      ).test(joined) ||
      (words.includes(last) && !unitOwn.has(last) && !OFFICIAL_ROLE_MAILBOX_LOCALS.has(last))
    );
  });
}

/**
 * Extracts the whole line (never slicing mid-word) containing `[matchStart, matchEnd]` from
 * newline-separated text. Trims strictly at whole-word boundaries if the line exceeds `maxLen`.
 */
export function extractWholeWordLine(
  text: string,
  matchStart: number,
  matchEnd: number,
  maxLen = 2000,
): string {
  const lineStart = text.lastIndexOf('\n', matchStart) + 1;
  const lineEndRaw = text.indexOf('\n', matchEnd);
  const lineEnd = lineEndRaw === -1 ? text.length : lineEndRaw;
  const fullLine = text
    .slice(lineStart, lineEnd)
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (fullLine.length <= maxLen) return fullLine;

  const relStart = Math.max(0, matchStart - lineStart);
  const relEnd = Math.min(fullLine.length, Math.max(relStart, matchEnd - lineStart));
  const halfBudget = Math.floor((maxLen - (relEnd - relStart)) / 2);
  let start = Math.max(0, relStart - halfBudget);
  if (start > 0) {
    const nextSpace = fullLine.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace <= relStart) start = nextSpace + 1;
  }
  let end = Math.min(fullLine.length, start + maxLen);
  if (end < fullLine.length) {
    const prevSpace = fullLine.lastIndexOf(' ', end);
    if (prevSpace >= relEnd) end = prevSpace;
  }
  return fullLine.slice(start, end).trim();
}

/** Canonicalises a URL to lower-case `https://` scheme and host; returns null if unsafe or invalid. */
export function canonicalHttpsUrl(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username !== '' || url.password !== '' || url.port !== '') return null;
  const host = url.hostname.toLowerCase();
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(host) || /(?:^|\.)xn--/.test(host)) {
    return null;
  }
  const href = `https://${host}${url.pathname}${url.search}${url.hash}`;
  if (!SafeUrlSchema.safeParse(href).success || EMAIL.test(href)) return null;
  return href;
}

/**
 * Checks whether an email address is an official role mailbox (`clerk@`, `info@`, `foia@`,
 * `townclerk@`, etc.) on the unit's own domain or a government domain matching the unit.
 * Rejects consumer free-mail, numbered personal/role variants (`clerk2@`), and person names.
 */
export function isOfficialRoleMailbox(
  email: string,
  unitOfficialHost: string | null,
  unitName?: string,
  unitState?: string | null,
  people: readonly string[] = [],
): boolean {
  const clean = email.trim().toLowerCase();
  const match = EXACT_EMAIL.exec(clean);
  if (match === null) return false;
  const localRaw = match[1] ?? '';
  const domain = match[2] ?? '';
  if (isFreeMailDomain(domain) || isSharedSiteHost(domain)) return false;

  // Official DC Advisory Neighborhood Commission single-member district seat mailboxes
  // (`1a01@anc.dc.gov`, `8f01@anc.dc.gov`) belong permanently to the seat, never to a person.
  if (
    unitState?.toUpperCase() === 'DC' &&
    domain === 'anc.dc.gov' &&
    /^[1-8][a-g](?:0[1-9]|10)$/.test(localRaw)
  ) {
    return true;
  }

  if (unitOfficialHost !== null && unitOfficialHost.trim() !== '') {
    const expected = unitOfficialHost
      .trim()
      .toLowerCase()
      .replace(/^www\d?\./, '');
    const domainPlain = domain.replace(/^www\d?\./, '');
    const onOwnHost = domainPlain === expected || domainPlain.endsWith(`.${expected}`);
    const onGovDomain = isGovernmentDomainForUnit(domainPlain, unitName, unitState);
    if (!onOwnHost && !onGovDomain) return false;
  }

  // Reject trailing digits such as clerk2@ or info1@.
  if (/\d/.test(localRaw)) return false;

  const squeezed = localRaw.replace(/[._-]+/g, '');
  if (squeezed === '') return false;

  // Reject any local part matching a listed holder/candidate name.
  if (
    people.some((person) =>
      wordsOfText(person).some((part) => part.length >= 2 && part === squeezed),
    )
  ) {
    return false;
  }

  const core = unitCoreWords(unitName).join('');
  const stateLower = (unitState ?? '').toLowerCase();
  const candidateForms = new Set<string>([squeezed]);
  if (core !== '') {
    const prefixes = [
      core,
      `cityof${core}`,
      `townof${core}`,
      `villageof${core}`,
      `countyof${core}`,
      `${core}city`,
      `${core}town`,
      `${core}village`,
      `${core}county`,
      ...(stateLower === '' ? [] : [`${core}${stateLower}`]),
    ];
    for (const prefix of prefixes) {
      if (squeezed === prefix) return true;
      if (squeezed.startsWith(prefix)) candidateForms.add(squeezed.slice(prefix.length));
      if (squeezed.endsWith(prefix)) candidateForms.add(squeezed.slice(0, -prefix.length));
    }
  }

  for (const form of candidateForms) {
    if (
      OFFICIAL_ROLE_MAILBOX_LOCALS.has(form) ||
      OFFICIAL_ROLE_MAILBOX_LOCALS.has(form.replace(/(?:dept|department|office)$/, ''))
    ) {
      return true;
    }
  }
  return false;
}

function isGovernmentDomainForUnit(
  host: string,
  unitName?: string,
  unitState?: string | null,
): boolean {
  const core = unitCoreWords(unitName).join('');
  if (core === '' || unitState === null || unitState === undefined) return false;
  const state = unitState.toLowerCase();
  const labels = host.split('.');
  const plain = (label: string | undefined): string => (label ?? '').replaceAll('-', '');
  if (host.endsWith(`.${state}.us`) && labels.length >= 4) {
    if (labels.at(-3) === 'k12') return plain(labels.at(-4)) === core;
    return plain(labels.at(-3)) === core;
  }
  if (labels.at(-1) === 'gov' && labels.length >= 2) {
    const own = plain(labels.at(-2));
    const longState = (STATE_NAMES[unitState.toUpperCase()] ?? '').replaceAll(' ', '');
    return [state, longState]
      .filter((end) => end !== '')
      .some((end) =>
        ['', 'city', 'town', 'village', 'borough', 'township', 'county'].some(
          (kind) =>
            `${kind === '' ? core : `${kind}of${core}`}${end}` === own ||
            `${kind === '' ? core : `${core}${kind}`}${end}` === own,
        ),
      );
  }
  return false;
}

/**
 * Classifies a source URL as `'own'` (unit's site or government host), `'government'` (state,
 * county, or national directory), or `null` (unofficial / another town's site).
 */
export function isOfficialSourceUrl(
  sourceUrl: string,
  unit: {
    readonly name: string;
    readonly kind: string;
    readonly state: string | null;
    readonly website: string | null;
    readonly countyWebsite?: string | null;
  },
): 'own' | 'government' | null {
  const canonical = canonicalHttpsUrl(sourceUrl);
  if (canonical === null) return null;
  const url = new URL(canonical);
  const host = url.hostname.replace(/^www\d?\./, '');
  if (isSharedSiteHost(host)) return null;

  if (unit.website !== null) {
    const siteCanonical = canonicalHttpsUrl(unit.website);
    if (siteCanonical !== null) {
      const siteUrl = new URL(siteCanonical);
      const siteHost = siteUrl.hostname.replace(/^www\d?\./, '');
      if (!isSharedSiteHost(siteHost) && (host === siteHost || host.endsWith(`.${siteHost}`))) {
        return 'own';
      }
    }
  }
  if (isGovernmentDomainForUnit(host, unit.name, unit.state)) {
    return 'own';
  }
  if (
    NATIONAL_DIRECTORY_HOSTS.has(host) ||
    (host === 'services.arcgis.com' && url.pathname.startsWith(HUD_PHA_ARCGIS_PATH_PREFIX))
  ) {
    return 'government';
  }
  if (unit.countyWebsite !== null && unit.countyWebsite !== undefined) {
    const countyCanonical = canonicalHttpsUrl(unit.countyWebsite);
    if (countyCanonical !== null) {
      const countyHost = new URL(countyCanonical).hostname.replace(/^www\d?\./, '');
      if (
        !isSharedSiteHost(countyHost) &&
        (host === countyHost || host.endsWith(`.${countyHost}`))
      ) {
        return 'government';
      }
    }
  }
  if (unit.state !== null) {
    const code = unit.state.toLowerCase();
    const stateName = (STATE_NAMES[unit.state.toUpperCase()] ?? '').replaceAll(' ', '');
    const stateDomains = [
      `${code}.gov`,
      ...(stateName === '' ? [] : [`${stateName}.gov`]),
      `state.${code}.us`,
      ...(OTHER_STATE_HOSTS[unit.state.toUpperCase()] ?? []),
    ];
    if (stateDomains.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
      return 'government';
    }
  }
  return null;
}

/**
 * True when a street address is either on a public street (`1 City Hall Plaza`) or directly
 * preceded in `quote` by a public building separated ONLY by a comma or newline (never `:`).
 */
export function hasPublicBuildingBeforeStreet(
  quote: string,
  streetAddress: string,
  source: 'own' | 'government' = 'own',
): boolean {
  if (isPoBoxAddress(streetAddress)) return true;
  if (PUBLIC_STREET_PATTERN.test(streetAddress)) return true;
  const streetHead = streetAddress.split(',')[0]?.trim() ?? '';
  if (streetHead === '') return false;
  const normQuote = quote.replace(/\r\n?/g, '\n');
  const idx = normQuote.toLowerCase().indexOf(streetHead.toLowerCase());
  if (idx <= 0) return false;
  const before = normQuote.slice(0, idx);
  // Refuse colon or period directly before the street (e.g., "Town Hall: 14 Elm St").
  if (/[:.;!?]\s*$/.test(before)) return false;
  if (PUBLIC_BUILDING_LINE.test(before)) return true;
  if (source === 'own' && OFFICE_BUILDING_LINE.test(before)) return true;
  return false;
}

/** True when `value` contains only plain opening hours (days, times, closed on holidays, by appointment). */
export function isPlainOfficeHours(value: string): boolean {
  const clean = normalisePlainText(value).replace(/\s+/g, ' ').trim();
  if (clean === '' || EMAIL.test(clean) || normaliseUsPhone(clean) !== null) return false;
  if (/\b(?:by\s+appointment(?:\s+only)?|appointments?\s+only|24\s*\/\s*7)\b/.test(clean)) {
    const rest = clean
      .replace(
        /\b(?:by\s+appointment(?:\s+only)?|appointments?\s+only|24\s*\/\s*7|closed\s+(?:on\s+)?(?:all\s+)?(?:(?:legal|federal|state|county|city|town|observed|major)\s+)?holidays|except\s+(?:on\s+)?(?:(?:legal|federal|state|county|city|town|observed|major)\s+)?holidays|closed(?:\s+for)?\s+(?:at\s+)?lunch|closed|open|and|or|,|;|\.)\b/g,
        ' ',
      )
      .replace(new RegExp(`\\b${PLAIN_HOURS_DAY}\\b`, 'g'), ' ')
      .replace(new RegExp(`\\b${PLAIN_HOURS_TIME}\\b`, 'g'), ' ')
      .replace(/\b(?:to|through|thru|until|from|on|the|&)\b/g, ' ')
      .replace(/[-,:;.&/\s]+/g, '');
    return rest === '';
  }
  const hasTime = new RegExp(
    `\\b${PLAIN_HOURS_TIME}\\s*(?:-|to|through|thru|until)\\s*${PLAIN_HOURS_TIME}\\b`,
  ).test(clean);
  if (!hasTime) return false;
  const stripped = clean
    .replace(
      /\b(?:closed\s+(?:on\s+)?(?:all\s+)?(?:(?:legal|federal|state|county|city|town|observed|major)\s+)?holidays|except\s+(?:on\s+)?(?:(?:legal|federal|state|county|city|town|observed|major)\s+)?holidays|by\s+appointment(?:\s+only)?|closed(?:\s+for)?\s+(?:at\s+)?lunch|for\s+lunch|closed|open|office\s+hours|business\s+hours|hours|weekdays|weekends|daily|every\s+day)\b/g,
      ' ',
    )
    .replace(new RegExp(`\\b${PLAIN_HOURS_DAY}\\b`, 'g'), ' ')
    .replace(new RegExp(`\\b${PLAIN_HOURS_TIME}\\b`, 'g'), ' ')
    .replace(
      /\b(?:1st|2nd|3rd|4th|first|second|third|fourth|last|and|or|to|through|thru|until|from|on|the|of|each|every|month)\b/g,
      ' ',
    )
    .replace(/[-,:;.&()/|\s]+/g, '');
  return stripped === '';
}

export type ContactPointInput = {
  readonly owner_kind: ContactOwnerKind;
  readonly owner_key: string;
  readonly official_role?: string | null;
  readonly kind: ContactKind;
  readonly value: string;
  readonly label: string;
  readonly source_id: string;
  readonly source_url: string;
  readonly quote: string;
  readonly checked_at: string;
  readonly confirmation: ContactConfirmation;
  readonly agreeing_sources: readonly string[];
  readonly recipient_title?: string | null;
};

/**
 * Builds a schema-rev-35 `BContactPoint`, computing `source_key = contactPointKey(row)`,
 * normalising `source_url` to lower-case `https://`, and validating with `BContactPointSchema`.
 */
export function buildContactPoint(input: ContactPointInput): ContactPoint {
  const sourceUrl = canonicalHttpsUrl(input.source_url) ?? input.source_url;
  const base = {
    owner_kind: input.owner_kind,
    owner_key: input.owner_key,
    official_role: input.official_role ?? null,
    kind: input.kind,
    value: input.value,
    label: input.label,
    source_id: input.source_id,
    source_url: sourceUrl,
    quote: input.quote,
    checked_at: input.checked_at,
    confirmation: input.confirmation,
    agreeing_sources: [...input.agreeing_sources],
    recipient_title: input.recipient_title ?? null,
  };
  return BContactPointSchema.parse({
    source_key: contactPointKey(base),
    ...base,
  });
}

/** Safe variant of `buildContactPoint` that returns null instead of throwing on invalid input. */
export function tryBuildContactPoint(input: ContactPointInput): ContactPoint | null {
  try {
    return buildContactPoint(input);
  } catch {
    return null;
  }
}

export type ContactValidationContext = {
  readonly unitHasOfficialSite?: boolean;
  readonly recipientTitle?: string | null;
  readonly isElectedTitle?: boolean;
  readonly unitOfficialHost?: string | null;
  readonly unitName?: string;
  readonly unitState?: string | null;
  readonly people?: readonly string[];
  readonly officeTypeId?: string | null;
  readonly officeTitle?: string | null;
  readonly unit?: ContactUnit;
  readonly rules?: ContactRules;
};

export type ContactValidationResult =
  | { readonly status: 'accept'; readonly point: ContactPoint }
  | { readonly status: 'reject'; readonly reason: string };

/**
 * Dedicated collector safety guard aligned with schema revision 35.
 *
 * - Strictly refuses `person` owners and `held` rows (never emits them).
 * - Validates against `BContactPointSchema` (including `source_key = contactPointKey(row)`).
 * - Enforces all withheld-office rules (judges, prosecutors, public defenders, chancellors,
 *   corporation counsel, referees, and their staff), even when `owner_kind === 'unit'`.
 * - Enforces private/campaign/joined-word quote checks, person-name checks, role-only mailboxes,
 *   public-building street requirements, clean own-site links without `?`, and plain hours.
 * - When `context.unit` and `context.rules` are supplied, also runs `@citizenrun/shared`'s
 *   `contactPointSet` directly for full loader parity.
 */
export function validateContactPoint(
  candidate: unknown,
  context: ContactValidationContext = {},
): ContactValidationResult {
  if (candidate !== null && typeof candidate === 'object') {
    const raw = candidate as Record<string, unknown>;
    if (raw['owner_kind'] === 'person') {
      return { status: 'reject', reason: 'person_owner_forbidden' };
    }
    if (raw['confirmation'] === 'held') {
      return { status: 'reject', reason: 'held_contact_forbidden' };
    }
  }

  const parsed = ContactPointSchema.safeParse(candidate);
  if (!parsed.success) {
    return { status: 'reject', reason: 'schema_invalid' };
  }
  const point = parsed.data;

  // Rule 13: Zero contacts for judges, prosecutors, public defenders, chancellors, corporation
  // counsel, referees, and their staff — across unit, body, and office owners.
  if (
    context.officeTypeId !== undefined &&
    context.officeTypeId !== null &&
    !mayLinkContact({
      officeTypeId: context.officeTypeId,
      title: context.officeTitle ?? '',
      jurisdictionName: context.unitName ?? context.unit?.name ?? '',
    })
  ) {
    return { status: 'reject', reason: 'office_withheld' };
  }
  const unitName = context.unitName ?? context.unit?.name;
  for (const field of [
    point.label,
    point.official_role,
    point.recipient_title,
    context.recipientTitle,
  ]) {
    if (isWithheldContactRole(field, unitName)) {
      return { status: 'reject', reason: 'office_withheld' };
    }
  }

  // Rule 2 & 4: Private/campaign words and listed holder/candidate names.
  for (const text of [point.quote, point.label, point.official_role, point.recipient_title]) {
    if (text === null) continue;
    if (!isPlainLatinText(text)) {
      return { status: 'reject', reason: 'quote_not_plain' };
    }
    const privacyProblem = privateOrCampaignProblem(text, unitName);
    if (privacyProblem !== null) {
      return { status: 'reject', reason: privacyProblem };
    }
    const people = context.people ?? context.unit?.people ?? [];
    if (namesListedPerson(text, people, unitName)) {
      return { status: 'reject', reason: 'person_named' };
    }
  }

  // Rule 7: Source URL path hygiene.
  const isElections = /\belections?|voter\s+reg/i.test(
    `${point.label} ${point.official_role ?? ''}`,
  );
  if (isPrivateOrCampaignPath(point.source_url, isElections)) {
    return { status: 'reject', reason: 'campaign' };
  }

  switch (point.kind) {
    case 'phone': {
      const normalised = normaliseUsPhone(point.value);
      if (normalised === null) {
        return { status: 'reject', reason: 'invalid_us_phone' };
      }
      if (isWithheldContactRole(point.quote, unitName)) {
        return { status: 'reject', reason: 'office_withheld' };
      }
      break;
    }
    case 'office_mailbox': {
      const domain = emailDomainOf(point.value);
      if (domain === null || !EXACT_EMAIL.test(point.value.trim())) {
        return { status: 'reject', reason: 'invalid_email' };
      }
      if (isFreeMailDomain(domain)) {
        return { status: 'reject', reason: 'personal_freemail' };
      }
      if (
        !isOfficialRoleMailbox(
          point.value,
          context.unitOfficialHost ?? null,
          unitName,
          context.unitState ?? context.unit?.state,
          context.people ?? context.unit?.people ?? [],
        )
      ) {
        if (context.unitOfficialHost !== undefined && context.unitOfficialHost !== null) {
          const expectedHost = context.unitOfficialHost
            .trim()
            .toLowerCase()
            .replace(/^www\d?\./, '');
          if (
            expectedHost !== '' &&
            domain !== expectedHost &&
            !domain.endsWith(`.${expectedHost}`)
          ) {
            return { status: 'reject', reason: 'foreign_email_domain' };
          }
        }
        return { status: 'reject', reason: 'mailbox_not_official' };
      }
      break;
    }
    case 'postal_address': {
      const elected =
        context.isElectedTitle === true ||
        isElectedRecipientTitle(context.recipientTitle ?? point.recipient_title);
      if (context.unitHasOfficialSite === false && elected && isStreetAddress(point.value)) {
        return { status: 'reject', reason: 'possible_home_address' };
      }
      if (isStreetAddress(point.value)) {
        const sourceKind = context.unitHasOfficialSite === false ? 'government' : 'own';
        if (!hasPublicBuildingBeforeStreet(point.quote, point.value, sourceKind)) {
          return { status: 'reject', reason: 'no_public_building' };
        }
      }
      break;
    }
    case 'contact_page':
    case 'meeting_link': {
      const canonical = canonicalHttpsUrl(point.value);
      if (canonical === null) {
        return { status: 'reject', reason: 'invalid_contact_url' };
      }
      const parsedUrl = new URL(canonical);
      if (parsedUrl.search !== '') {
        return { status: 'reject', reason: 'link_not_official' };
      }
      if (context.unitOfficialHost !== undefined && context.unitOfficialHost !== null) {
        const expected = context.unitOfficialHost
          .trim()
          .toLowerCase()
          .replace(/^www\d?\./, '');
        const host = parsedUrl.hostname.replace(/^www\d?\./, '');
        if (expected !== '' && host !== expected && !host.endsWith(`.${expected}`)) {
          return { status: 'reject', reason: 'link_not_official' };
        }
      }
      break;
    }
    case 'social_account': {
      if (!SafeUrlSchema.safeParse(point.value).success || EMAIL.test(point.value)) {
        return { status: 'reject', reason: 'invalid_contact_url' };
      }
      break;
    }
    case 'hours': {
      if (!isPlainOfficeHours(point.value)) {
        return { status: 'reject', reason: 'hours_not_plain' };
      }
      break;
    }
  }

  // Full shared-rule check when edition unit & rules context is provided.
  if (context.unit !== undefined && context.rules !== undefined) {
    const set = contactPointSet<number>(context.rules);
    set.add(0, point, context.unit);
    const problem = set.problems()[0];
    if (problem !== undefined) {
      return { status: 'reject', reason: problem.problem };
    }
  }

  return { status: 'accept', point };
}

const FIRST_FAILURES = 5;

/**
 * Pipeline-side check for a collection of contact-point records, separate from `personalDataCheck`
 * (which scans people, officeholders, and filings). Logs counts and reason codes only, never
 * values or labels.
 */
export function contactPointsCheck(points: readonly ContactPoint[]): CheckResult {
  const failures: Record<string, number> = {};
  const first: string[] = [];
  let total = 0;

  points.forEach((point, index) => {
    const result = validateContactPoint(point);
    if (result.status === 'reject') {
      total += 1;
      failures[result.reason] = (failures[result.reason] ?? 0) + 1;
      if (first.length < FIRST_FAILURES) {
        first.push(`#${String(index)}:${result.reason}`);
      }
    }
  });

  return {
    name: 'contact_points',
    passed: total === 0,
    detail:
      total === 0
        ? `checked=${String(points.length)} failures=0`
        : `failures=${String(total)} first: ${first.join(', ')}`,
    ...(total === 0 ? {} : { failures }),
  };
}
