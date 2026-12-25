// Extracts official-office contact points from already-stored unit home page HTML with zero
// additional HTTP requests. Reads the footer before page body text for office telephone numbers
// to avoid vendor or contractor phone numbers, restricts office mailboxes to the site's own host
// (excluding police, utility, webmaster, and consumer free-mail domains), and guards against
// hijacked or parked domains.
import { SafeUrlSchema } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { PhoneObservation } from '../contacts/confirm.ts';
import {
  emailDomainOf,
  formatUsPhone,
  isFreeMailDomain,
  normaliseUsPhone,
  validateContactPoint,
} from '../contacts/schema.ts';
import type { ContactPoint } from '../contacts/schema.ts';

export const UNIT_HOMEPAGE_SOURCE_ID = 'unit-homepage';

const UNIT_KIND_WORDS = '(city|town|village|borough|county|township|parish)';

/** Side-department and non-main-office words excluded from general contact links and mailboxes. */
const SIDE_LINK_OR_MAILBOX =
  /police|fire|utilit|billing|webmaster|jobs?|parks?|news|media|legislator|congress|tourism|student|health|tip|safety|hotline|careers?|vendor|complain|ucc|investment/i;

/** Additional local-part mailbox prefixes that are system or non-public-office addresses. */
const SYSTEM_MAILBOX_LOCAL =
  /^(?:webmaster|postmaster|hostmaster|abuse|noreply|no-reply|donotreply|do-not-reply|privacy|dmca|security|accessibility|ada|support|helpdesk|it|itsupport|hr|jobs|careers|billing|utilities|utility|water|sewer|police|fire|dispatch|tips?|press|media)$/i;

/** Recognized public meeting portal hosts and paths. */
const MEETING_VENDOR_URL =
  /legistar\.com|civicclerk|primegov|boarddocs|novusagenda|civicweb\.net|iqm2|granicus|municodemeetings|agendacenter|boardbook|onboardgov|escribemeetings|simbli|diligent|agendaquick|swagit/i;

/** Signals that a domain was parked or hijacked away from the government unit. */
const HIJACK_PATTERN =
  /casino|slot gacor|togel|\btoto\b|judi|sbobet|domain (?:is )?for sale|buy this domain|holding page|hugedomains|empty kinsta/i;

/** Context words immediately preceding a phone number that mark it as fax, emergency, or vendor. */
const NON_OFFICE_PHONE_CONTEXT =
  /\b(?:fax|facsimile|f:|tty|tdd|emergency|non-emergency|911|police|sheriff|fire\s+dept|fire\s+department|dispatch|hotline|tip\s+line|powered\s+by|website\s+by|designed\s+by|developed\s+by|built\s+by|civicplus|revize|granicus|municode|govoffice|webmaster|support)\b/i;

/** Context words immediately preceding hours that belong to a non-office facility. */
const NON_OFFICE_HOURS_CONTEXT =
  /\b(?:police|library|park|pool|aquatic|landfill|transfer\s+station|museum|golf|recycling|animal\s+shelter|senior\s+center|recreation\s+center|dump)\b/i;

const CONTACT_ANCHOR_TEXT =
  /^(?:contact(?:\s+(?:us|information|form|the\s+.{3,30}|.{3,30}))?|get\s+in\s+touch)$/i;
const CONTACT_PATH = /\/contact[-_]?(?:us)?(?:\.\w+)?\/?$/i;
const MEETINGS_TEXT_OR_PATH = /\b(?:agendas?|minutes|meetings?)\b/i;

const PHONE_CANDIDATE = /(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]{1,3}\d{3}[\s.-]\d{4}\b/g;
const EMAIL_CANDIDATE = /\b[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+\b/gi;

const FACEBOOK_PATH = /^\/(?:profile\.php|(?!sharer|share|plugins|tr$|dialog)[\w.-]+)(?:\/|$)/i;

const OTHER_SOCIAL_PATTERNS: Readonly<Record<Exclude<SocialPlatform, 'facebook'>, RegExp>> = {
  x: /^https?:\/\/(?:www\.)?(?:twitter|x)\.com\/(?!share|intent|home)\w+/i,
  instagram: /^https?:\/\/(?:www\.)?instagram\.com\/[\w.-]+/i,
  youtube: /^https?:\/\/(?:www\.)?youtube\.com\/(?:@|c\/|channel\/|user\/)[\w-]+/i,
  linkedin: /^https?:\/\/(?:www\.)?linkedin\.com\/company\/[\w-]+/i,
  nextdoor: /^https?:\/\/(?:www\.)?nextdoor\.com\/agency[\w-/]*/i,
};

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
];

const DAY_TOKEN =
  '(?:Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:r(?:s(?:day)?)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?|M)';
