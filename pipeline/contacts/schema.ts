// Official-office contact point schema and validation guards for unit, body, office, and
// official-role contact records. Personal free-mail addresses on named individuals, invalid or
// emergency telephone numbers, and unverified street addresses of elected titles on units with
// no official website are rejected or held here before any downstream publication.
import {
  EMAIL,
  IsoDateSchema,
  PO_BOX,
  STREET_ADDRESS,
  SafeUrlSchema,
  SourceKeySchema,
  text,
} from '@citizenrun/shared';
import { z } from 'zod';
import type { CheckResult } from '../bundle/checks.ts';

export const CONTACT_OWNER_KINDS = ['unit', 'body', 'office', 'person'] as const;
export type ContactOwnerKind = (typeof CONTACT_OWNER_KINDS)[number];

export const CONTACT_KINDS = [
  'phone',
  'postal_address',
  'office_mailbox',
  'hours',
  'social_account',
  'meeting_link',
  'contact_page',
] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

export const CONTACT_CONFIRMATIONS = ['confirmed', 'single_source', 'held'] as const;
export type ContactConfirmation = (typeof CONTACT_CONFIRMATIONS)[number];

export const ContactPointSchema = z.strictObject({
  owner_kind: z.enum(CONTACT_OWNER_KINDS),
  owner_key: SourceKeySchema,
  kind: z.enum(CONTACT_KINDS),
  value: text(2000),
  label: text(200),
  source_id: z.string().min(1).max(100),
  source_url: SafeUrlSchema,
  quote: text(2000),
  checked_at: IsoDateSchema,
  confirmation: z.enum(CONTACT_CONFIRMATIONS),
  agreeing_sources: z.array(z.string().min(1).max(100)).max(50),
});
export type ContactPoint = z.infer<typeof ContactPointSchema>;

/** Personal free-mail and consumer ISP mail domains refused as official mailboxes. */
export const FREE_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'rocketmail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'aol.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'comcast.net',
  'verizon.net',
  'att.net',
  'sbcglobal.net',
  'bellsouth.net',
  'charter.net',
  'cox.net',
  'earthlink.net',
  'juno.com',
  'netzero.net',
  'gmx.com',
  'mail.com',
  'zoho.com',
  'fastmail.com',
  'centurytel.net',
  'frontiernet.net',
  'windstream.net',
  'roadrunner.com',
  'twc.com',
]);

const EXACT_EMAIL = /^[a-z0-9._%+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)$/i;

/** Staff or institutional titles indicating an administrative office rather than a personal home. */
const STAFF_RECIPIENT_TITLE =
  /\b(?:administrator|city\s+manager|town\s+manager|county\s+manager|village\s+manager|township\s+manager|borough\s+manager|district\s+manager|general\s+manager|business\s+manager|office\s+manager|operations\s+manager|finance\s+director|director\s+of\s+\w+|executive\s+director|managing\s+director|superintendent|chief\s+financial|cfo|controller|comptroller|accountant|cpa|attorney|counsel|solicitor|engineer|fire\s+chief|police\s+chief|administrative\s+assistant|bookkeeper|paralegal|management\s+company|district\s+office|town\s+hall|city\s+hall|county\s+office|staff|coordinator|specialist|human\s+resources|payroll|accounts\s+payable)\b/i;

/** Elected or volunteer board titles whose mailing address on an unlisted unit may be a home. */
const ELECTED_RECIPIENT_TITLE =
  /\b(?:mayor|clerk|treasurer|supervisor|president|chair(?:man|woman|person)?|commissioner|trustee|select(?:man|woman|person)|alder(?:man|woman|person)|council\s*(?:member|man|woman|person)|director|secretary|assessor|collector|fiscal\s+officer|auditor|recorder|register|sheriff|coroner|constable|judge|justice|moderator|warden|burgess|reeve|board\s+member|member)\b/i;

/** Post office boxes, drawers, and rural-route boxes that are not residential street addresses. */
const POST_OFFICE_BOX =
  /\b(?:p\.?\s*o\.?\s*box|post\s+office\s+box|pob\s+\d+|box\s+#?\d+|drawer\s+[a-z0-9]+|rr\s+\d+\s+box)\b/i;

/** Extracts the lower-case host portion of an email address or bare domain string. */
export function emailDomainOf(value: string): string | null {
  const trimmed = value.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at !== -1) {
    const match = EXACT_EMAIL.exec(trimmed);
    return match?.[1]?.toLowerCase() ?? null;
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

/**
 * Normalises a U.S. telephone string to 10 NANP digits, or returns null when the number is
 * missing, not 10 digits, an emergency/N11 service code (such as 911), or outside valid NANP
 * area-code and exchange ranges.
 */
export function normaliseUsPhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  // Strip explicit extension suffixes like "ext. 123" or "x45" before counting digits.
  const withoutExt = trimmed.replace(/\s*(?:ext\.?|extension|x)\s*\d+$/i, '');
  let digits = withoutExt.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    digits = digits.slice(1);
  }
  if (digits.length !== 10) return null;
  const npa = digits.slice(0, 3);
  const nxx = digits.slice(3, 6);
  const line = digits.slice(6, 10);
  // NANP area code and exchange both start with 2-9 and cannot be N11 service codes (e.g. 911).
  if (!/^[2-9]\d{2}$/.test(npa) || !/^[2-9]\d{2}$/.test(nxx)) return null;
  if (npa.endsWith('11') || nxx.endsWith('11')) return null;
  // Reject 555-0100..555-0199 fictional block and all-identical-digit placeholders.
  if (nxx === '555' && Number(line) >= 100 && Number(line) <= 199) return null;
  if (/^(\d)\1{9}$/.test(digits)) return null;
  return digits;
}

