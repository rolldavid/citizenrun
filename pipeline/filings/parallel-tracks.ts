// Parallel-track attachment and idempotent lifecycle replay for candidate filings.
// Transport polling stays grouped by jurisdiction while each returned document attaches cleanly to
// its exact election, district, primary, party or independent track, write-in window, runoff, and
// regular or remainder term. Distinct effective events separate registration, filing,
// qualification, ballot placement, withdrawal, reinstatement, and certification; disappearance
// triggers a recheck signal rather than a withdrawal.
import { nameKey } from '@citizenrun/shared';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import type { ParallelTrackWindow } from './windows.ts';

/** Regular full term vs unexpired/remainder term on the same office. */
export type FilingTermClass = 'regular' | 'remainder';

/** Distinct effective lifecycle events for a candidate filing observation. */
export type FilingEffectiveEvent =
  | 'registration'
  | 'filing'
  | 'qualification'
  | 'ballot_placement'
  | 'advancement'
  | 'withdrawal'
  | 'disqualification'
  | 'reinstatement'
  | 'certification'
  | 'recheck_required';

/** Resolved attachment linking one returned filing row to its exact contest and track. */
export type FilingTrackAttachment = {
  readonly officeSlug: string | null;
  readonly electionDate: string;
  readonly contestKind: ElectionKind;
  readonly districtKey: string | null;
  readonly districtText: string | null;
  readonly party: string | null;
  readonly track: string;
  readonly termClass: FilingTermClass;
  readonly effectiveEvent: FilingEffectiveEvent;
};

/** One observation replayed through the filing lifecycle reconciler. */
export type FilingLifecycleObservation = {
  readonly state: string;
  readonly source: string;
  readonly officeHint: string | null;
  readonly electionKind: ElectionKind;
  readonly row: AllowedFilingRow;
  readonly observedAt: string;
  readonly evidenceDigest: string;
  /** Optional explicit track override (e.g. write_in, independent, party_primary). */
  readonly track?: string | null;
  /** Optional explicit term class override. */
  readonly termClass?: FilingTermClass | null;
  /** True when the official source certifies the outcome/nomination. */
  readonly certified?: boolean;
  /** True when a prior candidate was absent from a later snapshot (triggers recheck, never withdrawal). */
  readonly disappeared?: boolean;
};

/** One deduplicated person-in-contest record produced by lifecycle replay. */
export type ReconciledFilingPerson = {
  readonly personContestKey: string;
  readonly state: string;
  readonly officeKey: string;
  readonly electionDate: string;
  readonly contestKind: ElectionKind;
  readonly termClass: FilingTermClass;
  readonly track: string;
  readonly districtText: string | null;
  readonly party: string | null;
  readonly latestName: string;
  readonly status: CandidacyStatusFromFiling;
  readonly effectiveEvent: FilingEffectiveEvent;
  readonly needsRecheck: boolean;
  readonly history: readonly {
    readonly event: FilingEffectiveEvent;
    readonly status: CandidacyStatusFromFiling;
    readonly observedAt: string;
    readonly evidenceDigest: string;
  }[];
};

/** One deduplicated lifecycle alert emitted on state transitions. */
export type FilingLifecycleAlert = {
  readonly alertKey: string;
  readonly personContestKey: string;
  readonly event: FilingEffectiveEvent;
  readonly observedAt: string;
  readonly evidenceDigest: string;
};

const REMAINDER_TERM_RE =
  /\b(?:unexpired|remainder|short\s+term|to\s+fill\s+vacancy|partial\s+term)\b/iu;
const WRITE_IN_RE = /\bwrite[\s-]?in\b/iu;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Infers whether an office/contest text names a remainder (unexpired) term or a regular term. */
export function inferTermClass(
  officeText: string,
  electionKind: ElectionKind,
  explicit?: FilingTermClass | null,
): FilingTermClass {
  if (explicit === 'regular' || explicit === 'remainder') {
    return explicit;
  }
  if (REMAINDER_TERM_RE.test(officeText)) {
    return 'remainder';
  }
  if (electionKind === 'special' && /\b(?:vacancy|unexpired|remainder)\b/iu.test(officeText)) {
    return 'remainder';
  }
  return 'regular';
}

