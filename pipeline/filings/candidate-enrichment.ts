// Official candidate enrichment helpers (PIPE-filings):
// 1. Official `campaign_website` preservation & hygiene (HTTPS normalization, anti-social,
//    anti-parked/shortener, and zero-PII validation — never scraping private contact pages).
// 2. Monotonic candidate lifecycle state machine preventing stale snapshots from downgrading a
//    `qualified`, `certified`/`on_ballot`, `withdrawn`, `disqualified`, `elected`, or `defeated`
//    candidate back to `committee_registered` or `filed`.
// 3. Official voters' pamphlet verbatim statement / bio hook for the 9 government-issued pamphlet
//    jurisdictions (`WA`, `OR`, `CA`, `AK`, `AZ`, `CO`, `UT`, `DC`, `NYC`) enforcing exact
//    official issuer provenance and zero PII.
import { EMAIL, IsoDateSchema, SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import type { BFiling, CandidacyStatusFromFiling } from '@citizenrun/shared';
import { z } from 'zod';
import { websiteUrl } from './links.ts';

// ---------------------------------------------------------------------------------------------
// 1. Official campaign_website preservation & hygiene

const SOCIAL_MEDIA_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'fb.com',
  'm.facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'tiktok.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'threads.net',
  'bsky.app',
  'nextdoor.com',
  'reddit.com',
  'snapchat.com',
  'pinterest.com',
  'linktr.ee',
  'linktree.com',
  't.me',
  'discord.gg',
  'discord.com',
]);

const PARKED_OR_SHORTENER_HOSTS: ReadonlySet<string> = new Set([
  'sedoparking.com',
  'parkingcrew.net',
  'bodis.com',
  'hugedomains.com',
  'dan.com',
  'afternic.com',
  'godaddy.com',
  'domainmarket.com',
  'uniregistry.com',
  'above.com',
  'bit.ly',
  'tinyurl.com',
  't.co',
  'ow.ly',
  'goo.gl',
  'is.gd',
  'rb.gy',
  'cutt.ly',
]);

const TRACKING_PARAM_PREFIXES = ['utm_', 'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'ref_src'] as const;

const PRIVATE_CONTACT_PATH =
  /\/(?:home-address|private-contact|personal-phone|residential-address)\b/iu;

function matchesHostSet(hostname: string, set: ReadonlySet<string>): boolean {
  const lower = hostname.toLowerCase().replace(/^www\./u, '');
  if (set.has(lower)) return true;
  for (const domain of set) {
    if (lower.endsWith(`.${domain}`)) return true;
  }
  return false;
}

export type CampaignWebsiteResult =
  | { readonly kind: 'ok'; readonly url: string }
  | { readonly kind: 'empty' }
  | {
      readonly kind: 'rejected';
      readonly reason: 'personal_data' | 'social_media' | 'parked_or_shortener' | 'invalid_url';
    };

/**
 * Validates and canonicalizes an official candidate-submitted `campaign_website` cell from an
 * SOS or campaign-finance filing table. Enforces `safeHttpsUrl` (`SafeUrlSchema`), strips tracking
 * query parameters, and rejects social media profiles, parked/for-sale/shortener domains, private
 * contact paths, and any URL containing personal data (emails, phones, street addresses).
 */
export function sanitizeCampaignWebsite(rawCell: string | null | undefined): CampaignWebsiteResult {
  const raw = (rawCell ?? '').trim();
  if (raw === '' || /^(?:none|n\/a|na|null|tbd|pending|-+)$/iu.test(raw)) {
    return { kind: 'empty' };
  }
  if (/^(?:mailto:|tel:|javascript:|data:)/iu.test(raw) || EMAIL.test(raw)) {
    return { kind: 'rejected', reason: 'personal_data' };
  }

  const parsed = websiteUrl(raw);
  if (parsed.kind === 'empty') {
    return { kind: 'empty' };
  }
  if (parsed.kind === 'refused') {
    return { kind: 'rejected', reason: 'personal_data' };
  }
  if (parsed.kind === 'invalid') {
    return { kind: 'rejected', reason: 'invalid_url' };
  }

  let url: URL;
  try {
    url = new URL(parsed.url);
  } catch {
    return { kind: 'rejected', reason: 'invalid_url' };
  }

  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    return { kind: 'rejected', reason: 'invalid_url' };
  }
  if (matchesHostSet(url.hostname, SOCIAL_MEDIA_HOSTS)) {
    return { kind: 'rejected', reason: 'social_media' };
  }
  if (matchesHostSet(url.hostname, PARKED_OR_SHORTENER_HOSTS)) {
    return { kind: 'rejected', reason: 'parked_or_shortener' };
  }
  if (PRIVATE_CONTACT_PATH.test(url.pathname)) {
    return { kind: 'rejected', reason: 'personal_data' };
  }

  // Strip tracking parameters deterministically.
  for (const key of [...url.searchParams.keys()]) {
    const lower = key.toLowerCase();
    if (TRACKING_PARAM_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(prefix))) {
      url.searchParams.delete(key);
    }
  }
  url.hash = '';
  const canonical = url.href;

  if (looksPersonal(canonical)) {
    return { kind: 'rejected', reason: 'personal_data' };
  }
  if (!SafeUrlSchema.safeParse(canonical).success) {
    return { kind: 'rejected', reason: 'invalid_url' };
  }
  return { kind: 'ok', url: canonical };
}

