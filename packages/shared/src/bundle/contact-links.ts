import { DESK_SLUGS } from './contact-desks.ts';
import { isOwnDomain, isOwnPage, plainUrl, siteBegin } from './contact-hosts.ts';
import type { HostUnit } from './contact-hosts.ts';
import { STATE_NAMES, plainText } from './contact-text.ts';
import type { UnitWords } from './contact-text.ts';

// The mailboxes, pages and accounts of an official contact point (B-contact_points, D-1125). Each is
// taken apart, and every part has to be on a closed list or be the unit's own name.

const slugs = (words: string): readonly string[] => words.trim().split(/\s+/);

/** Names of role mailboxes beside the desks' own names. */
const MAILBOX_NAMES: ReadonlySet<string> = new Set(
  [
    ...DESK_SLUGS,
    ...slugs(`info information contact contactus admin administration office mail email webmaster web help
    support inquiries questions feedback general foia records jobs hr townhall cityhall villagehall
    boroughhall townoffice cityoffice villageoffice countyoffice boroughoffice townshipoffice clerk clerks clerksoffice deputyclerk townclerk cityclerk villageclerk countyclerk boroughclerk
    clerktreasurer mayor council board commissioners supervisor manager administrator treasurer
    finance taxoffice taxcollector taxes assessor assessors assessing appraiser auditor recorder registrar
    voters elections vote voterregistration police policechief firechief firedept policedept fire dispatch
    sheriff ems publicworks dpw streets roads highway water sewer watersewer waterdept utilities utility utilitybilling billing payments
    ap ar accountspayable accountsreceivable purchasing procurement bids planning zoning planningandzoning permits building
    buildinginspector buildingdept inspections inspector codes codeenforcement library parks recreation parksandrec parksrec rec
    parksandrecreation animalcontrol courtclerk municipalcourt court treasury budget grants gis it helpdesk
    communications pio media press news tourism museum airport cemetery harbormaster housing health
    superintendent schoolboard boardclerk transportation enrollment registration attendance custodian
    foiaofficer recordsrequest publicrecords openrecords humanresources communitydevelopment economicdevelopment`),
  ].filter((slug) => !/^(?:vote|voters)$/.test(slug)),
);

/** Names of pages beside the desks' own names. */
const PAGE_NAMES: ReadonlySet<string> = new Set([
  ...DESK_SLUGS,
  ...slugs(`towns cities villages townships counties municipalities municipality governments localgovernments
    contact contacts contactus contactinformation contactinfo contactform contactpage howtocontactus getintouch
    about aboutus aboutthetown aboutthecity home index default main welcome en us pages page node p site sites public
    government yourgovernment localgovernment departments department departmentsservices departmentsandservices offices
    services onlineservices residents resident business community visitors ourtown ourcity ourcounty ourvillage town city village county borough township
    townhall cityhall villagehall townoffice townoffices cityoffices staff staffdirectory directory directories
    departmentdirectory phonedirectory officials electedofficials boards boardscommissions boardsandcommissions boardsandcommittees
    committees commissions citycouncil towncouncil council meetings meeting meetingschedule meetingsagendas agendas agenda minutes
    agendasminutes agendasandminutes agendaandminutes meetingagendas meetingminutes agendacenter meetingsandagendas publicmeetings
    calendar calendars calendarofevents events hours officehours hoursandlocation hoursandlocations location locations locationandhours directions
    howdoi howdoicontact faq faqs help i want to iwantto forms report reportaconcern reportaproblem reportanissue requests
    paymybill payabill paybills paybill payonline onlinebillpay billpay payments permits records publicrecords foia news
    division divisions administration clerksoffice townclerk cityclerk watersewer waterandsewer waterdepartment sewer utilities portal section category
    schools school district schoolboard boardofeducation boardmeetings about-us staffcontacts emergency connect connectwithus`),
]);

const squeeze = (text: string): string => plainText(text).replace(/[^a-z0-9]+/g, '');

/** The unit's name as one word, with and without its kind, and its initials: "townoffixture", "tof". */
function unitSlugs(unit: UnitWords): string[] {
  if (unit.core.length === 0) {
    return [];
  }
  const initials = unit.names
    .filter((name) => name.length > unit.core.length)
    .map((name) => name.map((word) => word.charAt(0)).join(''))
    .filter((letters) => letters.length >= 3);
  return [...new Set([...unit.names.map((name) => name.join('')), ...initials])].toSorted(
    (a, b) => b.length - a.length,
  );
}

/** `slug`, and `slug` without the unit's name at either end. */
function* ownForms(slug: string, unit: UnitWords, state: string | null): Generator<string> {
  yield slug;
  for (const name of unitSlugs(unit)) {
    for (const own of state === null ? [name] : [`${name}${state.toLowerCase()}`, name]) {
      if (slug.startsWith(own)) {
        yield slug.slice(own.length);
      }
      if (slug.endsWith(own)) {
        yield slug.slice(0, -own.length);
      }
    }
  }
}

