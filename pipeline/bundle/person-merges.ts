// Proof-gated person merge rows for full bundles (B-person_merges). Only pairs backed by an
// official shared identifier or a single official page naming both records are emitted; every
// unproven or multi-seat-board pair is refused and counted, and no retired old_key may remain in
// the edition's people file.
import { BPersonMergeSchema, personPairKey, personalHits } from '@citizenrun/shared';
import type { BOffice, BOfficeholder, BPerson, BPersonMerge, PairProof } from '@citizenrun/shared';
import type { ManifestCheck } from './checks.ts';

/** Only explicit identifier or official-page proofs may emit a person_merges row. */
export const ACCEPTED_MERGE_PROOFS: ReadonlySet<PairProof> = new Set([
  'shared_id',
  'official_page',
]);

/** Candidate person merge evaluated by the bundle writer's proof gate. */
export type PersonMergeCandidate = {
  readonly old_key: string;
  readonly new_key: string;
  readonly proof: PairProof | null;
  readonly source_url: string | null;
  readonly quote: string | null;
  readonly former_surname?: string | null;
  /** Optional office where the pair was proposed, used to reject multi-seat seat matching. */
  readonly office_key?: string | null;
  /** True when the candidate originated only from holding the same office in the same week. */
  readonly same_office_same_week?: boolean;
};

export type PersonMergeRefusalReason =
  | 'same_key'
  | 'not_proven'
  | 'multi_seat_board'
  | 'one_seat_only'
  | 'missing_evidence'
  | 'personal_data'
  | 'still_listed'
  | 'target_missing'
  | 'duplicate'
  | 'chain';

export type PersonMergesContext = {
  readonly people: readonly Pick<BPerson, 'source_key'>[];
  readonly offices?: readonly Pick<
    BOffice,
    'source_key' | 'seats' | 'body_size' | 'placeholder' | 'seat_count_known' | 'seats_known'
  >[];
  readonly officeholders?: readonly Pick<BOfficeholder, 'office_key' | 'person_key' | 'until'>[];
};