/**
 * Preserves the best official `campaign_website` across filing snapshots without letting an empty,
 * invalid, social, or parked value overwrite an already-verified official campaign URL.
 */
export function preserveOfficialCampaignWebsite(
  previousUrl: string | null | undefined,
  incomingCell: string | null | undefined,
): string | null {
  const incoming = sanitizeCampaignWebsite(incomingCell);
  if (incoming.kind === 'ok') {
    return incoming.url;
  }
  const previous = sanitizeCampaignWebsite(previousUrl);
  return previous.kind === 'ok' ? previous.url : null;
}

// ---------------------------------------------------------------------------------------------
// 2. Monotonic Candidate Lifecycle State Machine

export const CANDIDATE_LIFECYCLE_STATES = [
  'rumored',
  'exploratory',
  'committee_registered',
  'filed',
  'qualified',
  'certified',
  'on_ballot',
  'advanced',
  'advanced_to_general',
  'withdrawn',
  'disqualified',
  'elected',
  'won',
  'defeated',
  'lost',
] as const;

export const CandidateLifecycleStateSchema = z.enum(CANDIDATE_LIFECYCLE_STATES);
export type CandidateLifecycleState = z.infer<typeof CandidateLifecycleStateSchema>;

const LIFECYCLE_RANK: Readonly<Record<CandidateLifecycleState, number>> = Object.freeze({
  rumored: 0,
  exploratory: 0,
  committee_registered: 1,
  filed: 2,
  qualified: 3,
  certified: 4,
  on_ballot: 4,
  advanced: 5,
  advanced_to_general: 5,
  withdrawn: 6,
  disqualified: 6,
  elected: 7,
  won: 7,
  defeated: 7,
  lost: 7,
});

const TERMINAL_STATES: ReadonlySet<CandidateLifecycleState> = new Set([
  'withdrawn',
  'disqualified',
  'elected',
  'won',
  'defeated',
  'lost',
]);

export type LifecycleTransitionResult<S extends CandidateLifecycleState = CandidateLifecycleState> =
  {
    readonly status: S;
    readonly changed: boolean;
    readonly downgradePrevented: boolean;
  };

/**
 * Evaluates a candidate lifecycle transition monotonically:
 * - Forward progress along `rumored/exploratory -> committee_registered -> filed -> qualified ->
 *   certified/on_ballot -> advanced/advanced_to_general -> elected|defeated` is accepted.
 * - Exits (`withdrawn`, `disqualified`) supersede pre-election active states and cannot be silently
 *   reverted by a stale snapshot (reinstatement requires `explicitReinstatement: true`).
 * - Terminal election outcomes (`elected`/`won`, `defeated`/`lost`) are strictly absorbing.
 */