/** Official DC Advisory Neighborhood Commission single-member district seat mailbox (`1a01@anc.dc.gov`). */
const DC_ANC_SEAT_LOCAL = /^[1-8][a-g](?:0[1-9]|10)$/;

function isDcAncSeatMailbox(local: string, domain: string, state: string | null): boolean {
  return state?.toUpperCase() === 'DC' && domain === 'anc.dc.gov' && DC_ANC_SEAT_LOCAL.test(local);
}

/** The local part of an official mailbox without its marks and the unit's name; null when it is none. */
export function mailboxRole(value: string, host: HostUnit, unit: UnitWords): string | null {
  const parts = /^([a-z0-9]+(?:[._-][a-z0-9]+)*)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/.exec(
    value.toLowerCase(),
  );
  if (parts === null) {
    return null;
  }
  const local = parts[1] ?? '';
  const domain = parts[2] ?? '';
  if (isDcAncSeatMailbox(local, domain, host.state)) {
    return '';
  }
  if (!isOwnDomain(domain, host)) {
    return null;
  }
  for (const form of ownForms(squeeze(local), unit, host.state)) {
    // "highwaydept@" is the highway desk's.
    const desk = [form, form.replace(/(?:dept|department|office)$/, '')].find((name) =>
      MAILBOX_NAMES.has(name),
    );
    if (desk !== undefined) {
      return desk;
    }
  }
  // The unit's name alone is its general mailbox: "townoffixture@".
  return unitSlugs(unit).includes(squeeze(local)) ? '' : null;
}

const words = (segment: string): string =>
  squeeze(segment.replace(/\.(?:html?|php|aspx?|cfm|jsp)$/i, ''));

function isPageName(segment: string, unit: UnitWords, state: string | null): boolean {
  for (const form of ownForms(words(segment), unit, state)) {
    if (form === '' || PAGE_NAMES.has(form)) {
      return true;
    }
  }
  return false;
}

/** True for the part of an address that says which numbered page it is: "id=12". */
const isNumbered = ([name, id]: readonly [string, string]): boolean =>
  /^(?:id|page_?id|pid|cid|nid|did|eid)$/i.test(name) && /^\d{1,6}$/.test(id);

const segmentsOf = (path: string): string[] => path.split('/').filter((segment) => segment !== '');

/**
 * A page whose address is made of known words alone, without what stands behind `?` or `#`; null when a
 * part of it is on no list and could be a person's name or a number of theirs.
 */
function knownPage(url: URL, host: HostUnit, unit: UnitWords): string | null {
  if (/%/.test(url.pathname) || url.search !== '') {
    return null;
  }
  const { below, path } = siteBegin(url, host);
  const isKnown = (segment: string): boolean => isPageName(segment, unit, host.state);
  // A site that lies below a path of a shared host keeps that path, which is on file as its own.
  const own = segmentsOf(path);
  const segments = segmentsOf(url.pathname);
  const numbers = segments.filter((segment) => /^\d+$/.test(segment));
  return numbers.length <= 1 &&
    numbers.every((segment) => segment.length <= 6) &&
    below.every((label) => /^www\d?$/.test(label) || isKnown(label)) &&
    segments.every(
      (segment, at) => /^\d+$/.test(segment) || own[at] === segment || isKnown(segment),
    )
    ? `https://${url.hostname}${url.pathname}`
    : null;
}

/** A page of the unit's own site in one form, or null when a part of its address is on no list. */
export function pageText(value: string, host: HostUnit, unit: UnitWords): string | null {
  const url = plainUrl(value);
  if (url === null || !isOwnPage(url, host)) {
    return null;
  }
  const fragment = url.hash.slice(1);
  return fragment === '' || isPageName(fragment, unit, host.state)
    ? knownPage(url, host, unit)
    : null;
}

/** The page a source is shown as: itself when its address says nothing of anybody, else its site's first page. */
export function sourcePage(
  url: URL,
  host: HostUnit,
  unit: UnitWords,
): { page: string; isKnown: boolean } {
  const page = knownPage(url, host, unit);
  return { page: page ?? siteBegin(url, host).front, isKnown: page !== null };
}

const PLATFORMS: ReadonlyMap<string, string> = new Map([
  ['facebook.com', 'www.facebook.com'],
  ['fb.com', 'www.facebook.com'],
  ['instagram.com', 'www.instagram.com'],
  ['x.com', 'x.com'],
  ['twitter.com', 'x.com'],
  ['youtube.com', 'www.youtube.com'],
  ['linkedin.com', 'www.linkedin.com'],
]);
/** What may stand beside the unit's name in its account; nothing one person or a group of residents uses. */
const HANDLE_WORDS =
  /^(?:the(?=town|city|village|borough|county|township)|townof|cityof|villageof|boroughof|countyof|townshipof|town|city|village|borough|county|township|twp|parish|government|govt|gov|official|police|pd|fire|fd|rescue|ems|department|dept|library|public|parks|park|and|recreation|rec|works|utilities|water|schools|school|district|hall|emergency|management|airport|transit|museum)*$/;

