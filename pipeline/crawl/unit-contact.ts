// Extracts official-office contact points from already-stored unit home page HTML with zero
// additional HTTP requests. Enforces all schema-rev-35 collector rules: whole-word line/cell
// quotes (no mid-word cuts), navigation menus stripped, private/campaign/joined words rejected,
// single-number quotes or desk-before-number checks, no holder/candidate names, role-only
// mailboxes on the site's domain, public-building street or PO Box postal addresses with
// preserved line breaks, plain hours, clean own-site contact/meeting links without `?` or
// vendors, verified own-site social accounts carrying the unit name in the handle, and zero
// contacts for withheld judicial/prosecutorial roles.
import { buffer } from 'node:stream/consumers';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import { readPageIndex } from '../crawlers/page-index.ts';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import type { PhoneObservation } from '../contacts/confirm.ts';
import {
  buildContactPoint,
  canonicalHttpsUrl,
  formatUsPhone,
  hasPublicBuildingBeforeStreet,
  isOfficialRoleMailbox,
  isPlainOfficeHours,
  isPoBoxAddress,
  isPrivateOrCampaignPath,
  isWithheldContactRole,
  namesListedPerson,
  normaliseUsPhone,
  privateOrCampaignProblem,
  validateContactPoint,
} from '../contacts/schema.ts';
import type { ContactPoint } from '../contacts/schema.ts';

export const UNIT_HOMEPAGE_SOURCE_ID = 'unit-homepage';

const UNIT_KIND_WORDS = '(city|town|village|borough|county|township|parish)';

/** Side-department and non-main-office words excluded from general contact links and mailboxes. */
const SIDE_LINK_OR_MAILBOX =
  /police|fire|utilit|billing|webmaster|jobs?|parks?|news|media|legislator|congress|tourism|student|health|tip|safety|hotline|careers?|vendor|complain|ucc|investment/i;

/** Additional local-part mailbox prefixes that are system or non-main-office addresses. */
const SYSTEM_MAILBOX_LOCAL =
  /^(?:webmaster|postmaster|hostmaster|abuse|noreply|no-reply|donotreply|do-not-reply|privacy|dmca|security|accessibility|ada|support|helpdesk|it|itsupport|hr|jobs|careers|billing|utilities|utility|water|sewer|police|fire|dispatch|tips?|press|media)$/i;

/** Third-party meeting, video, map, and form vendor hosts refused for own-site page links. */
const VENDOR_OR_EXTERNAL_LINK =
  /legistar\.com|civicclerk|primegov|boarddocs|novusagenda|civicweb\.net|iqm2|granicus|municodemeetings|boardbook|onboardgov|escribemeetings|simbli|diligent|agendaquick|swagit|zoom\.us|teams\.microsoft\.com|webex\.com|gotomeeting\.com|maps\.google\.|google\.com\/maps|maps\.apple\.com|openstreetmap\.org|forms\.gle|docs\.google\.com\/forms|typeform\.com|jotform\.com|surveymonkey\.com|cognitoforms\.com|wufoo\.com|formstack\.com|airtable\.com/i;

/** Paths on a site that represent maps or embedded forms rather than a plain contact/meeting page. */
const MAP_OR_FORM_PATH = /(?:^|\/)(?:maps?|directions|gis-?map|webform|embed-?form)(?:\/|$)/i;

/** Signals that a domain was parked or hijacked away from the government unit. */
const HIJACK_PATTERN =
  /casino|slot gacor|togel|\btoto\b|judi|sbobet|domain (?:is )?for sale|buy this domain|holding page|hugedomains|empty kinsta/i;

/** Context words immediately preceding a phone number that mark it as fax, emergency, or vendor. */
const NON_OFFICE_PHONE_CONTEXT =
  /\b(?:fax|facsimile|f:|tty|tdd|pager|sms|emergency|non-emergency|911|police|sheriff|fire\s+dept|fire\s+department|dispatch|hotline|tip\s+line|powered\s+by|website\s+by|designed\s+by|developed\s+by|built\s+by|civicplus|revize|granicus|municode|govoffice|webmaster|support)\b/i;

/** Main-office desk names allowed directly before a number when a line carries multiple numbers. */
const MAIN_OFFICE_BEFORE_PHONE =
  /\b(?:main\s+office|main\s+number|main\s+line|main|general\s+(?:office|information|number|inquiries)|office\s+phone|office|town\s+hall|city\s+hall|village\s+hall|borough\s+hall|township\s+hall|county\s+hall|municipal\s+(?:hall|building|center|office)|courthouse|switchboard|front\s+desk|reception|town\s+offices?|city\s+offices?|village\s+offices?|county\s+offices?|district\s+office)\s*(?:phone|tel|telephone|ph|p|t)?\s*[:\s-]*$/i;

/** Context words immediately preceding hours that belong to a non-office facility. */
const NON_OFFICE_HOURS_CONTEXT =
  /\b(?:police|library|park|pool|aquatic|landfill|transfer\s+station|museum|golf|recycling|animal\s+shelter|senior\s+center|recreation\s+center|dump)\b/i;

const CONTACT_ANCHOR_TEXT =
  /^(?:contact(?:\s+(?:us|information|the\s+.{3,30}|.{3,30}))?|get\s+in\s+touch)$/i;
const CONTACT_PATH = /\/contact[-_]?(?:us|info|information|page)?(?:\.\w+)?\/?$/i;
const MEETINGS_TEXT_OR_PATH = /\b(?:agendas?|minutes|meetings?)\b/i;

