// Cross-source confirmation for official-office telephone numbers. Normalises U.S. numbers to
// 10 NANP digits (corroborating 7-digit local numbers only when another unit observation proves
// the area code), confirms numbers supported by two or more independent sources or by one source
// plus the unit's official home page, keeps single-source numbers with plain desk labels, drops
// held/unpublishable or withheld-office observations, and queues disagreements for home-page
// verification.
import { IsoDateSchema } from '@citizenrun/shared';
import {
  buildContactPoint,
  canonicalHttpsUrl,
  extractSevenDigitPhone,
  formatUsPhone,
  isPlainLatinText,
  isPrivateOrCampaignPath,
  isWithheldContactRole,
  normaliseUsPhone,
  privateOrCampaignProblem,
} from './schema.ts';
import type { ContactOwnerKind, ContactPoint } from './schema.ts';

export type PhoneSourceTier =
  'official_homepage' | 'state_register' | 'federal_register' | 'directory' | 'utility_register';

export type PhoneObservation = {
  readonly owner_kind: ContactOwnerKind;
  readonly owner_key: string;
  readonly raw_phone: string;
  readonly source_id: string;
  readonly source_url: string;
  readonly quote: string;
  readonly checked_at: string;
  /** Plain desk label when backed by only one source (e.g., "Water department"). */
  readonly label: string;
  readonly source_tier: PhoneSourceTier;
  /** Optional official role matched to a desk in the closed catalog (e.g., "Town clerk"). */
  readonly official_role?: string | null;
  /** Optional lineage identifier so two feeds sharing one upstream file count as one source. */
  readonly independence_group?: string;
  /** Official unit home page URL, carried onto the verification queue when sources disagree. */
  readonly homepage_url?: string | null;
  /** Set false for sources that must not publish alone and only serve as corroborating proof. */
  readonly publish_alone?: boolean;
  /** Optional unit name for withheld-role disambiguation (e.g., "Justice village"). */
  readonly unit_name?: string;
};

export type CompetingPhoneCandidate = {
  readonly normalized_phone: string;
  readonly formatted_phone: string;
  readonly source_ids: readonly string[];
  readonly newest_checked_at: string;
};

export type HomepageVerificationItem = {
  readonly owner_kind: ContactOwnerKind;
  readonly owner_key: string;
  readonly homepage_url: string | null;
  readonly competing_numbers: readonly CompetingPhoneCandidate[];
  readonly selected_phone: string;
  readonly selected_source_id: string;
  readonly reason: 'source_disagreement';
};

export type PhoneConfirmationResult = {
  readonly contacts: readonly ContactPoint[];
  readonly verificationQueue: readonly HomepageVerificationItem[];
  readonly rejectedCount: number;
  readonly heldCount: number;
};

type ValidObservation = PhoneObservation & {
  readonly normalized_phone: string;
  readonly canonical_source_url: string;
};

type PhoneCandidateGroup = {
  readonly normalized_phone: string;
  readonly observations: readonly ValidObservation[];
  readonly sourceIds: readonly string[];
  readonly independentCount: number;
  readonly hasHomepage: boolean;
  readonly hasNonHomepage: boolean;
  readonly isConfirmed: boolean;
  readonly newestCheckedAt: string;
  readonly newestStateCheckedAt: string | null;
  readonly canPublishAlone: boolean;
};

const TIER_PRIORITY: Readonly<Record<PhoneSourceTier, number>> = {
  official_homepage: 0,
  state_register: 1,
  federal_register: 2,
  directory: 3,
  utility_register: 4,
};

const ALLOWED_OWNER_KINDS: ReadonlySet<string> = new Set(['unit', 'body', 'office']);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isRealCalendarDay(day: string): boolean {
  if (!IsoDateSchema.safeParse(day).success) return false;
  const parsed = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(day);
}

function unitKeyOf(obs: Pick<PhoneObservation, 'owner_kind' | 'owner_key'>): string {
  return obs.owner_kind === 'body' ? (obs.owner_key.split('|')[0] ?? obs.owner_key) : obs.owner_key;
}