export function advanceCandidateLifecycle<S extends CandidateLifecycleState>(
  previous: S | null,
  incoming: S,
  opts: { readonly explicitReinstatement?: boolean } = {},
): LifecycleTransitionResult<S> {
  if (previous === null) {
    return { status: incoming, changed: true, downgradePrevented: false };
  }
  if (previous === incoming) {
    return { status: previous, changed: false, downgradePrevented: false };
  }

  const prevRank = LIFECYCLE_RANK[previous];
  const nextRank = LIFECYCLE_RANK[incoming];

  // Election result states (rank 7) are strictly final.
  if (prevRank >= 7) {
    return { status: previous, changed: false, downgradePrevented: true };
  }

  // Withdrawn / disqualified cannot be silently reverted by an earlier active-list snapshot.
  if (TERMINAL_STATES.has(previous)) {
    if (opts.explicitReinstatement === true && !TERMINAL_STATES.has(incoming)) {
      return { status: incoming, changed: true, downgradePrevented: false };
    }
    if (nextRank > prevRank) {
      return { status: incoming, changed: true, downgradePrevented: false };
    }
    return { status: previous, changed: false, downgradePrevented: true };
  }

  // Active pre-election states advance monotonically; stale snapshots never downgrade them.
  if (nextRank < prevRank) {
    return { status: previous, changed: false, downgradePrevented: true };
  }
  return { status: incoming, changed: true, downgradePrevented: false };
}

/** Monotonic transition helper typed specifically to `CandidacyStatusFromFiling` for s08-filings. */
export function enforceMonotonicFilingStatus(
  previous: CandidacyStatusFromFiling | null,
  incoming: CandidacyStatusFromFiling,
  opts: { readonly explicitReinstatement?: boolean } = {},
): LifecycleTransitionResult<CandidacyStatusFromFiling> {
  return advanceCandidateLifecycle(previous, incoming, opts);
}

/**
 * Applies monotonic lifecycle protection across an incoming snapshot's `BFiling` rows against the
 * source's previous snapshot rows keyed by `filing_key`. Prevents a stale earlier snapshot from
 * downgrading a `qualified`, `on_ballot`, `advanced`, `withdrawn`, or `disqualified` candidate
 * back to `committee_registered` or `filed`.
 */
export function applyMonotonicFilingLifecycle(
  previousRows: readonly BFiling[],
  incomingRows: readonly BFiling[],
): {
  readonly rows: BFiling[];
  readonly downgradesPrevented: number;
} {
  if (previousRows.length === 0 || incomingRows.length === 0) {
    return { rows: [...incomingRows], downgradesPrevented: 0 };
  }
  const previousStatusByKey = new Map<string, CandidacyStatusFromFiling>();
  for (const row of previousRows) {
    previousStatusByKey.set(row.filing_key, row.raw.status);
  }

  let downgradesPrevented = 0;
  const rows: BFiling[] = [];
  for (const row of incomingRows) {
    const prevStatus = previousStatusByKey.get(row.filing_key) ?? null;
    const transition = enforceMonotonicFilingStatus(prevStatus, row.raw.status);
    if (transition.downgradePrevented) {
      downgradesPrevented += 1;
      rows.push({
        ...row,
        raw: {
          ...row.raw,
          status: transition.status,
        },
      });
    } else {
      rows.push(row);
    }
  }
  return { rows, downgradesPrevented };
}

// ---------------------------------------------------------------------------------------------
// 3. Official Voters' Pamphlet Verbatim Statement / Bio Hook

export const OFFICIAL_PAMPHLET_JURISDICTIONS = [
  'WA',
  'OR',
  'CA',
  'AK',
  'AZ',
  'CO',
  'UT',
  'DC',
  'NYC',
] as const;

export const OfficialPamphletJurisdictionSchema = z.enum(OFFICIAL_PAMPHLET_JURISDICTIONS);
export type OfficialPamphletJurisdiction = z.infer<typeof OfficialPamphletJurisdictionSchema>;

/** Sanctioned official government voters' pamphlet hosts per jurisdiction (no third-party sites). */
export const OFFICIAL_PAMPHLET_ISSUER_HOSTS: Readonly<
  Record<OfficialPamphletJurisdiction, readonly string[]>
