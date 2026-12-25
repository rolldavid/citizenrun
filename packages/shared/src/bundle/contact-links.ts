import { STATE_NAMES, isCampaign, isOfficialSlug, namesUnit } from './contact-words.ts';
import type { WebUnit } from './contact-words.ts';
import { EMAIL } from './personal-data.ts';

// The mailboxes and links of an official contact point (B-contact_points, D-1125): whose host they
// are on, and whether their own words are official ones.

/**
 * Hosts that belong to nobody's office: mail providers, home internet providers, and services that
 * give anybody a page. Neither is ever a unit's own host, whatever its website on file is.
 */
export const SHARED_HOSTS: ReadonlySet<string> = new Set(
  `aim.com ameritech.net aol.com arvig.net atlanticbb.net att.net bektel.com bellsouth.net bresnan.net
  cableone.net centurylink.net centurytel.net charter.net comcast.net consolidated.net cox.net
  duck.com earthlink.net email.com embarqmail.com epix.net excite.com fairpoint.net fastmail.com
  fastmail.fm frontier.com frontier.net frontiernet.net gci.net gmail.com gmx.com gmx.net gmx.us
  googlemail.com gwi.net hbci.com hey.com hotmail.co.uk hotmail.com hughes.net icloud.com inbox.com
  juno.com live.com localnet.com lycos.com mac.com mail.com mail.ru mchsi.com me.com mediacombb.net
  metrocast.net midco.net msn.com myfairpoint.net ncn.net nemont.net netscape.net netzero.com
  netzero.net optimum.net optonline.net outlook.com pacbell.net peoplepc.com pm.me prodigy.net
  proton.me protonmail.com ptd.net q.com qwest.net rcn.com roadrunner.com rocketmail.com rr.com
  rushmore.com sbcglobal.net snet.net sover.net sparklight.net spectrum.net srt.com starband.net
  suddenlink.net swbell.net tds.net tidewater.net together.net tuta.io tutanota.com twc.com usa.net
  verizon.net viasat.com wcta.net wildblue.net windstream.net xmission.com yahoo.co.uk yahoo.com
  ymail.com zoho.com zoominternet.net
  angelfire.com blogspot.com facebook.com geocities.com github.io godaddysites.com google.com
  homestead.com instagram.com jimdo.com linkedin.com linktr.ee nextdoor.com squarespace.com
  tripod.com tumblr.com twitter.com webs.com weebly.com wixsite.com wordpress.com x.com
  yolasite.com youtube.com`
    .trim()
    .split(/\s+/),
);

/** True for a shared host or a name below one. */
export function isSharedHost(host: string): boolean {
  const labels = host.toLowerCase().split('.');
  return labels.some((_, at) => SHARED_HOSTS.has(labels.slice(at).join('.')));
}

/** The unit a mailbox or link is read for. */
export type LinkUnit = WebUnit & {
  /** The host of its website on file, without `www.`; null for none or a shared one. */
  readonly host: string | null;
  readonly isSchool: boolean;
};

/** The host of a website when it is the unit's own; null for none, or for a page on a shared host. */
export function ownHost(website: string | null): string | null {
  if (website === null) {
    return null;
  }
  let host: string;
  try {
    host = new URL(website).hostname.toLowerCase().replace(/^www\d?\./, '');
  } catch {
    return null;
  }
  return !host.includes('.') || isSharedHost(host) ? null : host;
}

/** The host itself, and the one above it when that has the unit's name: `cityhall.fixture.org`. */
function ownHosts(unit: LinkUnit): string[] {
  if (unit.host === null) {
    return [];
  }
  const [first = '', ...above] = unit.host.split('.');
  const parent = above.join('.');
  const plain = isOfficialSlug(first, { core: [], states: [] }, false);
  return above.length >= 2 &&
    plain &&
    unit.core.length > 0 &&
    namesUnit(parent, unit) &&
    !isSharedHost(parent)
    ? [unit.host, parent]
    : [unit.host];
}

/** The names a state gives to its governments and schools: `ci.fixture.nc.us`, `fixture.k12.nc.us`. */
const STATE_US = new RegExp(
  `(?:^|\\.)(?:(?:ci|co|town|city|vil|village|twp|township|borough|boro|county|parish|k12|state|lib|cc|tec|dst|cog)(?:\\.[a-z0-9-]+)?|(?:ci|co|town|city|vil|village|twp|township|borough|county|parish)\\.[a-z0-9-]+)\\.(?:${Object.keys(
    STATE_NAMES,
  )
    .join('|')
    .toLowerCase()})\\.us$`,
);