const TIME_TOKEN = '(?:1[0-2]|0?[1-9])(?::[0-5]\\d)?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)';
const HOURS_PATTERN = new RegExp(
  `(?:(?:Office|City\\s+Hall|Town\\s+Hall|Village\\s+Hall|County\\s+Office|Business|Regular|Hall|District)\\s+Hours\\s*:?\\s*)?` +
    `\\b(${DAY_TOKEN}(?:\\s*(?:-|–|—|to|through|thru|&|and|,)\\s*${DAY_TOKEN})*` +
    `[,:\\s]+${TIME_TOKEN}\\s*(?:-|–|—|to|through|thru)\\s*${TIME_TOKEN})`,
  'gi',
);

export type SocialPlatform = 'facebook' | 'x' | 'instagram' | 'youtube' | 'linkedin' | 'nextdoor';

export type UnitHomePageInput = {
  readonly html: string;
  readonly pageUrl: string;
  readonly ownerKey: string;
  readonly unitName: string;
  readonly checkedAt: string;
  readonly zip5?: string | null;
  readonly sourceId?: string;
};

export type UnitHomePageExtraction = {
  readonly hijacked: boolean;
  readonly namesUnit: boolean;
  readonly phone: string | null;
  readonly phoneSource: 'footer' | 'body' | null;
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
  return hostname.toLowerCase().replace(/^www\./, '');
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

function toSafeHttpsUrl(url: URL): string | null {
  const href =
    url.protocol === 'http:' ? `https://${url.host}${url.pathname}${url.search}` : url.href;
  return SafeUrlSchema.safeParse(href).success ? href : null;
}

function normaliseFacebookUrl(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  if (host !== 'facebook.com' && !host.endsWith('.facebook.com')) return null;
  if (!FACEBOOK_PATH.test(url.pathname)) return null;
  if (url.pathname.toLowerCase() === '/profile.php') {
    const id = url.searchParams.get('id');
    if (id === null || !/^\d+$/.test(id)) return null;
    return `https://www.facebook.com/profile.php?id=${id}`;
  }
  const cleanPath = url.pathname.replace(/\/+$/, '');
  const candidate = `https://www.facebook.com${cleanPath}`;
  return SafeUrlSchema.safeParse(candidate).success ? candidate : null;
}

function mailboxPriority(email: string): number {
  const local = email.slice(0, email.indexOf('@')).toLowerCase();
  const idx = PREFERRED_MAILBOX_LOCALS.indexOf(local);
  return idx === -1 ? PREFERRED_MAILBOX_LOCALS.length : idx;
}

function isAllowedOfficeMailbox(email: string, siteHost: string, contextText: string): boolean {
  const clean = email.trim().toLowerCase();
  const at = clean.indexOf('@');
  if (at <= 0) return false;
  const local = clean.slice(0, at);
  const domain = emailDomainOf(clean);
  if (domain === null) return false;
  if (isFreeMailDomain(domain)) return false;
  if (!hostMatchesSite(domain, siteHost)) return false;
  if (SYSTEM_MAILBOX_LOCAL.test(local)) return false;
  if (SIDE_LINK_OR_MAILBOX.test(local) || SIDE_LINK_OR_MAILBOX.test(contextText)) return false;
  return true;
}

function blockAwareText(
  $: ReturnType<typeof load>,
  scope: ReturnType<ReturnType<typeof load>>,
): string {
  const clone = scope.clone();
  clone
    .find(
      'p, div, li, tr, br, h1, h2, h3, h4, h5, h6, section, article, aside, header, footer, dd, dt',
    )
    .after('\n');
  return clone
    .text()
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n+ */g, '\n')
    .trim();
}