function compareRepresentative(a: ValidObservation, b: ValidObservation): number {
  const tierDiff = TIER_PRIORITY[a.source_tier] - TIER_PRIORITY[b.source_tier];
  if (tierDiff !== 0) return tierDiff;
  // Prefer newer check dates.
  const dateDiff = byteOrder(b.checked_at, a.checked_at);
  if (dateDiff !== 0) return dateDiff;
  return byteOrder(a.source_id, b.source_id);
}

function buildGroup(
  normalizedPhone: string,
  observations: readonly ValidObservation[],
): PhoneCandidateGroup {
  const sourceIds = [...new Set(observations.map((obs) => obs.source_id))].sort(byteOrder);
  const independenceKeys = new Set(
    observations.map((obs) => obs.independence_group ?? obs.source_id),
  );
  const hasHomepage = observations.some((obs) => obs.source_tier === 'official_homepage');
  const hasNonHomepage = observations.some((obs) => obs.source_tier !== 'official_homepage');
  const isConfirmed = independenceKeys.size >= 2 || (hasHomepage && hasNonHomepage);

  let newestCheckedAt = observations[0]?.checked_at ?? '';
  let newestStateCheckedAt: string | null = null;
  for (const obs of observations) {
    if (obs.checked_at > newestCheckedAt) {
      newestCheckedAt = obs.checked_at;
    }
    if (obs.source_tier === 'state_register') {
      if (newestStateCheckedAt === null || obs.checked_at > newestStateCheckedAt) {
        newestStateCheckedAt = obs.checked_at;
      }
    }
  }

  const canPublishAlone = observations.some((obs) => obs.publish_alone !== false);

  return {
    normalized_phone: normalizedPhone,
    observations,
    sourceIds,
    independentCount: independenceKeys.size,
    hasHomepage,
    hasNonHomepage,
    isConfirmed,
    newestCheckedAt,
    newestStateCheckedAt,
    canPublishAlone,
  };
}

function pickDisagreementWinner(groups: readonly PhoneCandidateGroup[]): PhoneCandidateGroup {
  const sorted = [...groups].sort((a, b) => {
    // 1. Keep the newest state-register value when any competing number has a state register.
    const aHasState = a.newestStateCheckedAt !== null;
    const bHasState = b.newestStateCheckedAt !== null;
    if (aHasState !== bHasState) return aHasState ? -1 : 1;
    if (a.newestStateCheckedAt !== null && b.newestStateCheckedAt !== null) {
      const stateDateDiff = byteOrder(b.newestStateCheckedAt, a.newestStateCheckedAt);
      if (stateDateDiff !== 0) return stateDateDiff;
    }
    // 2. Prefer a confirmed candidate over an unconfirmed one.
    if (a.isConfirmed !== b.isConfirmed) return a.isConfirmed ? -1 : 1;
    // 3. Prefer more independent sources.
    if (a.independentCount !== b.independentCount) return b.independentCount - a.independentCount;
    // 4. Prefer official home page agreement.
    if (a.hasHomepage !== b.hasHomepage) return a.hasHomepage ? -1 : 1;
    // 5. Prefer newest check date overall, then deterministic phone order.
    const dateDiff = byteOrder(b.newestCheckedAt, a.newestCheckedAt);
    if (dateDiff !== 0) return dateDiff;
    return byteOrder(a.normalized_phone, b.normalized_phone);
  });
  const winner = sorted[0];
  if (winner === undefined) {
    throw new Error('pickDisagreementWinner requires at least one group');
  }
  return winner;
}

function pickRepresentative(group: PhoneCandidateGroup, preferState: boolean): ValidObservation {
  const pool = preferState
    ? group.observations.filter((obs) => obs.source_tier === 'state_register')
    : group.observations;
  const candidates = pool.length > 0 ? pool : group.observations;
  const sorted = [...candidates].sort(compareRepresentative);
  const chosen = sorted[0];
  if (chosen === undefined) {
    throw new Error('pickRepresentative requires at least one observation');
  }
  return chosen;
}