/** True when a host is the unit's own, or one that only governments (or schools, for a school) get. */
export function isOfficialHost(host: string, unit: LinkUnit): boolean {
  const name = host.toLowerCase();
  return (
    ownHosts(unit).some((own) => name === own || name.endsWith(`.${own}`)) ||
    name.endsWith('.gov') ||
    (STATE_US.test(name) && !name.includes('pvt.k12.')) ||
    (unit.isSchool && name.endsWith('.edu'))
  );
}

const isGovernmentHost = (host: string): boolean => host.endsWith('.gov');

const FILE = /\.(?:aspx?|html?|php|jsp|cfm)$/i;
const DAY = /^\d{4}-\d{2}(?:-\d{2})?$/;
/** The names of what a page is asked for; a value beside them is still read. */
const ASKED =
  /^(?:id|[a-z]{0,8}id|date|day|month|year|type|view|page|tab|section|dept|department|cat|category|lang|q|src|format)$/i;

/** True when a path, a question and a fragment hold official words, the unit's name and numbers alone. */
function isOfficialPath(url: URL, unit: LinkUnit): boolean {
  const slug = (part: string): boolean =>
    part === '' || DAY.test(part) || isOfficialSlug(part.replace(FILE, ''), unit, false);
  let parts: string[];
  try {
    parts = [...url.pathname.split('/'), url.hash.slice(1)].map(decodeURIComponent);
  } catch {
    return false;
  }
  return (
    parts.every(slug) &&
    [...url.searchParams].every(([key, value]) => ASKED.test(key) && slug(value))
  );
}

/** True for the host or one below it that says no more than official words, the unit's name or a server's. */
function isServiceHost(host: string, service: string, unit: LinkUnit): boolean {
  if (host === service) {
    return true;
  }
  return (
    host.endsWith(`.${service}`) &&
    host
      .slice(0, -service.length - 1)
      .split('.')
      .every(
        (label) =>
          /^(?:www|go|app|pub|us\d{2}web)$/.test(label) || isOfficialSlug(label, unit, true),
      )
  );
}

/** Services whose addresses are made of ids they give out: the path, and what may be asked beside it. */
const ID_SERVICES: readonly (readonly [host: string, path: RegExp, asked: RegExp])[] = [
  ['zoom.us', /^\/(?:j|s|w|meeting\/register|webinar\/register)\/[\w-]+$/, /^(?:pwd|tk)$/],
  ['zoomgov.com', /^\/(?:j|s|w|meeting\/register|webinar\/register)\/[\w-]+$/, /^(?:pwd|tk)$/],
  [
    'teams.microsoft.com',
    /^\/(?:l\/meetup-join\/19(?::|%3a)meeting[\w%@.-]*(?:\/\d+)?|meet\/\d+)$/i,
    /^(?:context|p)$/,
  ],
  ['meet.google.com', /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/, /^$/],
  ['webex.com', /^\/[\w-]+\/j\.php$/, /^MTID$/],
  ['meet.goto.com', /^\/\d{9}$/, /^$/],
  ['youtube.com', /^\/watch$/, /^v$/],
  ['youtube.com', /^\/(?:live|embed)\/[\w-]{11}$/, /^$/],
  ['forms.gle', /^\/(?=[A-Z0-9]*[a-z])(?=[a-z0-9]*[A-Z])[A-Za-z0-9]{17}$/, /^$/],
  ['docs.google.com', /^\/forms\/d\/(?:e\/)?[\w-]{25,80}\/viewform$/, /^usp$/],
  ['forms.office.com', /^\/(?:r|g\/pages|pages)\/[\w.]+$/, /^id$/i],
];

/** Meeting and form services that give each government its own part of the site. */
const PATH_SERVICES: readonly string[] = [
  'boarddocs.com',
  'civicclerk.com',
  'civicweb.net',
  'diligent.community',
  'escribemeetings.com',
  'granicus.com',
  'iqm2.com',
  'legistar.com',
  'municodemeetings.com',
  'novusagenda.com',
  'primegov.com',
  'seamlessdocs.com',
  'swagit.com',
  'youtube.com',
];

function isServiceLink(url: URL, unit: LinkUnit): boolean {
  const host = url.hostname.replace(/^www\./, '');
  const byId = ID_SERVICES.some(
    ([service, path, asked]) =>
      isServiceHost(host, service, unit) &&
      path.test(url.pathname) &&
      url.hash === '' &&
      [...url.searchParams.keys()].every((key) => asked.test(key)),
  );
  // Before the path is read for words: an id here is one the service gave.
  if (byId) {
    return true;
  }
  return PATH_SERVICES.some((service) => {
    if (!isServiceHost(host, service, unit)) {
      return false;
    }
    // Somewhere in the address the unit is named, or it could be anybody's.
    const place = `${host.slice(0, -service.length)} ${decodeURI(url.pathname)}`;
    return namesUnit(place, unit) && isOfficialPath(withoutFileParts(url), unit);
  });
}