/** Formats a validated 10-digit U.S. phone string as `(NPA) NXX-XXXX`. */
export function formatUsPhone(digits10: string): string {
  const clean = normaliseUsPhone(digits10);
  if (clean === null) {
    throw new RangeError('formatUsPhone requires a valid 10-digit U.S. phone number');
  }
  return `(${clean.slice(0, 3)}) ${clean.slice(3, 6)}-${clean.slice(6)}`;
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
 * administrative staff office (used to hold potential residential addresses on unlisted units).
 */
export function isElectedRecipientTitle(title: string | null | undefined): boolean {
  if (title === null || title === undefined) return false;
  const clean = title.trim();
  if (clean === '') return false;
  if (STAFF_RECIPIENT_TITLE.test(clean)) return false;
  return ELECTED_RECIPIENT_TITLE.test(clean);
}

export type ContactValidationContext = {
  readonly unitHasOfficialSite?: boolean;
  readonly recipientTitle?: string | null;
  readonly isElectedTitle?: boolean;
  readonly unitOfficialHost?: string | null;
};

export type ContactValidationResult =
  | { readonly status: 'accept'; readonly point: ContactPoint }
  | { readonly status: 'hold'; readonly reason: string; readonly point: ContactPoint }
  | { readonly status: 'reject'; readonly reason: string };

function normaliseHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
}

/**
 * Dedicated safety guard for official-office contact points.
 *
 * - Rejects schema-invalid records.
 * - Rejects invalid or emergency telephone numbers (911, non-10-digit, invalid NANP).
 * - Rejects personal free-mail providers (gmail, yahoo, hotmail, aol, icloud, outlook, etc.),
 *   strictly blocking them on named individuals and official mailboxes alike.
 * - Rejects mailboxes off the unit's official host when `unitOfficialHost` is supplied.
 * - Holds street addresses of elected titles on units with no official website so possible
 *   residential addresses are never published without independent confirmation.
 * - Rejects unsafe URLs on link kinds (`contact_page`, `meeting_link`, `social_account`).
 */
export function validateContactPoint(
  candidate: unknown,
  context: ContactValidationContext = {},
): ContactValidationResult {
  const parsed = ContactPointSchema.safeParse(candidate);
  if (!parsed.success) {
    return { status: 'reject', reason: 'schema_invalid' };
  }
  const point = parsed.data;

  switch (point.kind) {
    case 'phone': {
      const normalised = normaliseUsPhone(point.value);
      if (normalised === null) {
        return { status: 'reject', reason: 'invalid_us_phone' };
      }
      if (point.confirmation === 'held') {
        return { status: 'hold', reason: 'held_contact', point };
      }
      return { status: 'accept', point };
    }
    case 'office_mailbox': {
      const domain = emailDomainOf(point.value);
      if (domain === null || !EXACT_EMAIL.test(point.value.trim())) {
        return { status: 'reject', reason: 'invalid_email' };
      }
      if (isFreeMailDomain(domain)) {
        return {
          status: 'reject',
          reason:
            point.owner_kind === 'person' ? 'personal_freemail_on_person' : 'personal_freemail',
        };
      }
      if (context.unitOfficialHost !== undefined && context.unitOfficialHost !== null) {
        const expectedHost = normaliseHost(context.unitOfficialHost);
        if (
          expectedHost !== '' &&
          domain !== expectedHost &&
          !domain.endsWith(`.${expectedHost}`)
        ) {
          return { status: 'reject', reason: 'foreign_email_domain' };
        }
      }
      if (point.confirmation === 'held') {
        return { status: 'hold', reason: 'held_contact', point };
      }
      return { status: 'accept', point };
    }
    case 'postal_address': {
      const elected =
        context.isElectedTitle === true || isElectedRecipientTitle(context.recipientTitle);
      if (context.unitHasOfficialSite === false && elected && isStreetAddress(point.value)) {
        const heldPoint: ContactPoint =
          point.confirmation === 'held' ? point : { ...point, confirmation: 'held' };
        return { status: 'hold', reason: 'possible_home_address', point: heldPoint };
      }
      if (
        point.owner_kind === 'person' &&
        !isPoBoxAddress(point.value) &&
        point.confirmation !== 'confirmed'
      ) {
        const heldPoint: ContactPoint =
          point.confirmation === 'held' ? point : { ...point, confirmation: 'held' };
        return { status: 'hold', reason: 'unconfirmed_person_street_address', point: heldPoint };
      }
      if (point.confirmation === 'held') {
        return { status: 'hold', reason: 'held_contact', point };
      }
      return { status: 'accept', point };
    }
    case 'contact_page':
    case 'meeting_link':
    case 'social_account': {
      if (!SafeUrlSchema.safeParse(point.value).success || EMAIL.test(point.value)) {
        return { status: 'reject', reason: 'invalid_contact_url' };
      }
      if (point.confirmation === 'held') {
        return { status: 'hold', reason: 'held_contact', point };
      }
      return { status: 'accept', point };
    }
    case 'hours': {
      if (EMAIL.test(point.value)) {
        return { status: 'reject', reason: 'email_in_hours' };
      }
      if (point.confirmation === 'held') {
        return { status: 'hold', reason: 'held_contact', point };
      }
      return { status: 'accept', point };
    }
  }
}

const FIRST_FAILURES = 5;

/**
 * Pipeline-side check for a collection of contact-point records, separate from `personalDataCheck`
 * (which continues to scan people, officeholders, and filings). Every contact point must pass
 * `ContactPointSchema` and `validateContactPoint`, and no rejected record may be published.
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