/** An account of the unit in one form, or null when its name is not made of the unit's own. */
export function accountText(value: string, unit: UnitWords, state: string | null): string | null {
  const url = plainUrl(value);
  const host = url === null ? undefined : PLATFORMS.get(url.hostname.replace(/^(?:www|m)\./, ''));
  if (url === null || host === undefined || url.hash !== '' || unit.core.length === 0) {
    return null;
  }
  const segments = url.pathname.split('/').filter((segment) => segment !== '');
  if (host.includes('youtube') && /^(?:c|user)$/.test(segments[0] ?? '') && segments.length === 2) {
    segments.shift();
  }
  if (host.includes('linkedin') && segments.shift() !== 'company') {
    return null;
  }
  const handle = (segments[0] ?? '').replace(/^@/, '');
  if (
    segments.length !== 1 ||
    !/^[a-z0-9._-]+$/i.test(handle) ||
    (host.includes('youtube') &&
      !url.pathname.includes('@') &&
      !/^\/(?:c|user)\//.test(url.pathname))
  ) {
    return null;
  }
  const squeezed = squeeze(handle);
  const core = unit.core.join('');
  const at = squeezed.indexOf(core);
  if (at === -1) {
    return null;
  }
  const code = (state ?? '').toLowerCase();
  const name = (STATE_NAMES[state ?? ''] ?? '').replaceAll(' ', '');
  const before = squeezed.slice(0, at);
  const after = squeezed.slice(at + core.length);
  const isOwn = (rest: string): boolean =>
    HANDLE_WORDS.test(rest) ||
    [code, name].some(
      (own) =>
        own !== '' &&
        ((rest.startsWith(own) && HANDLE_WORDS.test(rest.slice(own.length))) ||
          (rest.endsWith(own) && HANDLE_WORDS.test(rest.slice(0, -own.length)))),
    );
  return isOwn(before) && isOwn(after)
    ? `https://${host}${url.pathname.replace(/\/+$/, '')}`
    : null;
}

/** A link as takedowns compare it: no `www.` or `m.`, no query, no case, no last slash. */
export function linkKey(value: string): string {
  const url = plainUrl(value);
  if (url === null) {
    return value.trim().toLowerCase();
  }
  const host = url.hostname
    .replace(/^(?:www\d?|m)\./, '')
    .replace(/^twitter\.com$/, 'x.com')
    .replace(/^fb\.com$/, 'facebook.com');
  // Only a number tells two pages of one path apart.
  const id = [...url.searchParams].find(isNumbered)?.[1];
  return `${host}${url.pathname.toLowerCase().replace(/\/+$/, '')}${id === undefined ? '' : `?${id}`}`;
}

/** Parts of an address that say nothing of which page it is. */
const FILLER = /^(?:index|default|home|main|en|us|enus|welcome|pages?|node|sites?|public|section)$/;

/**
 * A page or an account as takedowns compare it: "/contact", "/contact-us", "/contact.html" and
 * "/index.php/contact" are one page, and one account is the same with and without its dots.
 */
export function linkTakedownKey(value: string): string {
  const url = plainUrl(value);
  if (url === null) {
    return value.trim().toLowerCase();
  }
  const host = (linkKey(value).split(/[/?]/)[0] ?? '').replace(/^web\.facebook\./, 'facebook.');
  const isAccount = PLATFORMS.has(host);
  const names = segmentsOf(url.pathname)
    .map(words)
    .filter((name) => (isAccount ? !/^(?:c|user|company)$/.test(name) : !FILLER.test(name)))
    .map((name) =>
      isAccount ? name : name.replace(/(?<=.{3})(?:us|info|information|form|page|s)$/, ''),
    );
  return [host, ...names].join('/');
}

/** Folders whose pages are about one person each. */
const PEOPLE_FOLDER =
  /^(?:staff|staffdirectory|directory|people|person|bio|bios|profile|profiles|officials|electedofficials|council|members|team|employees)$/;

/** True for a source page about one person: "/staff/marina-wells". */
export function isPersonPage(url: URL, unit: UnitWords, state: string | null): boolean {
  const segments = url.pathname.split('/').filter((segment) => segment !== '');
  return segments.some(
    (segment, at) =>
      PEOPLE_FOLDER.test(words(segments[at - 1] ?? '')) &&
      !/^\d+$/.test(segment) &&
      !isPageName(segment, unit, state),
  );
}
