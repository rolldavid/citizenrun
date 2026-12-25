// Cross-source confirmation for official-office telephone numbers. Normalises U.S. numbers to
// 10 NANP digits, confirms numbers supported by two or more independent sources or by one source
// plus the unit's official home page, keeps single-source numbers with their explicit source
// label, and resolves disagreements by keeping the newest state-register value while queueing a
// home-page verification check.
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { formatUsPhone, normaliseUsPhone } from './schema.ts';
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
  /** Label shown when the phone is backed by only one source (e.g., "water office"). */
  readonly label: string;
  readonly source_tier: PhoneSourceTier;
  /**
   * Optional lineage identifier so two feeds that copy the same upstream file count as a single
   * independent source rather than falsely confirming each other.
   */
  readonly independence_group?: string;
  /** Official unit home page URL, carried onto the verification queue when sources disagree. */
  readonly homepage_url?: string | null;
  /** Set false for sources that must not publish alone and only serve as a corroborating proof. */
  readonly publish_alone?: boolean;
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
};

type ValidObservation = PhoneObservation & { readonly normalized_phone: string };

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

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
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
    if (obs.source_tier === 'official_homepage') return obs.source_url;
  }
  for (const obs of observations) {
    if (
      obs.homepage_url !== undefined &&
      obs.homepage_url !== null &&
      SafeUrlSchema.safeParse(obs.homepage_url).success
    ) {
      return obs.homepage_url;
    }
  }
  return null;
}

/**
 * Reconciles telephone observations across sources for each owner.
 *
 * - Normalises every U.S. phone to 10 digits and drops invalid / emergency numbers.
 * - Marks a phone `confirmed` with label `'office phone'` when at least two independent sources
 *   agree, or when one source agrees with the unit's official home page.
 * - Keeps a single-source phone as `single_source` with its explicit label (or `held` when the
 *   source has `publish_alone: false`).
 * - On disagreement across sources for the same owner, keeps the newest state-register value
 *   (falling back to highest-evidence / newest source when no state register exists) and emits a
 *   home-page verification queue item.
 */
export function confirmPhoneContacts(
  observations: readonly PhoneObservation[],
): PhoneConfirmationResult {
  const byOwner = new Map<string, ValidObservation[]>();
  let rejectedCount = 0;

  for (const obs of observations) {
    const normalized = normaliseUsPhone(obs.raw_phone);
    if (
      normalized === null ||
      !SafeUrlSchema.safeParse(obs.source_url).success ||
      !IsoDateSchema.safeParse(obs.checked_at).success
    ) {
      rejectedCount += 1;
      continue;
    }
    const ownerKey = `${obs.owner_kind}\0${obs.owner_key}`;
    const list = byOwner.get(ownerKey) ?? [];
    list.push({ ...obs, normalized_phone: normalized });
    byOwner.set(ownerKey, list);
  }

  const contacts: ContactPoint[] = [];
  const verificationQueue: HomepageVerificationItem[] = [];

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

    const confirmation = winner.isConfirmed
      ? 'confirmed'
      : winner.canPublishAlone
        ? 'single_source'
        : 'held';
    const explicitLabel =
      representative.label.trim() === '' ? 'contact on file' : representative.label.trim();
    const label = confirmation === 'confirmed' ? 'office phone' : explicitLabel;

    contacts.push({
      owner_kind: representative.owner_kind,
      owner_key: representative.owner_key,
      kind: 'phone',
      value: formattedPhone,
      label,
      source_id: representative.source_id,
      source_url: representative.source_url,
      quote: representative.quote,
      checked_at: representative.checked_at,
      confirmation,
      agreeing_sources: [...winner.sourceIds],
    });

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

  return { contacts, verificationQueue, rejectedCount };
}