> = Object.freeze({
  WA: ['voter.votewa.gov', 'sos.wa.gov'],
  OR: ['sos.oregon.gov', 'oregonvotes.gov'],
  CA: ['voterguide.sos.ca.gov', 'sos.ca.gov'],
  AK: ['elections.alaska.gov'],
  AZ: ['azsos.gov', 'apps.azsos.gov'],
  CO: ['leg.colorado.gov', 'sos.state.co.us', 'coloradosos.gov'],
  UT: ['vote.utah.gov', 'elections.utah.gov'],
  DC: ['dcboe.org', 'vote4dc.com'],
  NYC: ['nyccfb.info', 'voting.nyc'],
});

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f && code !== 0x0a && code !== 0x0d && code !== 0x09) return true;
    if (code === 0x7f) return true;
  }
  return false;
}

const cleanText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !hasControlChar(v), 'control character');

/** Verbatim official government voters' pamphlet statement/bio record. */
export const OfficialVotersPamphletEntrySchema = z.strictObject({
  jurisdiction: OfficialPamphletJurisdictionSchema,
  election_date: IsoDateSchema,
  issued_on: IsoDateSchema,
  candidate_name: cleanText(200),
  office_text: cleanText(300),
  issuer_name: cleanText(200),
  source_url: SafeUrlSchema,
  verbatim: z.literal(true),
  statement_text: cleanText(6000),
  official_bio: cleanText(3000).nullable().default(null),
  campaign_website: SafeUrlSchema.nullable().default(null),
});
export type OfficialVotersPamphletEntry = z.infer<typeof OfficialVotersPamphletEntrySchema>;

/** True when `sourceUrl` belongs to an official government pamphlet host for `jurisdiction`. */
export function isOfficialPamphletIssuerUrl(
  jurisdiction: OfficialPamphletJurisdiction,
  sourceUrl: string,
): boolean {
  let url: URL;
  try {
    url = new URL(sourceUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase().replace(/^www\./u, '');
  const allowed = OFFICIAL_PAMPHLET_ISSUER_HOSTS[jurisdiction];
  return allowed.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export type VerifiedPamphletResult =
  | { readonly ok: true; readonly entry: OfficialVotersPamphletEntry }
  | {
      readonly ok: false;
      readonly reason:
        | 'schema_invalid'
        | 'unverified_issuer_host'
        | 'personal_data_detected'
        | 'invalid_campaign_website';
    };

/**
 * Verifies a candidate's verbatim official government voters' pamphlet statement/bio entry:
 * - Validates schema and `verbatim: true`
 * - Enforces exact official issuer hostname provenance for the 9 supported jurisdictions
 * - Rejects any personal contact information (email, phone, street address) across all text fields
 * - Sanitizes any included `campaign_website` via `sanitizeCampaignWebsite`
 */
export function verifyOfficialVotersPamphletEntry(input: unknown): VerifiedPamphletResult {
  const parsed = OfficialVotersPamphletEntrySchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, reason: 'schema_invalid' };
  }
  const entry = parsed.data;
  if (!isOfficialPamphletIssuerUrl(entry.jurisdiction, entry.source_url)) {
    return { ok: false, reason: 'unverified_issuer_host' };
  }
  const scanned = [
    entry.candidate_name,
    entry.office_text,
    entry.issuer_name,
    entry.statement_text,
    ...(entry.official_bio === null ? [] : [entry.official_bio]),
  ];
  if (scanned.some((text) => looksPersonal(text))) {
    return { ok: false, reason: 'personal_data_detected' };
  }
  let sanitizedWebsite: string | null = null;
  if (entry.campaign_website !== null) {
    const check = sanitizeCampaignWebsite(entry.campaign_website);
    if (check.kind !== 'ok') {
      return { ok: false, reason: 'invalid_campaign_website' };
    }
    sanitizedWebsite = check.url;
  }
  return {
    ok: true,
    entry: {
      ...entry,
      campaign_website: sanitizedWebsite,
    },
  };
}