function findHomepageUrl(observations: readonly ValidObservation[]): string | null {
  for (const obs of observations) {
    if (obs.source_tier === 'official_homepage') return obs.canonical_source_url;
  }
  for (const obs of observations) {
    if (obs.homepage_url !== undefined && obs.homepage_url !== null) {
      const canonical = canonicalHttpsUrl(obs.homepage_url);
      if (canonical !== null) return canonical;
    }
  }
  return null;
}

function isSafeObservation(obs: PhoneObservation): string | null {
  if (!ALLOWED_OWNER_KINDS.has(obs.owner_kind)) return null;
  const canonicalUrl = canonicalHttpsUrl(obs.source_url);
  if (canonicalUrl === null || !isRealCalendarDay(obs.checked_at)) return null;
  const quote = obs.quote.trim();
  if (quote === '' || !isPlainLatinText(quote) || !isPlainLatinText(obs.label)) return null;
  if (
    obs.official_role !== undefined &&
    obs.official_role !== null &&
    !isPlainLatinText(obs.official_role)
  ) {
    return null;
  }
  if (
    isWithheldContactRole(obs.label, obs.unit_name) ||
    isWithheldContactRole(obs.official_role, obs.unit_name) ||
    isWithheldContactRole(quote, obs.unit_name)
  ) {
    return null;
  }
  if (
    privateOrCampaignProblem(quote, obs.unit_name) !== null ||
    privateOrCampaignProblem(obs.label, obs.unit_name) !== null ||
    (obs.official_role !== undefined &&
      obs.official_role !== null &&
      privateOrCampaignProblem(obs.official_role, obs.unit_name) !== null)
  ) {
    return null;
  }
  const isElections = /\belections?|voter\s+reg/i.test(`${obs.label} ${obs.official_role ?? ''}`);
  if (isPrivateOrCampaignPath(canonicalUrl, isElections)) return null;
  return canonicalUrl;
}

/**
 * Reconciles telephone observations across sources for each owner.
 *
 * - Normalises every U.S. phone to 10 digits, drops invalid / emergency numbers, private or
 *   campaign quotes, and withheld judicial/prosecutorial roles.
 * - Accepts 7-digit local phones ONLY when another 10-digit observation for the same unit proves
 *   a single unambiguous area code.
 * - Marks a phone `confirmed` with label `'office phone'` when at least two independent sources
 *   agree, or when one source agrees with the unit's official home page.
 * - Keeps a single-source phone as `single_source` with its plain desk label, and drops any
 *   unconfirmed `publish_alone: false` observation rather than emitting a `held` row.
 * - Populates `source_key`, `official_role`, and `recipient_title` matching schema revision 35.
 */