export type PersonMergesResult = {
  readonly rows: readonly BPersonMerge[];
  readonly refusedCount: number;
  readonly refusedByReason: Readonly<Record<string, number>>;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function isMultiSeatOffice(
  office:
    | Pick<
        BOffice,
        'source_key' | 'seats' | 'body_size' | 'placeholder' | 'seat_count_known' | 'seats_known'
      >
    | undefined,
): boolean {
  if (office === undefined) return false;
  return (
    office.placeholder ||
    office.seats > 1 ||
    (office.body_size !== null && office.body_size > 1) ||
    office.seat_count_known === false ||
    office.seats_known === false
  );
}

/**
 * Merges candidate lists for the same `(old_key, new_key)` pair, preferring an explicit
 * `shared_id` or `official_page` proof over an unproven seat-only proposal.
 */
export function combinePersonMergeCandidates(
  ...groups: readonly (readonly PersonMergeCandidate[] | undefined)[]
): PersonMergeCandidate[] {
  const byPair = new Map<string, PersonMergeCandidate>();
  for (const group of groups) {
    for (const candidate of group ?? []) {
      const key = personPairKey(candidate.old_key, candidate.new_key);
      const existing = byPair.get(key);
      if (existing === undefined) {
        byPair.set(key, candidate);
        continue;
      }
      const existingProven = existing.proof !== null && ACCEPTED_MERGE_PROOFS.has(existing.proof);
      const nextProven = candidate.proof !== null && ACCEPTED_MERGE_PROOFS.has(candidate.proof);
      if (!existingProven && nextProven) {
        byPair.set(key, candidate);
      }
    }
  }
  return [...byPair.values()];
}

/**
 * Evaluates candidate person merges against the strict proof gate and the edition's emitted
 * `people` and `offices` tables.
 */
export function buildPersonMerges(
  candidates: readonly PersonMergeCandidate[],
  ctx: PersonMergesContext,
): PersonMergesResult {
  const peopleKeys = new Set(ctx.people.map((person) => person.source_key));
  const officeByKey = new Map((ctx.offices ?? []).map((office) => [office.source_key, office]));
  const officesByPerson = new Map<string, Set<string>>();
  for (const holder of ctx.officeholders ?? []) {
    const set = officesByPerson.get(holder.person_key) ?? new Set<string>();
    set.add(holder.office_key);
    officesByPerson.set(holder.person_key, set);
  }

  const refused: Record<string, number> = {};
  let refusedCount = 0;
  const refuse = (reason: PersonMergeRefusalReason): void => {
    refused[reason] = (refused[reason] ?? 0) + 1;
    refusedCount += 1;
  };

  const touchesMultiSeatBoard = (candidate: PersonMergeCandidate): boolean => {
    if (candidate.office_key !== undefined && candidate.office_key !== null) {
      if (isMultiSeatOffice(officeByKey.get(candidate.office_key))) return true;
    }
    const oldOffices = officesByPerson.get(candidate.old_key);
    const newOffices = officesByPerson.get(candidate.new_key);
    if (oldOffices !== undefined && newOffices !== undefined) {
      for (const officeKey of oldOffices) {
        if (newOffices.has(officeKey) && isMultiSeatOffice(officeByKey.get(officeKey))) {
          return true;
        }
      }
    }
    return false;
  };

  const ordered = [...candidates].sort(
    (a, b) => byteOrder(a.old_key, b.old_key) || byteOrder(a.new_key, b.new_key),
  );

  const accepted: BPersonMerge[] = [];
  const seenOld = new Set<string>();

  for (const candidate of ordered) {
    if (
      candidate.old_key === '' ||
      candidate.new_key === '' ||
      candidate.old_key === candidate.new_key
    ) {
      refuse('same_key');
      continue;
    }

    if (candidate.proof === null || !ACCEPTED_MERGE_PROOFS.has(candidate.proof)) {
      if (touchesMultiSeatBoard(candidate)) {
        refuse('multi_seat_board');
      } else if (candidate.proof === 'one_seat' || candidate.same_office_same_week === true) {
        refuse('one_seat_only');
      } else {
        refuse('not_proven');
      }
      continue;
    }

    if (candidate.source_url === null || candidate.quote === null) {
      refuse('missing_evidence');
      continue;
    }

    const parsed = BPersonMergeSchema.safeParse({
      source_key: personPairKey(candidate.old_key, candidate.new_key),
      old_key: candidate.old_key,
      new_key: candidate.new_key,
      proof: candidate.proof,
      source_url: candidate.source_url,
      quote: candidate.quote,
      former_surname: candidate.former_surname ?? null,
    });
    if (!parsed.success) {
      refuse('missing_evidence');
      continue;
    }

    if (personalHits('person_merges', parsed.data).length > 0) {
      refuse('personal_data');
      continue;
    }

    if (peopleKeys.has(parsed.data.old_key)) {
      refuse('still_listed');
      continue;
    }

    if (!peopleKeys.has(parsed.data.new_key)) {
      refuse('target_missing');
      continue;
    }

    if (seenOld.has(parsed.data.old_key)) {
      refuse('duplicate');
      continue;
    }

    seenOld.add(parsed.data.old_key);
    accepted.push(parsed.data);
  }

  // Reject any pair that forms a chain (an old_key also targeted as a new_key).
  const acceptedOld = new Set(accepted.map((row) => row.old_key));
  const acceptedNew = new Set(accepted.map((row) => row.new_key));
  const rows: BPersonMerge[] = [];
  for (const row of accepted) {
    if (acceptedOld.has(row.new_key) || acceptedNew.has(row.old_key)) {
      refuse('chain');
      continue;
    }
    rows.push(row);
  }

  rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
  return { rows, refusedCount, refusedByReason: refused };
}

/** Non-blocking manifest check summarizing person_merges counts without person names or keys. */
export function personMergesCheck(result: PersonMergesResult): ManifestCheck {
  const parts = [`emitted=${String(result.rows.length)}`, `refused=${String(result.refusedCount)}`];
  for (const [reason, count] of Object.entries(result.refusedByReason).sort(([a], [b]) =>
    byteOrder(a, b),
  )) {
    parts.push(`${reason}=${String(count)}`);
  }
  return { name: 'person_merges', passed: true, detail: parts.join(' ').slice(0, 2000) };
}