/** Maps a candidacy status (and optional prior status / certification flag) to its effective event. */
export function effectiveEventForStatus(
  status: CandidacyStatusFromFiling,
  opts: {
    readonly priorEvent?: FilingEffectiveEvent | null;
    readonly certified?: boolean;
    readonly disappeared?: boolean;
  } = {},
): FilingEffectiveEvent {
  if (opts.disappeared === true) {
    return 'recheck_required';
  }
  if (opts.certified === true) {
    return 'certification';
  }
  if (
    opts.priorEvent === 'withdrawal' &&
    (status === 'filed' || status === 'qualified' || status === 'on_ballot')
  ) {
    return 'reinstatement';
  }
  switch (status) {
    case 'committee_registered':
      return 'registration';
    case 'filed':
      return 'filing';
    case 'qualified':
      return 'qualification';
    case 'on_ballot':
      return 'ballot_placement';
    case 'advanced':
      return 'advancement';
    case 'withdrawn':
      return 'withdrawal';
    case 'disqualified':
      return 'disqualification';
  }
}

/** Infers the filing track for one document row when matched against open parallel tracks. */
function inferTrackFromRow(input: {
  readonly electionKind: ElectionKind;
  readonly row: AllowedFilingRow;
  readonly explicitTrack?: string | null;
}): string {
  if (
    input.explicitTrack !== undefined &&
    input.explicitTrack !== null &&
    input.explicitTrack !== ''
  ) {
    return input.explicitTrack;
  }
  if (WRITE_IN_RE.test(input.row.office_text)) {
    return 'write_in';
  }
  if (input.electionKind === 'primary_runoff' || input.electionKind === 'general_runoff') {
    return 'runoff';
  }
  if (input.electionKind === 'primary') {
    return input.row.party === null ? 'nonpartisan' : 'party_primary';
  }
  if (input.row.party === 'independent') {
    return 'independent';
  }
  if (input.row.party !== null) {
    return 'party_nomination';
  }
  return 'nonpartisan';
}

/**
 * Attaches one returned filing document to its exact open parallel track (election date, contest
 * kind, district, primary/party/independent/write-in/runoff track, and regular vs remainder term)
 * without collapsing sibling tracks polled in the same jurisdiction request.
 */
export function attachFilingToTrack(
  filing: {
    readonly officeHint: string | null;
    readonly electionKind: ElectionKind;
    readonly row: AllowedFilingRow;
    readonly track?: string | null;
    readonly termClass?: FilingTermClass | null;
    readonly certified?: boolean;
  },
  openTracks: readonly ParallelTrackWindow[],
): FilingTrackAttachment {
  const termClass = inferTermClass(filing.row.office_text, filing.electionKind, filing.termClass);
  const inferredTrack = inferTrackFromRow({
    electionKind: filing.electionKind,
    row: filing.row,
    ...(filing.track === undefined ? {} : { explicitTrack: filing.track }),
  });
  const matching = openTracks.filter(
    (win) =>
      (filing.officeHint === null || win.officeSlug === filing.officeHint) &&
      win.electionDate === filing.row.election_date &&
      (win.contestKind === null || win.contestKind === filing.electionKind) &&
      (win.termClass === undefined || win.termClass === null || win.termClass === termClass),
  );
  const exact =
    matching.find(
      (win) =>
        win.track === inferredTrack &&
        (win.party === undefined || win.party === null || win.party === filing.row.party),
    ) ??
    matching.find((win) => win.track === inferredTrack) ??
    matching.find(
      (win) => win.party === undefined || win.party === null || win.party === filing.row.party,
    ) ??
    matching[0];
  return {
    officeSlug: exact?.officeSlug ?? filing.officeHint,
    electionDate: filing.row.election_date,
    contestKind: filing.electionKind,
    districtKey: exact?.districtKey ?? null,
    districtText: filing.row.district_text,
    party: filing.row.party ?? exact?.party ?? null,
    track: exact?.track ?? inferredTrack,
    termClass: exact?.termClass ?? termClass,
    effectiveEvent: effectiveEventForStatus(
      filing.row.status,
      filing.certified === undefined ? {} : { certified: filing.certified },
    ),
  };
}