export function confirmPhoneContacts(
  observations: readonly PhoneObservation[],
): PhoneConfirmationResult {
  const provenAreaCodes = new Map<string, Set<string>>();
  const pendingSevenDigit: {
    readonly obs: PhoneObservation;
    readonly local7: string;
    readonly canonicalUrl: string;
  }[] = [];
  const byOwner = new Map<string, ValidObservation[]>();
  let rejectedCount = 0;

  for (const obs of observations) {
    const canonicalUrl = isSafeObservation(obs);
    if (canonicalUrl === null) {
      rejectedCount += 1;
      continue;
    }
    const normalized = normaliseUsPhone(obs.raw_phone);
    if (normalized !== null) {
      const unitKey = unitKeyOf(obs);
      const codes = provenAreaCodes.get(unitKey) ?? new Set<string>();
      codes.add(normalized.slice(0, 3));
      provenAreaCodes.set(unitKey, codes);

      const ownerKey = `${obs.owner_kind}\0${obs.owner_key}`;
      const list = byOwner.get(ownerKey) ?? [];
      list.push({ ...obs, normalized_phone: normalized, canonical_source_url: canonicalUrl });
      byOwner.set(ownerKey, list);
      continue;
    }
    const local7 = extractSevenDigitPhone(obs.raw_phone);
    if (local7 !== null) {
      pendingSevenDigit.push({ obs, local7, canonicalUrl });
      continue;
    }
    rejectedCount += 1;
  }

  for (const { obs, local7, canonicalUrl } of pendingSevenDigit) {
    const codes = provenAreaCodes.get(unitKeyOf(obs));
    if (codes === undefined || codes.size !== 1) {
      rejectedCount += 1;
      continue;
    }
    const areaCode = [...codes][0];
    const resolved = areaCode === undefined ? null : normaliseUsPhone(`${areaCode}${local7}`);
    if (resolved === null) {
      rejectedCount += 1;
      continue;
    }
    const ownerKey = `${obs.owner_kind}\0${obs.owner_key}`;
    const list = byOwner.get(ownerKey) ?? [];
    list.push({ ...obs, normalized_phone: resolved, canonical_source_url: canonicalUrl });
    byOwner.set(ownerKey, list);
  }

  const contacts: ContactPoint[] = [];
  const verificationQueue: HomepageVerificationItem[] = [];
  let heldCount = 0;

  const ownerKeys = [...byOwner.keys()].sort(byteOrder);
  for (const compositeKey of ownerKeys) {
    const ownerObs = byOwner.get(compositeKey);
    if (ownerObs === undefined || ownerObs.length === 0) continue;

    const byPhone = new Map<string, ValidObservation[]>();
    for (const obs of ownerObs) {
      const list = byPhone.get(obs.normalized_phone) ?? [];
      list.push(obs);
      byPhone.set(obs.normalized_phone, list);
    }

    const groups = [...byPhone.entries()]
      .sort(([a], [b]) => byteOrder(a, b))
      .map(([phone, list]) => buildGroup(phone, list));

    const hasDisagreement = groups.length > 1;
    const winner = hasDisagreement ? pickDisagreementWinner(groups) : groups[0];
    if (winner === undefined) continue;

    const representative = pickRepresentative(
      winner,
      hasDisagreement && winner.newestStateCheckedAt !== null,
    );
    const formattedPhone = formatUsPhone(winner.normalized_phone);

    // Never emit held rows: if a single-source winner is marked publish_alone=false, drop it.
    if (!winner.isConfirmed && !winner.canPublishAlone) {
      heldCount += 1;
      continue;
    }

    const confirmation: ContactPoint['confirmation'] = winner.isConfirmed
      ? 'confirmed'
      : 'single_source';
    const explicitLabel =
      representative.label.trim() === '' ? 'contact on file' : representative.label.trim();
    const label = confirmation === 'confirmed' ? 'office phone' : explicitLabel;

    contacts.push(
      buildContactPoint({
        owner_kind: representative.owner_kind,
        owner_key: representative.owner_key,
        official_role: representative.official_role ?? null,
        kind: 'phone',
        value: formattedPhone,
        label,
        source_id: representative.source_id,
        source_url: representative.canonical_source_url,
        quote: representative.quote,
        checked_at: representative.checked_at,
        confirmation,
        agreeing_sources: [...winner.sourceIds],
        recipient_title: null,
      }),
    );

    if (hasDisagreement) {
      verificationQueue.push({
        owner_kind: representative.owner_kind,
        owner_key: representative.owner_key,
        homepage_url: findHomepageUrl(ownerObs),
        competing_numbers: groups.map((group) => ({
          normalized_phone: group.normalized_phone,
          formatted_phone: formatUsPhone(group.normalized_phone),
          source_ids: group.sourceIds,
          newest_checked_at: group.newestCheckedAt,
        })),
        selected_phone: formattedPhone,
        selected_source_id: representative.source_id,
        reason: 'source_disagreement',
      });
    }
  }

  return { contacts, verificationQueue, rejectedCount, heldCount };
}