function extractPhoneFromScope(
  $: ReturnType<typeof load>,
  scope: ReturnType<ReturnType<typeof load>>,
): { readonly phone: string; readonly quote: string } | null {
  // 1. Check explicit tel: links in scope first.
  const telLinks = scope.find('a[href^="tel:"], a[href^="TEL:"]');
  for (let i = 0; i < telLinks.length; i += 1) {
    const el = telLinks.eq(i);
    const href = el.attr('href') ?? '';
    const rawNumber = href.replace(/^tel:/i, '').trim();
    const labelText = collapseSpaces(
      `${el.attr('aria-label') ?? ''} ${el.text()} ${el.parent().text().slice(0, 80)}`,
    );
    if (NON_OFFICE_PHONE_CONTEXT.test(labelText)) continue;
    const normalized = normaliseUsPhone(rawNumber);
    if (normalized !== null) {
      const formatted = formatUsPhone(normalized);
      return { phone: formatted, quote: collapseSpaces(el.text()) || formatted };
    }
  }

  // 2. Scan visible text block-by-block so a vendor or fax line never poisons the next block.
  const scopeText = blockAwareText($, scope);
  PHONE_CANDIDATE.lastIndex = 0;
  let match: RegExpExecArray | null = PHONE_CANDIDATE.exec(scopeText);
  while (match !== null) {
    const raw = match[0];
    const lineStart = scopeText.lastIndexOf('\n', match.index) + 1;
    const lineEndRaw = scopeText.indexOf('\n', match.index + raw.length);
    const lineEnd = lineEndRaw === -1 ? scopeText.length : lineEndRaw;
    const before = scopeText.slice(Math.max(lineStart, match.index - 45), match.index);
    const after = scopeText.slice(
      match.index + raw.length,
      Math.min(lineEnd, match.index + raw.length + 25),
    );
    if (!NON_OFFICE_PHONE_CONTEXT.test(before) && !/^\s*\(?\s*fax\b/i.test(after)) {
      const normalized = normaliseUsPhone(raw);
      if (normalized !== null) {
        const formatted = formatUsPhone(normalized);
        const snippet = collapseSpaces(
          scopeText.slice(
            Math.max(lineStart, match.index - 20),
            Math.min(lineEnd, match.index + raw.length + 20),
          ),
        );
        return { phone: formatted, quote: snippet || formatted };
      }
    }
    match = PHONE_CANDIDATE.exec(scopeText);
  }
  return null;
}

function extractHoursFromText(text: string): string | null {
  HOURS_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null = HOURS_PATTERN.exec(text);
  while (match !== null) {
    const before = text.slice(Math.max(0, match.index - 40), match.index);
    if (!NON_OFFICE_HOURS_CONTEXT.test(before)) {
      const extracted = collapseSpaces(match[1] ?? match[0]);
      if (extracted.length >= 10 && extracted.length <= 200) {
        return extracted;
      }
    }
    match = HOURS_PATTERN.exec(text);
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
  const canonicalSourceUrl = toSafeHttpsUrl(baseUrl) ?? input.pageUrl;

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

  // 1. Phone: read <footer> (and contentinfo landmark) first to avoid vendor numbers in body.
  const footer = $('footer, [role="contentinfo"]');
  let phoneHit: { readonly phone: string; readonly quote: string } | null = null;
  let phoneSource: 'footer' | 'body' | null = null;
  if (footer.length > 0) {
    phoneHit = extractPhoneFromScope($, footer);
    if (phoneHit !== null) phoneSource = 'footer';
  }
  if (phoneHit === null) {
    phoneHit = extractPhoneFromScope($, $('body').length > 0 ? $('body') : $.root());
    if (phoneHit !== null) phoneSource = 'body';
  }

  // 2. Collect links once for contact page, meetings portal, social links, and mailto mailboxes.
  const contactCandidates: string[] = [];
  const vendorMeetingLinks: string[] = [];
  const sameHostMeetingLinks: string[] = [];
  const socialLinks: Partial<Record<SocialPlatform, string>> = {};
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
        isAllowedOfficeMailbox(rawEmail, siteHost, anchorText)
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
    const safeUrl = toSafeHttpsUrl(resolved);
    if (safeUrl === null) return;

    const isSameHost = hostMatchesSite(resolved.hostname, siteHost);

    // Contact page URL (same host, matches contact text or path, skips side departments).
    if (
      isSameHost &&
      (CONTACT_ANCHOR_TEXT.test(anchorText) || CONTACT_PATH.test(resolved.pathname)) &&
      !SIDE_LINK_OR_MAILBOX.test(`${anchorText} ${resolved.pathname}`)
    ) {
      contactCandidates.push(safeUrl);
    }

    // Meetings link: prefer known meeting portal vendors, else same-host agendas/minutes/meetings.
    if (MEETING_VENDOR_URL.test(safeUrl) && !SIDE_LINK_OR_MAILBOX.test(anchorText)) {
      vendorMeetingLinks.push(safeUrl);
    } else if (
      isSameHost &&
      (MEETINGS_TEXT_OR_PATH.test(anchorText) || MEETINGS_TEXT_OR_PATH.test(resolved.pathname)) &&
      !SIDE_LINK_OR_MAILBOX.test(`${anchorText} ${resolved.pathname}`)
    ) {
      sameHostMeetingLinks.push(safeUrl);
    }

    // Social accounts (official Facebook page + secondary social profiles).
    if (socialLinks.facebook === undefined) {
      const fb = normaliseFacebookUrl(resolved);
      if (fb !== null) socialLinks.facebook = fb;
    }
    for (const [platform, pattern] of Object.entries(OTHER_SOCIAL_PATTERNS) as [
      Exclude<SocialPlatform, 'facebook'>,
      RegExp,
    ][]) {
      if (socialLinks[platform] === undefined && pattern.test(safeUrl)) {
        socialLinks[platform] = safeUrl;
      }
    }
  });

  // Fallback for office mailbox in visible text on the site's own domain (footer first, then body).
  if (mailboxCandidates.length === 0) {
    const scopes = footer.length > 0 ? [collapseSpaces(footer.text()), visibleText] : [visibleText];
    for (const scopeText of scopes) {
      let foundInScope = false;
      EMAIL_CANDIDATE.lastIndex = 0;
      let m: RegExpExecArray | null = EMAIL_CANDIDATE.exec(scopeText);
      while (m !== null) {
        const email = m[0].toLowerCase();
        const context = scopeText.slice(Math.max(0, m.index - 35), m.index + email.length + 25);
        if (!seenMailboxes.has(email) && isAllowedOfficeMailbox(email, siteHost, context)) {
          seenMailboxes.add(email);
          mailboxCandidates.push({ email, quote: collapseSpaces(context) });
          foundInScope = true;
        }
        m = EMAIL_CANDIDATE.exec(scopeText);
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
  const meetingsUrl = vendorMeetingLinks[0] ?? sameHostMeetingLinks[0] ?? null;
  const facebookUrl = socialLinks.facebook ?? null;
  const bestMailbox = mailboxCandidates[0] ?? null;

  // 3. Office hours: check footer first, then full visible text.
  const officeHours =
    (footer.length > 0 ? extractHoursFromText(collapseSpaces(footer.text())) : null) ??
    extractHoursFromText(visibleText);

  const contactPoints: ContactPoint[] = [];
  const pushValid = (point: ContactPoint): void => {
    const checked = validateContactPoint(point, {
      unitHasOfficialSite: true,
      unitOfficialHost: siteHost,
    });
    if (checked.status === 'accept') {
      contactPoints.push(checked.point);
    }
  };

  if (phoneHit !== null) {
    pushValid({
      owner_kind: 'unit',
      owner_key: input.ownerKey,
      kind: 'phone',
      value: phoneHit.phone,
      label:
        phoneSource === 'footer' ? 'office phone (site footer)' : 'office phone (site home page)',
      source_id: sourceId,
      source_url: canonicalSourceUrl,
      quote: phoneHit.quote.slice(0, 2000),
      checked_at: input.checkedAt,
      confirmation: 'single_source',
      agreeing_sources: [sourceId],
    });
  }

  if (contactPageUrl !== null) {
    pushValid({
      owner_kind: 'unit',
      owner_key: input.ownerKey,
      kind: 'contact_page',
      value: contactPageUrl,
      label: 'contact page',
      source_id: sourceId,
      source_url: canonicalSourceUrl,
      quote: `Contact page link on ${siteHost}`,
      checked_at: input.checkedAt,
      confirmation: 'single_source',
      agreeing_sources: [sourceId],
    });
  }

  if (meetingsUrl !== null) {
    pushValid({
      owner_kind: 'unit',
      owner_key: input.ownerKey,
      kind: 'meeting_link',
      value: meetingsUrl,
      label: 'meetings and agendas',
      source_id: sourceId,
      source_url: canonicalSourceUrl,
      quote: `Meetings link on ${siteHost}`,
      checked_at: input.checkedAt,
      confirmation: 'single_source',
      agreeing_sources: [sourceId],
    });
  }

  if (facebookUrl !== null) {
    pushValid({
      owner_kind: 'unit',
      owner_key: input.ownerKey,
      kind: 'social_account',
      value: facebookUrl,
      label: 'Facebook',
      source_id: sourceId,
      source_url: canonicalSourceUrl,
      quote: `Official Facebook link on ${siteHost}`,
      checked_at: input.checkedAt,
      confirmation: 'single_source',
      agreeing_sources: [sourceId],
    });
  }

  if (bestMailbox !== null) {
    pushValid({
      owner_kind: 'unit',
      owner_key: input.ownerKey,
      kind: 'office_mailbox',
      value: bestMailbox.email,
      label: 'office mailbox',
      source_id: sourceId,
      source_url: canonicalSourceUrl,
      quote: bestMailbox.quote.slice(0, 2000),
      checked_at: input.checkedAt,
      confirmation: 'single_source',
      agreeing_sources: [sourceId],
    });
  }

  if (officeHours !== null) {
    pushValid({
      owner_kind: 'unit',
      owner_key: input.ownerKey,
      kind: 'hours',
      value: officeHours,
      label: 'office hours',
      source_id: sourceId,
      source_url: canonicalSourceUrl,
      quote: officeHours.slice(0, 2000),
      checked_at: input.checkedAt,
      confirmation: 'single_source',
      agreeing_sources: [sourceId],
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
          label:
            phoneSource === 'footer'
              ? 'office phone (site footer)'
              : 'office phone (site home page)',
          source_tier: 'official_homepage',
          homepage_url: canonicalSourceUrl,
        };

  return {
    hijacked: false,
    namesUnit,
    phone: phoneHit?.phone ?? null,
    phoneSource,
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