const PHONE_CANDIDATE = /(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]{1,3}\d{3}[\s.-]\d{4}\b/g;
const EMAIL_CANDIDATE = /\b[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+\b/gi;

const PO_BOX_ADDRESS_PATTERN =
  /\b((?:P\.?\s*O\.?\s*Box|Post\s+Office\s+Box)\s+[A-Z0-9-]{1,10}\s*,\s*[A-Za-z][A-Za-z .'-]{1,40}\s*,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)\b/i;

const STREET_ADDRESS_PATTERN =
  /\b(\d{1,6}[A-Z]?\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.'-]{2,25}(?:\s+[A-Za-z0-9.'-]{1,25}){0,3}\s+(?:St(?:reet)?|Ave(?:nue)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Blvd|Boulevard|Hwy|Highway|Way|Ct|Court|Pl(?:ace)?|Plz|Plaza|Sq(?:uare)?|Pkwy|Parkway|Cir(?:cle)?)\.?(?:,\s*(?:Ste|Suite|Rm|Room)\s+[A-Z0-9-]+)?\s*,\s*[A-Za-z][A-Za-z .'-]{1,40}\s*,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)\b/i;

const HANDLE_WORDS =
  /^(?:the(?=town|city|village|borough|county|township)|townof|cityof|villageof|boroughof|countyof|townshipof|town|city|village|borough|county|township|twp|parish|government|govt|gov|official|police|pd|fire|fd|rescue|ems|department|dept|library|public|parks|park|and|recreation|rec|works|utilities|water|schools|school|district|hall|emergency|management|airport|transit|museum)*$/;

const STATE_NAMES: Readonly<Record<string, string>> = {
  AL: 'alabama',
  AK: 'alaska',
  AZ: 'arizona',
  AR: 'arkansas',
  CA: 'california',
  CO: 'colorado',
  CT: 'connecticut',
  DE: 'delaware',
  DC: 'districtofcolumbia',
  FL: 'florida',
  GA: 'georgia',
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
  NH: 'newhampshire',
  NJ: 'newjersey',
  NM: 'newmexico',
  NY: 'newyork',
  NC: 'northcarolina',
  ND: 'northdakota',
  OH: 'ohio',
  OK: 'oklahoma',
  OR: 'oregon',
  PA: 'pennsylvania',
  RI: 'rhodeisland',
  SC: 'southcarolina',
  SD: 'southdakota',
  TN: 'tennessee',
  TX: 'texas',
  UT: 'utah',
  VT: 'vermont',
  VA: 'virginia',
  WA: 'washington',
  WV: 'westvirginia',
  WI: 'wisconsin',
  WY: 'wyoming',
};

const SOCIAL_PLATFORMS: ReadonlyMap<
  string,
  { readonly platform: SocialPlatform; readonly host: string; readonly label: string }
> = new Map([
  ['facebook.com', { platform: 'facebook', host: 'www.facebook.com', label: 'Facebook' }],
  ['fb.com', { platform: 'facebook', host: 'www.facebook.com', label: 'Facebook' }],
  ['x.com', { platform: 'x', host: 'x.com', label: 'X' }],
  ['twitter.com', { platform: 'x', host: 'x.com', label: 'X' }],
  ['instagram.com', { platform: 'instagram', host: 'www.instagram.com', label: 'Instagram' }],
  ['youtube.com', { platform: 'youtube', host: 'www.youtube.com', label: 'YouTube' }],
  ['linkedin.com', { platform: 'linkedin', host: 'www.linkedin.com', label: 'LinkedIn' }],
]);

const PREFERRED_MAILBOX_LOCALS = [
  'clerk',
  'cityclerk',
  'townclerk',
  'villageclerk',
  'info',
  'contact',
  'office',
  'cityhall',
  'townhall',
  'villagehall',
  'mayor',
  'council',
  'admin',
  'administrator',
  'manager',
  'foia',
];

const DAY_TOKEN =
  '(?:Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:r(?:s(?:day)?)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?|M)';
const TIME_TOKEN = '(?:1[0-2]|0?[1-9])(?::[0-5]\\d)?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)';
const HOURS_PATTERN = new RegExp(
  `(?:(?:Office|City\\s+Hall|Town\\s+Hall|Village\\s+Hall|County\\s+Office|Business|Regular|Hall|District)\\s+Hours\\s*:?\\s*)?` +
    `\\b(${DAY_TOKEN}(?:\\s*(?:-|–|—|to|through|thru|&|and|,)\\s*${DAY_TOKEN})*` +
    `[,:\\s]+${TIME_TOKEN}\\s*(?:-|–|—|to|through|thru)\\s*${TIME_TOKEN}` +
    `(?:[;,\\s]+(?:closed(?:\\s+on)?\\s+(?:(?:legal|federal|state|county|city|town|observed|major)\\s+)?holidays|by\\s+appointment(?:\\s+only)?))?)`,
  'gi',
);

export type SocialPlatform = 'facebook' | 'x' | 'instagram' | 'youtube' | 'linkedin';

export type UnitHomePageInput = {
  readonly html: string;
  readonly pageUrl: string;
  readonly ownerKey: string;
  readonly unitName: string;
  readonly checkedAt: string;
  readonly unitState?: string | null;
  readonly people?: readonly string[];
  readonly zip5?: string | null;
  readonly sourceId?: string;
};

export type UnitHomePageExtraction = {
  readonly hijacked: boolean;
  readonly namesUnit: boolean;
  readonly phone: string | null;
  readonly phoneSource: 'footer' | 'body' | null;
  readonly postalAddress: string | null;
  readonly contactPageUrl: string | null;
  readonly meetingsUrl: string | null;
  readonly facebookUrl: string | null;
  readonly socialLinks: Readonly<Partial<Record<SocialPlatform, string>>>;
  readonly officeMailbox: string | null;
  readonly officeHours: string | null;
  readonly phoneObservation: PhoneObservation | null;
  readonly contactPoints: readonly ContactPoint[];
};

function collapseSpaces(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function normaliseNameKey(value: string): string {
  let out = value
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[.'\u2019]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ');
  for (const [from, to] of [
    ['saint', 'st'],
    ['mount', 'mt'],
    ['fort', 'ft'],
    ['twp', 'township'],
  ] as const) {
    out = out.replace(new RegExp(`\\b${from}\\b`, 'g'), to);
  }
  return collapseSpaces(out);
}

function coreUnitName(name: string): string {
  const key = normaliseNameKey(name);
  const ofMatch = new RegExp(`^(?:the )?(?:charter )?${UNIT_KIND_WORDS} of (.+)$`).exec(key);
  if (ofMatch?.[2] !== undefined) return ofMatch[2];
  const suffixMatch = new RegExp(`^(.+?) (?:charter )?${UNIT_KIND_WORDS}$`).exec(key);
  if (suffixMatch?.[1] !== undefined) return suffixMatch[1];
  return key;
}

function stripWww(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\d?\./, '');
}

function hostMatchesSite(candidateHost: string, siteHost: string): boolean {
  const host = stripWww(candidateHost);
  return host === siteHost || host.endsWith(`.${siteHost}`);
}

function resolveHttpUrl(href: string, baseUrl: string): URL | null {
  const trimmed = href.trim();
  if (
    trimmed === '' ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('javascript:') ||
    trimmed.startsWith('mailto:') ||
    trimmed.startsWith('tel:')
  ) {
    return null;
  }
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    resolved.hash = '';
    return resolved;
  } catch {
    return null;
  }
}

function toCleanOwnSiteUrl(url: URL, siteHost: string): string | null {
  if (!hostMatchesSite(url.hostname, siteHost)) return null;
  // Rule 11: no query string behind `?` and no percent-encoded path segments.
  if (url.search !== '' || /%/.test(url.pathname)) return null;
  if (VENDOR_OR_EXTERNAL_LINK.test(url.href) || MAP_OR_FORM_PATH.test(url.pathname)) return null;
  const canonical = canonicalHttpsUrl(`https://${url.hostname.toLowerCase()}${url.pathname}`);
  if (canonical === null) return null;
  if (isPrivateOrCampaignPath(canonical, false)) return null;
  return canonical;
}

/**
 * Verifies a social account URL linked from the unit's own site (Rule 12): platform must be one
 * of Facebook/X/Instagram/YouTube/LinkedIn, never `profile.php?id=`, and the handle must carry
 * the unit's core name with only allowed government/unit/state words around it.
 */
function normaliseOfficialSocialUrl(
  url: URL,
  unitName: string,
  unitState: string | null | undefined,
): { readonly platform: SocialPlatform; readonly url: string; readonly label: string } | null {
  const bareHost = url.hostname.toLowerCase().replace(/^(?:www|m)\./, '');
  const info = SOCIAL_PLATFORMS.get(bareHost);
  if (info === undefined) return null;

  const segments = url.pathname.split('/').filter((segment) => segment !== '');
  if (
    info.platform === 'facebook' &&
    /^(?:profile\.php|sharer|share|plugins|tr|dialog)$/i.test(segments[0] ?? '')
  ) {
    return null;
  }
  if (info.platform === 'x' && /^(?:share|intent|home)$/i.test(segments[0] ?? '')) {
    return null;
  }
  if (
    info.platform === 'youtube' &&
    /^(?:c|user)$/i.test(segments[0] ?? '') &&
    segments.length === 2
  ) {
    segments.shift();
  }
  if (info.platform === 'linkedin') {
    if (segments.shift() !== 'company') return null;
  }

  const rawHandle = (segments[0] ?? '').replace(/^@/, '');
  if (
    segments.length !== 1 ||
    !/^[a-z0-9._-]+$/i.test(rawHandle) ||
    (info.platform === 'youtube' &&
      !url.pathname.includes('@') &&
      !/^\/(?:c|user)\//i.test(url.pathname))
  ) {
    return null;
  }

  const core = coreUnitName(unitName).replace(/[^a-z0-9]+/g, '');
  if (core === '') return null;
  const squeezed = rawHandle.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const at = squeezed.indexOf(core);
  if (at === -1) return null;

  const before = squeezed.slice(0, at);
  const after = squeezed.slice(at + core.length);
  const stateTokens =
    unitState !== undefined && unitState !== null
      ? [unitState.toLowerCase(), STATE_NAMES[unitState.toUpperCase()] ?? ''].filter(
          (token) => token !== '',
        )
      : Object.keys(STATE_NAMES).map((code) => code.toLowerCase());

  const isOwnRest = (rest: string): boolean =>
    HANDLE_WORDS.test(rest) ||
    stateTokens.some(
      (token) =>
        (rest.startsWith(token) && HANDLE_WORDS.test(rest.slice(token.length))) ||
        (rest.endsWith(token) && HANDLE_WORDS.test(rest.slice(0, -token.length))),
    );
  if (!isOwnRest(before) || !isOwnRest(after)) return null;

  const cleanPath = url.pathname.replace(/\/+$/, '');
  const candidate = canonicalHttpsUrl(`https://${info.host}${cleanPath}`);
  if (candidate === null) return null;
  return { platform: info.platform, url: candidate, label: info.label };
}

function mailboxPriority(email: string): number {
  const local = email.slice(0, email.indexOf('@')).toLowerCase();
  const idx = PREFERRED_MAILBOX_LOCALS.indexOf(local);
  return idx === -1 ? PREFERRED_MAILBOX_LOCALS.length : idx;
}

function isAllowedUnitOfficeMailbox(
  email: string,
  siteHost: string,
  contextText: string,
  input: UnitHomePageInput,
): boolean {
  const clean = email.trim().toLowerCase();
  const at = clean.indexOf('@');
  if (at <= 0) return false;
  const local = clean.slice(0, at);
  if (SYSTEM_MAILBOX_LOCAL.test(local)) return false;
  if (SIDE_LINK_OR_MAILBOX.test(local) || SIDE_LINK_OR_MAILBOX.test(contextText)) return false;
  if (
    isWithheldContactRole(local, input.unitName) ||
    isWithheldContactRole(contextText, input.unitName)
  ) {
    return false;
  }
  if (privateOrCampaignProblem(contextText, input.unitName) !== null) return false;
  if (namesListedPerson(contextText, input.people ?? [], input.unitName)) return false;
  return isOfficialRoleMailbox(
    clean,
    siteHost,
    input.unitName,
    input.unitState,
    input.people ?? [],
  );
}

/**
 * Extracts block-aware text with `<nav>` / menu regions removed so navigation labels such as
 * `"Home"` never contaminate contact quotes (Rule 2), while keeping line breaks intact (Rule 9).
 */
function contentBlockText(
  $: ReturnType<typeof load>,
  scope: ReturnType<ReturnType<typeof load>>,
): string {
  const clone = scope.clone();
  clone.find('nav, [role="navigation"], [role="menubar"], [role="menu"]').remove();
  clone
    .find(
      'p, div, li, tr, td, th, br, h1, h2, h3, h4, h5, h6, section, article, aside, header, footer, dd, dt',
    )
    .after('\n');
  return clone
    .text()
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n+ */g, '\n')
    .trim();
}

function countNonFaxPhones(segment: string, wantedDigits: string): number {
  PHONE_CANDIDATE.lastIndex = 0;
  let otherCount = 0;
  let match: RegExpExecArray | null = PHONE_CANDIDATE.exec(segment);
  while (match !== null) {
    const raw = match[0];
    const norm = normaliseUsPhone(raw);
    if (norm !== null && norm !== wantedDigits) {
      const before = segment.slice(Math.max(0, match.index - 20), match.index);
      const after = segment.slice(match.index + raw.length, match.index + raw.length + 15);
      const isFax =
        /\b(?:fax|facsimile|f)\W*$/i.test(before) || /^\s*\(?\s*(?:fax|facsimile)\b/i.test(after);
      if (!isFax) otherCount += 1;
    }
    match = PHONE_CANDIDATE.exec(segment);
  }
  return otherCount;
}

function isolateSingleNumberClause(line: string, rawPhone: string, wantedDigits: string): string {
  const parts = line
    .split(/\s*[|•·;]\s*/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length > 1) {
    for (const part of parts) {
      if (part.includes(rawPhone) || part.replace(/\D/g, '').includes(wantedDigits)) {
        return part;
      }
    }
  }
  return line;
}

function isCleanPhoneQuote(
  quote: string,
  rawPhone: string,
  wantedDigits: string,
  input: UnitHomePageInput,
): boolean {
  if (quote.trim() === '') return false;
  if (privateOrCampaignProblem(quote, input.unitName) !== null) return false;
  if (isWithheldContactRole(quote, input.unitName)) return false;
  if (namesListedPerson(quote, input.people ?? [], input.unitName)) return false;

  const matchIdx = quote.indexOf(rawPhone);
  const before = matchIdx === -1 ? quote : quote.slice(0, matchIdx);
  const after = matchIdx === -1 ? '' : quote.slice(matchIdx + rawPhone.length);
  if (NON_OFFICE_PHONE_CONTEXT.test(before) || /^\s*\(?\s*(?:fax|facsimile|text)\b/i.test(after)) {
    return false;
  }

  // Rule 3: if another non-fax phone number stands in the same quote, require a main-office desk
  // name directly before the wanted number.
  if (countNonFaxPhones(quote, wantedDigits) > 0 && !MAIN_OFFICE_BEFORE_PHONE.test(before)) {
    return false;
  }

  return true;
}

function extractPhoneFromScope(
  $: ReturnType<typeof load>,
  scope: ReturnType<ReturnType<typeof load>>,
  input: UnitHomePageInput,
): { readonly phone: string; readonly quote: string } | null {
  // 1. Check explicit tel: links outside navigation menus first.
  const telLinks = scope.find('a[href^="tel:"], a[href^="TEL:"]');
  for (let i = 0; i < telLinks.length; i += 1) {
    const el = telLinks.eq(i);
    if (el.closest('nav, [role="navigation"], [role="menubar"], [role="menu"]').length > 0) {
      continue;
    }
    const href = el.attr('href') ?? '';
    const rawNumber = href.replace(/^tel:/i, '').trim();
    const normalized = normaliseUsPhone(rawNumber);
    if (normalized === null) continue;

    const formatted = formatUsPhone(normalized);
    const container = el.closest('p, li, td, dd, div').first();
    const containerText =
      container.length > 0 ? contentBlockText($, container) : collapseSpaces(el.text());
    const linkText = collapseSpaces(el.text());
    const lines = containerText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');
    const matchingLine =
      lines.find(
        (line) =>
          (linkText !== '' && line.includes(linkText)) ||
          line.replace(/\D/g, '').includes(normalized),
      ) ?? linkText;
    const rawInLine = matchingLine.includes(linkText) && linkText !== '' ? linkText : formatted;
    if (!matchingLine.replace(/\D/g, '').includes(normalized)) continue;

    const clause = isolateSingleNumberClause(matchingLine, rawInLine, normalized);
    const ariaCheck = `${el.attr('aria-label') ?? ''} ${clause}`;
    if (
      NON_OFFICE_PHONE_CONTEXT.test(el.attr('aria-label') ?? '') ||
      privateOrCampaignProblem(ariaCheck, input.unitName) !== null ||
      isWithheldContactRole(ariaCheck, input.unitName)
    ) {
      continue;
    }
    if (isCleanPhoneQuote(clause, rawInLine, normalized, input)) {
      return { phone: formatted, quote: clause.slice(0, 2000) };
    }
  }

  // 2. Scan visible text line-by-line (whole lines/clauses, never 20-char mid-word cuts).
  const scopeText = contentBlockText($, scope);
  for (const rawLine of scopeText.split('\n')) {
    const line = rawLine.trim();
    if (line === '') continue;
    PHONE_CANDIDATE.lastIndex = 0;
    let match: RegExpExecArray | null = PHONE_CANDIDATE.exec(line);
    while (match !== null) {
      const raw = match[0];
      const normalized = normaliseUsPhone(raw);
      if (normalized !== null) {
        const clause = isolateSingleNumberClause(line, raw, normalized);
        if (isCleanPhoneQuote(clause, raw, normalized, input)) {
          return { phone: formatUsPhone(normalized), quote: clause.slice(0, 2000) };
        }
      }
      match = PHONE_CANDIDATE.exec(line);
    }
  }
  return null;
}

function extractHoursFromScope(
  $: ReturnType<typeof load>,
  scope: ReturnType<ReturnType<typeof load>>,
  input: UnitHomePageInput,
): { readonly hours: string; readonly quote: string } | null {
  const scopeText = contentBlockText($, scope);
  for (const rawLine of scopeText.split('\n')) {
    const line = rawLine.trim();
    if (line === '') continue;
    if (
      NON_OFFICE_HOURS_CONTEXT.test(line) ||
      privateOrCampaignProblem(line, input.unitName) !== null ||
      isWithheldContactRole(line, input.unitName) ||
      namesListedPerson(line, input.people ?? [], input.unitName)
    ) {
      continue;
    }
    HOURS_PATTERN.lastIndex = 0;
    const match = HOURS_PATTERN.exec(line);
    if (match !== null) {
      const extracted = collapseSpaces(match[1] ?? match[0]);
      if (extracted.length >= 10 && extracted.length <= 200 && isPlainOfficeHours(extracted)) {
        return { hours: extracted, quote: line.slice(0, 2000) };
      }
    }
  }
  return null;
}

/**
 * Extracts a postal address (PO Box or street directly preceded by a public building with a comma
 * or preserved newline) from footer or body content, refusing private/campaign/person text.
 */
function extractPostalAddressFromScope(
  $: ReturnType<typeof load>,
  scope: ReturnType<ReturnType<typeof load>>,
  input: UnitHomePageInput,
): {
  readonly address: string;
  readonly label: 'mailing address' | 'street address';
  readonly quote: string;
} | null {
  const scopeText = contentBlockText($, scope);
  const lines = scopeText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

  // 1. Prefer PO Box addresses (always safe without a building line).
  for (const line of lines) {
    const poMatch = PO_BOX_ADDRESS_PATTERN.exec(line);
    if (poMatch?.[1] === undefined) continue;
    if (
      privateOrCampaignProblem(line, input.unitName) !== null ||
      isWithheldContactRole(line, input.unitName) ||
      namesListedPerson(line, input.people ?? [], input.unitName)
    ) {
      continue;
    }
    return {
      address: collapseSpaces(poMatch[1]),
      label: 'mailing address',
      quote: line.slice(0, 2000),
    };
  }

  // 2. Street addresses ONLY when a public building directly precedes the street with `,` or `\n`.
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const streetMatch = STREET_ADDRESS_PATTERN.exec(line);
    if (streetMatch?.[1] === undefined) continue;
    const street = collapseSpaces(streetMatch[1]);
    if (isPoBoxAddress(street)) continue;

    // Preserve newline when the public building sits on the immediately preceding line.
    const prevLine = i > 0 ? (lines[i - 1] ?? '') : '';
    const candidateQuote = hasPublicBuildingBeforeStreet(line, street, 'own')
      ? line
      : prevLine !== '' && hasPublicBuildingBeforeStreet(`${prevLine}\n${line}`, street, 'own')
        ? `${prevLine}\n${line}`
        : null;
    if (candidateQuote === null) continue;
    if (
      privateOrCampaignProblem(candidateQuote, input.unitName) !== null ||
      isWithheldContactRole(candidateQuote, input.unitName) ||
      namesListedPerson(candidateQuote, input.people ?? [], input.unitName)
    ) {
      continue;
    }
    return {
      address: street,
      label: 'street address',
      quote: candidateQuote.slice(0, 2000),
    };
  }
  return null;
}

/**
 * Extracts official unit contact facts from already-stored home page HTML without making any
 * network request.
 */
export function extractUnitHomePageContacts(input: UnitHomePageInput): UnitHomePageExtraction {
  const sourceId = input.sourceId ?? UNIT_HOMEPAGE_SOURCE_ID;
  const baseUrl = new URL(input.pageUrl);
  const siteHost = stripWww(baseUrl.hostname);
  const canonicalSourceUrl = canonicalHttpsUrl(input.pageUrl) ?? input.pageUrl;

  const $ = load(input.html);
  $('script, style, noscript, template').remove();

  const titleText = collapseSpaces($('title').first().text());
  const visibleText = collapseSpaces($('body').text() || $.root().text());
  const core = coreUnitName(input.unitName);
  const namesUnit = core !== '' && ` ${normaliseNameKey(titleText)} `.includes(` ${core} `);
  const hijacked = HIJACK_PATTERN.test(`${titleText} ${visibleText.slice(0, 1500)}`) && !namesUnit;

  if (hijacked) {
    return {
      hijacked: true,
      namesUnit,
      phone: null,
      phoneSource: null,
      postalAddress: null,
      contactPageUrl: null,
      meetingsUrl: null,
      facebookUrl: null,
      socialLinks: {},
      officeMailbox: null,
      officeHours: null,
      phoneObservation: null,
      contactPoints: [],
    };
  }

  const bodyScope = $('body').length > 0 ? $('body') : $.root();
  const footer = $('footer, [role="contentinfo"]');

  // 1. Phone: read <footer> (and contentinfo landmark) first to avoid vendor numbers in body.
  let phoneHit: { readonly phone: string; readonly quote: string } | null = null;
  let phoneSource: 'footer' | 'body' | null = null;
  if (footer.length > 0) {
    phoneHit = extractPhoneFromScope($, footer, input);
    if (phoneHit !== null) phoneSource = 'footer';
  }
  if (phoneHit === null) {
    phoneHit = extractPhoneFromScope($, bodyScope, input);
    if (phoneHit !== null) phoneSource = 'body';
  }

  // 2. Postal address: footer first, then body (preserving line breaks for building + street).
  const postalHit =
    (footer.length > 0 ? extractPostalAddressFromScope($, footer, input) : null) ??
    extractPostalAddressFromScope($, bodyScope, input);

  // 3. Collect links once for clean own-site contact page, meetings page, social accounts, and mailto.
  const contactCandidates: string[] = [];
  const sameHostMeetingLinks: string[] = [];
  const socialLinks: Partial<Record<SocialPlatform, string>> = {};
  const socialLabels: Partial<Record<SocialPlatform, string>> = {};
  const mailboxCandidates: { readonly email: string; readonly quote: string }[] = [];
  const seenMailboxes = new Set<string>();

  $('a[href]').each((_, element) => {
    const el = $(element);
    const rawHref = (el.attr('href') ?? '').trim();
    const anchorText = collapseSpaces(el.text());

    if (/^mailto:/i.test(rawHref)) {
      const rawEmail =
        rawHref
          .replace(/^mailto:/i, '')
          .split('?')[0]
          ?.trim()
          .toLowerCase() ?? '';
      if (
        rawEmail !== '' &&
        !seenMailboxes.has(rawEmail) &&
        isAllowedUnitOfficeMailbox(rawEmail, siteHost, anchorText, input)
      ) {
        seenMailboxes.add(rawEmail);
        mailboxCandidates.push({
          email: rawEmail,
          quote: anchorText === '' ? rawEmail : `${anchorText}: ${rawEmail}`,
        });
      }
      return;
    }

    const resolved = resolveHttpUrl(rawHref, input.pageUrl);
    if (resolved === null) return;

    // Contact page and meetings links: STRICTLY unit's own host, no `?`, no vendors/maps/forms.
    const ownPageUrl = toCleanOwnSiteUrl(resolved, siteHost);
    if (ownPageUrl !== null) {
      const linkTextAndPath = `${anchorText} ${resolved.pathname}`;
      if (
        !SIDE_LINK_OR_MAILBOX.test(linkTextAndPath) &&
        !isWithheldContactRole(linkTextAndPath, input.unitName) &&
        privateOrCampaignProblem(anchorText, input.unitName) === null &&
        !namesListedPerson(linkTextAndPath, input.people ?? [], input.unitName)
      ) {
        if (CONTACT_ANCHOR_TEXT.test(anchorText) || CONTACT_PATH.test(resolved.pathname)) {
          contactCandidates.push(ownPageUrl);
        } else if (
          MEETINGS_TEXT_OR_PATH.test(anchorText) ||
          MEETINGS_TEXT_OR_PATH.test(resolved.pathname)
        ) {
          sameHostMeetingLinks.push(ownPageUrl);
        }
      }
    }

    // Social accounts (Rule 12): verified official platform linked from own site with unit name in handle.
    const social = normaliseOfficialSocialUrl(resolved, input.unitName, input.unitState);
    if (social !== null && socialLinks[social.platform] === undefined) {
      socialLinks[social.platform] = social.url;
      socialLabels[social.platform] = social.label;
    }
  });

  // Fallback for office mailbox in visible text (footer first, then body; whole lines, no menus).
  if (mailboxCandidates.length === 0) {
    const scopes =
      footer.length > 0
        ? [contentBlockText($, footer), contentBlockText($, bodyScope)]
        : [contentBlockText($, bodyScope)];
    for (const scopeText of scopes) {
      let foundInScope = false;
      for (const rawLine of scopeText.split('\n')) {
        const line = rawLine.trim();
        if (line === '') continue;
        EMAIL_CANDIDATE.lastIndex = 0;
        let m: RegExpExecArray | null = EMAIL_CANDIDATE.exec(line);
        while (m !== null) {
          const email = m[0].toLowerCase();
          if (
            !seenMailboxes.has(email) &&
            isAllowedUnitOfficeMailbox(email, siteHost, line, input)
          ) {
            seenMailboxes.add(email);
            mailboxCandidates.push({ email, quote: line.slice(0, 2000) });
            foundInScope = true;
          }
          m = EMAIL_CANDIDATE.exec(line);
        }
      }
      if (foundInScope) break;
    }
  }

  mailboxCandidates.sort((a, b) => {
    const pDiff = mailboxPriority(a.email) - mailboxPriority(b.email);
    if (pDiff !== 0) return pDiff;
    return a.email < b.email ? -1 : a.email > b.email ? 1 : 0;
  });

  const contactPageUrl =
    contactCandidates.length > 0
      ? ([...contactCandidates].sort((a, b) => a.length - b.length || (a < b ? -1 : 1))[0] ?? null)
      : null;
  const meetingsUrl =
    sameHostMeetingLinks.length > 0
      ? ([...new Set(sameHostMeetingLinks)].sort((a, b) => {
          const aAgenda = /agendas?/i.test(a) ? 0 : 1;
          const bAgenda = /agendas?/i.test(b) ? 0 : 1;
          if (aAgenda !== bAgenda) return aAgenda - bAgenda;
          return a.length - b.length || (a < b ? -1 : 1);
        })[0] ?? null)
      : null;
  const facebookUrl = socialLinks.facebook ?? null;
  const bestMailbox = mailboxCandidates[0] ?? null;

  // 4. Office hours: check footer first, then body (no menus, whole lines, plain hours only).
  const hoursHit =
    (footer.length > 0 ? extractHoursFromScope($, footer, input) : null) ??
    extractHoursFromScope($, bodyScope, input);
  const officeHours = hoursHit?.hours ?? null;

  const contactPoints: ContactPoint[] = [];
  const pushValid = (
    draft: Omit<
      Parameters<typeof buildContactPoint>[0],
      | 'owner_kind'
      | 'owner_key'
      | 'source_id'
      | 'source_url'
      | 'checked_at'
      | 'confirmation'
      | 'agreeing_sources'
    >,
  ): void => {
    try {
      const point = buildContactPoint({
        owner_kind: 'unit',
        owner_key: input.ownerKey,
        source_id: sourceId,
        source_url: canonicalSourceUrl,
        checked_at: input.checkedAt,
        confirmation: 'single_source',
        agreeing_sources: [sourceId],
        ...draft,
      });
      const checked = validateContactPoint(point, {
        unitHasOfficialSite: true,
        unitOfficialHost: siteHost,
        unitName: input.unitName,
        unitState: input.unitState ?? null,
        ...(input.people !== undefined ? { people: input.people } : {}),
      });
      if (checked.status === 'accept') {
        contactPoints.push(checked.point);
      }
    } catch {
      // Drop any candidate failing strict schema validation.
    }
  };

  if (phoneHit !== null) {
    pushValid({
      kind: 'phone',
      value: phoneHit.phone,
      label: phoneSource === 'footer' ? 'office phone (site footer)' : 'office phone',
      quote: phoneHit.quote.slice(0, 2000),
    });
  }

  if (postalHit !== null) {
    pushValid({
      kind: 'postal_address',
      value: postalHit.address,
      label: postalHit.label,
      quote: postalHit.quote.slice(0, 2000),
    });
  }

  if (contactPageUrl !== null) {
    pushValid({
      kind: 'contact_page',
      value: contactPageUrl,
      label: 'contact page',
      quote: `Contact page: ${contactPageUrl}`,
    });
  }

  if (meetingsUrl !== null) {
    pushValid({
      kind: 'meeting_link',
      value: meetingsUrl,
      label: 'meetings and agendas',
      quote: `Meetings and agendas: ${meetingsUrl}`,
    });
  }

  for (const platform of ['facebook', 'x', 'instagram', 'youtube', 'linkedin'] as const) {
    const accountUrl = socialLinks[platform];
    const label = socialLabels[platform];
    if (accountUrl !== undefined && label !== undefined) {
      pushValid({
        kind: 'social_account',
        value: accountUrl,
        label,
        quote: `${label}: ${accountUrl}`,
      });
    }
  }

  if (bestMailbox !== null) {
    pushValid({
      kind: 'office_mailbox',
      value: bestMailbox.email,
      label: 'office mailbox',
      quote: bestMailbox.quote.slice(0, 2000),
    });
  }

  if (hoursHit !== null) {
    pushValid({
      kind: 'hours',
      value: hoursHit.hours,
      label: 'office hours',
      quote: hoursHit.quote.slice(0, 2000),
    });
  }

  const phoneObservation: PhoneObservation | null =
    phoneHit === null
      ? null
      : {
          owner_kind: 'unit',
          owner_key: input.ownerKey,
          raw_phone: phoneHit.phone,
          source_id: sourceId,
          source_url: canonicalSourceUrl,
          quote: phoneHit.quote.slice(0, 2000),
          checked_at: input.checkedAt,
          label: phoneSource === 'footer' ? 'office phone (site footer)' : 'office phone',
          source_tier: 'official_homepage',
          homepage_url: canonicalSourceUrl,
          unit_name: input.unitName,
        };

  return {
    hijacked: false,
    namesUnit,
    phone: phoneHit?.phone ?? null,
    phoneSource,
    postalAddress: postalHit?.address ?? null,
    contactPageUrl,
    meetingsUrl,
    facebookUrl,
    socialLinks,
    officeMailbox: bestMailbox?.email ?? null,
    officeHours,
    phoneObservation,
    contactPoints,
  };
}

/** An already-stored unit home page loaded from the pipeline page index and raw cache. */
export type StoredUnitHomePage = {
  readonly jurisdiction: Pick<
    BJurisdiction,
    'source_key' | 'name' | 'state' | 'kind' | 'website' | 'population' | 'census_active'
  >;
  readonly pageUrl: string;
  readonly html: string;
  readonly checkedAt: string;
};

function homePageIdentity(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = stripWww(parsed.hostname);
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${host}${pathname}`;
  } catch {
    return null;
  }
}

/**
 * Sorts active units with official websites largest population first (so the 300 largest places
 * are always processed first) with a deterministic key tie-break.
 */
export function sortUnitsByPopulationDesc<
  T extends Pick<BJurisdiction, 'source_key' | 'population'>,
>(units: readonly T[]): T[] {
  return [...units].sort((a, b) => {
    const popDiff = (b.population ?? -1) - (a.population ?? -1);
    if (popDiff !== 0) return popDiff;
    return a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0;
  });
}

/**
 * Loads already-stored unit home-page HTML from the state's page index and raw cache with zero
 * network requests, ordered largest places first.
 */
export async function loadStoredUnitHomePages(
  ctx: RunContext,
  state: string,
  jurisdictions: readonly StoredUnitHomePage['jurisdiction'][],
): Promise<readonly StoredUnitHomePage[]> {
  const candidates = sortUnitsByPopulationDesc(
    jurisdictions.filter(
      (j) =>
        j.website !== null &&
        j.website.trim() !== '' &&
        j.census_active !== false &&
        j.kind !== 'nation' &&
        j.kind !== 'party',
    ),
  );
  if (candidates.length === 0) return [];

  const index = await readPageIndex(ctx.bucket, state);
  if (index.size === 0) return [];

  const indexByIdentity = new Map<
    string,
    { readonly url: string; readonly raw_sha256: string; readonly checked_at: string }
  >();
  for (const row of index.values()) {
    if (row.kind !== 'html' || row.raw_sha256 === null || row.checked_at === null) continue;
    const id = homePageIdentity(row.url);
    if (id === null) continue;
    const existing = indexByIdentity.get(id);
    if (existing === undefined || row.checked_at > existing.checked_at) {
      indexByIdentity.set(id, {
        url: row.url,
        raw_sha256: row.raw_sha256,
        checked_at: row.checked_at,
      });
    }
  }

  const matched: {
    readonly jurisdiction: StoredUnitHomePage['jurisdiction'];
    readonly pageUrl: string;
    readonly sha: string;
    readonly checkedAt: string;
  }[] = [];

  for (const unit of candidates) {
    const website = unit.website;
    if (website === null) continue;
    const direct = index.get(website);
    const hit =
      direct !== undefined &&
      direct.kind === 'html' &&
      direct.raw_sha256 !== null &&
      direct.checked_at !== null
        ? { url: direct.url, raw_sha256: direct.raw_sha256, checked_at: direct.checked_at }
        : (() => {
            const id = homePageIdentity(website);
            return id === null ? undefined : indexByIdentity.get(id);
          })();
    if (hit === undefined) continue;
    matched.push({
      jurisdiction: unit,
      pageUrl: website,
      sha: hit.raw_sha256,
      checkedAt: hit.checked_at,
    });
  }
  if (matched.length === 0) return [];

  const htmlBySha = new Map<string, string>();
  const hashes = [...new Set(matched.map((item) => item.sha))];
  const width = 8;
  for (let i = 0; i < hashes.length; i += width) {
    const batch = await Promise.allSettled(
      hashes.slice(i, i + width).map(async (sha) => {
        const found =
          (await ctx.bucket.getStream(bucketKeys.rawCache(sha, 'html'))) ??
          (await ctx.bucket.getStream(bucketKeys.rawCache(sha, 'bin')));
        if (found !== null) {
          htmlBySha.set(sha, decodeHtml(await buffer(found.body), found.contentType));
        }
      }),
    );
    for (const result of batch) {
      if (result.status === 'rejected') throw result.reason;
    }
  }

  const out: StoredUnitHomePage[] = [];
  for (const item of matched) {
    const html = htmlBySha.get(item.sha);
    if (html !== undefined) {
      out.push({
        jurisdiction: item.jurisdiction,
        pageUrl: item.pageUrl,
        html,
        checkedAt: item.checkedAt,
      });
    }
  }
  return out;
}

/**
 * Runs `extractUnitHomePageContacts` across stored unit home pages (largest places first), passing
 * each unit's known person names so personal or holder contacts are never emitted.
 */
export function extractStateUnitHomePageContacts(input: {
  readonly pages: readonly StoredUnitHomePage[];
  readonly peopleByUnit?: ReadonlyMap<string, readonly string[]>;
  readonly sourceId?: string;
}): {
  readonly contactPoints: readonly ContactPoint[];
  readonly scanned: number;
  readonly hijacked: number;
} {
  const ordered = [...input.pages].sort((a, b) => {
    const popDiff = (b.jurisdiction.population ?? -1) - (a.jurisdiction.population ?? -1);
    if (popDiff !== 0) return popDiff;
    return a.jurisdiction.source_key < b.jurisdiction.source_key
      ? -1
      : a.jurisdiction.source_key > b.jurisdiction.source_key
        ? 1
        : 0;
  });

  const contactPoints: ContactPoint[] = [];
  let hijacked = 0;
  for (const page of ordered) {
    const people = input.peopleByUnit?.get(page.jurisdiction.source_key) ?? [];
    const checkedDate = page.checkedAt.slice(0, 10);
    const extracted = extractUnitHomePageContacts({
      html: page.html,
      pageUrl: page.pageUrl,
      ownerKey: page.jurisdiction.source_key,
      unitName: page.jurisdiction.name,
      unitState: page.jurisdiction.state,
      checkedAt: checkedDate,
      people,
      ...(input.sourceId !== undefined ? { sourceId: input.sourceId } : {}),
    });
    if (extracted.hijacked) {
      hijacked += 1;
      continue;
    }
    contactPoints.push(...extracted.contactPoints);
  }
  return {
    contactPoints,
    scanned: ordered.length,
    hijacked,
  };
}