function canonicalPersonToken(row: AllowedFilingRow): string {
  const key = nameKey(row.first_name, row.last_name);
  if (key !== null && key !== '') {
    return key;
  }
  return row.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function canonicalOfficeToken(officeHint: string | null, row: AllowedFilingRow): string {
  if (officeHint !== null && officeHint !== '') {
    return officeHint;
  }
  return [row.office_text, row.district_text ?? '']
    .join('|')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Replays a sequence of filing observations (including late withdrawals, corrected filings, and
 * duplicate replays) into one deduplicated person record per contest and zero duplicate alerts.
 * Disappearance emits a `recheck_required` signal and never turns a candidate into a withdrawal.
 */
export function reconcileFilingLifecycle(
  observations: readonly FilingLifecycleObservation[],
  openTracks: readonly ParallelTrackWindow[] = [],
): {
  readonly persons: readonly ReconciledFilingPerson[];
  readonly alerts: readonly FilingLifecycleAlert[];
} {
  const byPerson = new Map<
    string,
    {
      state: string;
      officeKey: string;
      electionDate: string;
      contestKind: ElectionKind;
      termClass: FilingTermClass;
      track: string;
      districtText: string | null;
      party: string | null;
      latestName: string;
      status: CandidacyStatusFromFiling;
      effectiveEvent: FilingEffectiveEvent;
      needsRecheck: boolean;
      history: {
        readonly event: FilingEffectiveEvent;
        readonly status: CandidacyStatusFromFiling;
        readonly observedAt: string;
        readonly evidenceDigest: string;
      }[];
      seenTransitions: Set<string>;
    }
  >();
  const alertsByKey = new Map<string, FilingLifecycleAlert>();

  const ordered = [...observations].sort(
    (a, b) =>
      byteOrder(a.observedAt, b.observedAt) ||
      byteOrder(a.source, b.source) ||
      byteOrder(a.evidenceDigest, b.evidenceDigest),
  );

  for (const obs of ordered) {
    const attachment = attachFilingToTrack(
      {
        officeHint: obs.officeHint,
        electionKind: obs.electionKind,
        row: obs.row,
        ...(obs.track === undefined ? {} : { track: obs.track }),
        ...(obs.termClass === undefined ? {} : { termClass: obs.termClass }),
        ...(obs.certified === undefined ? {} : { certified: obs.certified }),
      },
      openTracks,
    );
    const officeKey = canonicalOfficeToken(attachment.officeSlug, obs.row);
    const personToken = canonicalPersonToken(obs.row);
    const personContestKey = [
      obs.state,
      officeKey,
      attachment.electionDate,
      attachment.contestKind,
      attachment.termClass,
      personToken,
    ].join('|');

    const existing = byPerson.get(personContestKey);
    const observationKey = [
      obs.row.status,
      obs.observedAt,
      obs.evidenceDigest,
      obs.certified === true ? '1' : '0',
      obs.disappeared === true ? '1' : '0',
    ].join('|');
    if (existing !== undefined && existing.seenTransitions.has(observationKey)) {
      continue;
    }
    const event = effectiveEventForStatus(obs.row.status, {
      priorEvent: existing?.effectiveEvent ?? null,
      ...(obs.certified === undefined ? {} : { certified: obs.certified }),
      ...(obs.disappeared === undefined ? {} : { disappeared: obs.disappeared }),
    });

    if (existing === undefined) {
      byPerson.set(personContestKey, {
        state: obs.state,
        officeKey,
        electionDate: attachment.electionDate,
        contestKind: attachment.contestKind,
        termClass: attachment.termClass,
        track: attachment.track,
        districtText: attachment.districtText,
        party: attachment.party,
        latestName: obs.row.name,
        status: obs.row.status,
        effectiveEvent: event,
        needsRecheck: event === 'recheck_required',
        history: [
          {
            event,
            status: obs.row.status,
            observedAt: obs.observedAt,
            evidenceDigest: obs.evidenceDigest,
          },
        ],
        seenTransitions: new Set([observationKey]),
      });
    } else {
      existing.seenTransitions.add(observationKey);
      existing.latestName = obs.row.name;
      existing.party = attachment.party ?? existing.party;
      existing.districtText = attachment.districtText ?? existing.districtText;
      existing.track = attachment.track;
      if (event === 'recheck_required') {
        // Disappearance marks recheck only; prior status is never turned into withdrawal.
        existing.needsRecheck = true;
      } else {
        existing.status = obs.row.status;
        existing.effectiveEvent = event;
        existing.needsRecheck = false;
      }
      existing.history.push({
        event,
        status: existing.status,
        observedAt: obs.observedAt,
        evidenceDigest: obs.evidenceDigest,
      });
    }

    const alertKey = `${personContestKey}|${event}|${obs.observedAt}|${obs.evidenceDigest}`;
    if (!alertsByKey.has(alertKey)) {
      alertsByKey.set(alertKey, {
        alertKey,
        personContestKey,
        event,
        observedAt: obs.observedAt,
        evidenceDigest: obs.evidenceDigest,
      });
    }
  }

  const persons: ReconciledFilingPerson[] = [...byPerson.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([personContestKey, entry]) => ({
      personContestKey,
      state: entry.state,
      officeKey: entry.officeKey,
      electionDate: entry.electionDate,
      contestKind: entry.contestKind,
      termClass: entry.termClass,
      track: entry.track,
      districtText: entry.districtText,
      party: entry.party,
      latestName: entry.latestName,
      status: entry.status,
      effectiveEvent: entry.effectiveEvent,
      needsRecheck: entry.needsRecheck,
      history: entry.history,
    }));

  const alerts = [...alertsByKey.values()].sort((a, b) => byteOrder(a.alertKey, b.alertKey));
  return { persons, alerts };
}