/** Without the fixed parts such services use: `/Board.nsf/Public`, `/@name`. */
function withoutFileParts(url: URL): URL {
  const plain = new URL(url);
  plain.pathname = url.pathname
    .replace(/\/Board\.nsf(?=\/|$)/i, '/board')
    .replace(/^\/(?:nc|[a-z]{2})(?=\/)/, '')
    .replace(/^\/@/, '/');
  return plain;
}

/** Where a social service keeps the handle in its address. */
const HANDLES: readonly (readonly [host: string, path: RegExp])[] = [
  ['facebook.com', /^\/(?:pages\/|pg\/|p\/|groups\/)?([^/]+?)(?:-\d{8,})?(?:\/\d{6,})?\/?$/],
  ['instagram.com', /^\/([\w.]+)\/?$/],
  ['x.com', /^\/(\w+)\/?$/],
  ['twitter.com', /^\/(\w+)\/?$/],
  ['threads.net', /^\/@([\w.]+)\/?$/],
  ['tiktok.com', /^\/@([\w.]+)\/?$/],
  ['youtube.com', /^\/(?:@|user\/|c\/)([\w.-]+)(?:\/(?:streams|videos|live|featured))?\/?$/],
  ['linkedin.com', /^\/(?:company|school|showcase)\/([\w-]+)\/?$/],
  ['nextdoor.com', /^\/agency-detail\/[a-z]{2}\/[\w-]+\/([\w-]+)\/?$/],
  ['bsky.app', /^\/profile\/([\w.-]+)\/?$/],
];

export type LinkProblem =
  'campaign' | 'contact_in_text' | 'host_not_official' | 'words_not_official';

/** What is wrong with a safe https link of a contact page, a meeting or an account; null for nothing. */
export function linkProblem(
  value: string,
  kind: 'social_account' | 'meeting_link' | 'contact_page',
  unit: LinkUnit,
): LinkProblem | null {
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  const text = decoded(value);
  if (isCampaign(isGovernmentHost(host) ? text.slice(text.indexOf(host) + host.length) : text)) {
    return 'campaign';
  }
  if (EMAIL.test(text) && !/teams\.microsoft\.com$/.test(host)) {
    return 'contact_in_text';
  }
  if (kind !== 'social_account' && isOfficialHost(host, unit)) {
    return isOfficialPath(url, unit) ? null : 'words_not_official';
  }
  const social = HANDLES.find(([service]) => isBelow(host, service));
  if (social !== undefined) {
    const handle =
      url.search === '' && url.hash === '' ? social[1].exec(url.pathname)?.[1] : undefined;
    if (
      handle !== undefined &&
      isOfficialSlug(handle, unit, true) &&
      namesUnit(handle, unit) &&
      !/(?:19|20)\d{2}/.test(handle)
    ) {
      return null;
    }
    if (kind === 'social_account' || !isServiceLink(url, unit)) {
      return 'words_not_official';
    }
    return null;
  }
  if (kind === 'social_account') {
    return 'host_not_official';
  }
  return isServiceLink(url, unit) ? null : 'host_not_official';
}

const isBelow = (host: string, service: string): boolean =>
  host === service || host.replace(/^(?:www|m|web)\./, '') === service;

function decoded(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

/** True when an address holds a mailbox. */
export function holdsMailbox(value: string): boolean {
  return EMAIL.test(decoded(value));
}

const MAILBOX = /^([a-z0-9._%+-]+)@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i;

export type MailboxProblem =
  'mailbox_not_valid' | 'free_mailbox' | 'host_not_official' | 'campaign' | 'words_not_official';

/** What is wrong with a mailbox; null for one of an office at an official host. */
export function mailboxProblem(value: string, unit: LinkUnit): MailboxProblem | null {
  const [, name = '', host = ''] = MAILBOX.exec(value) ?? [];
  if (name === '') {
    return 'mailbox_not_valid';
  }
  if (isSharedHost(host)) {
    return 'free_mailbox';
  }
  if (isCampaign(isGovernmentHost(host.toLowerCase()) ? name : value)) {
    return 'campaign';
  }
  if (!isOfficialHost(host, unit)) {
    return 'host_not_official';
  }
  return !name.includes('%') && isOfficialSlug(name, unit, true) ? null : 'words_not_official';
}
