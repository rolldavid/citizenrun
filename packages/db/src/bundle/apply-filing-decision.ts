import { AllowedFilingRowSchema, localDateTimeIn } from '@citizenrun/shared';
import type { MatchFeatures } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { attachFiling, insertAliases, insertFilingPerson } from './match-candidacy.ts';
import type { ChangeRecorder } from './match-changes.ts';
import { historyWith } from './match-status.ts';
import { rowSuppressed } from './suppressions.ts';

export type { ChangeRecorder } from './match-changes.ts';

// L-apply-filing-decision: the core of the admin's filing decision, inside the caller's
// transaction, the one core the admin route and the worker's re-application of a stored decision
// share. It enqueues nothing.

export type FilingDecision =
  | { action: 'match'; officeId: string; electionId: string; personId: string }
  | {
      action: 'create';
      officeId: string;
      electionId: string;
      person: {
        name: string;
        firstName: string | null;
        middleName: string | null;
        lastName: string | null;
        suffix: string | null;
        party: string | null;
      };
    }
  | { action: 'match_result'; candidacyId: string }
  | { action: 'reject' };

export type FilingDecisionErrorCode =
  'not_found' | 'person_unavailable' | 'action_not_allowed' | 'candidacy_closed';

/** A decision the core refuses; the admin route maps the code to its error envelope. */
export class FilingDecisionError extends Error {
  override readonly name = 'FilingDecisionError';
  readonly code: FilingDecisionErrorCode;

  constructor(code: FilingDecisionErrorCode) {
    super(code);
    this.code = code;
  }
}

const ADMIN_MATCH_CONFIDENCE = 1; // L-filing-match-decision
const DATE_ZONE = 'Pacific/Pago_Pago'; // T-candidacy_filings

type UnmatchedRow = { id: string; filing_key: string; kind: string; source: string; raw: unknown };

async function lockedRow(tx: Db | Tx, unmatchedId: string): Promise<UnmatchedRow> {
  // index: unmatched_filings_pkey
  const [row] = await tx.execute<UnmatchedRow>(
    sql`select id, filing_key, kind, source, raw from unmatched_filings
        where id = ${unmatchedId}::uuid for update`,
    'objects',
  );
  if (row === undefined) {
    throw new FilingDecisionError('not_found');
  }
  return row;
}

// The person a decision names: an admin's must be live and under no takedown; the worker follows a merge to the end.
async function livePerson(tx: Db | Tx, personId: string, follow: boolean): Promise<string> {
  let id = personId;
  const seen = new Set<string>();
  for (;;) {
    // index: people_pkey; suppressions_target_key
    const [person] = await tx.execute<{ merged_into: string | null; retired: boolean }>(
      sql`select p.merged_into,
                 (p.retired_at is not null or ${rowSuppressed('people', sql`p.source_key`)}) as retired
          from people p where p.id = ${id}::uuid`,
      'objects',
    );
    if (person === undefined) {
      throw new FilingDecisionError('not_found');
    }
    if (person.merged_into === null) {
      if (person.retired) {
        throw new FilingDecisionError('person_unavailable');
      }
      return id;
    }
    if (!follow || seen.has(id)) {
      throw new FilingDecisionError('person_unavailable');
    }
    seen.add(id);
    id = person.merged_into;
  }
}

async function checkElection(tx: Db | Tx, officeId: string, electionId: string): Promise<void> {
  // index: elections_pkey; offices_pkey
  const [found] = await tx.execute<{ id: string }>(
    sql`select e.id from elections e join offices o on o.id = e.office_id
        where e.id = ${electionId}::uuid and o.id = ${officeId}::uuid`,
    'objects',
  );
  if (found === undefined) {
    throw new FilingDecisionError('not_found');
  }
}

type ResultRaw = { winner: unknown; election_date: unknown; source_url: unknown };

function resultRaw(raw: unknown): ResultRaw {
  const value = (raw ?? {}) as Record<string, unknown>;
  return { winner: value.winner, election_date: value.election_date, source_url: value.source_url };
}

async function closeCandidacy(
  tx: Db | Tx,
  row: UnmatchedRow,
  candidacyId: string,
  now: Date,
  record: ChangeRecorder | null,
): Promise<{ personId: string; officeId: string }> {
  // index: candidacies_pkey; elections_pkey
  const [candidacy] = await tx.execute<{
    person_id: string;
    status: string;
    status_history: unknown;
    election_date: string;
    office_id: string;
  }>(
    sql`select c.person_id, c.status, c.status_history, e.election_date::text as election_date,
               e.office_id
        from candidacies c join elections e on e.id = c.election_id
        where c.id = ${candidacyId}::uuid
        for update of c`,
    'objects',
  );
  if (candidacy === undefined) {
    throw new FilingDecisionError('not_found');
  }
  const raw = resultRaw(row.raw);
  if (candidacy.election_date !== raw.election_date) {
    throw new FilingDecisionError('action_not_allowed');
  }
  if (candidacy.status === 'won' || candidacy.status === 'lost') {
    throw new FilingDecisionError('candidacy_closed');
  }
  if (raw.winner !== true && raw.winner !== false) {
    throw new FilingDecisionError('action_not_allowed');
  }
  const status = raw.winner ? 'won' : 'lost';
  const history = historyWith(candidacy.status_history, {
    status,
    on: candidacy.election_date,
    source_url: typeof raw.source_url === 'string' ? raw.source_url : null,
  });
  await tx.execute(
    sql`update candidacies
        set status = ${status}, status_history = ${JSON.stringify(history)}::jsonb
        where id = ${candidacyId}::uuid`,
  );
  await record?.({
    table: 'candidacies',
    rowKey: { id: candidacyId },
    op: 'update',
    before: { status: candidacy.status, status_history: candidacy.status_history },
  });
  // index: declarations_candidacy
  const ended = await tx.execute<{ id: string }>(
    sql`update declarations set ended_at = ${now.toISOString()}::timestamptz
        where candidacy_id = ${candidacyId}::uuid and ended_at is null
        returning id`,
    'objects',
  );
  for (const declaration of ended) {
    await record?.({
      table: 'declarations',
      rowKey: { id: declaration.id },
      op: 'update',
      before: { ended_at: null },
    });
  }
  return { personId: candidacy.person_id, officeId: candidacy.office_id };
}

/** Applies one decision on an unmatched_filings row inside the caller's transaction; enqueues nothing. */
export async function applyFilingDecision(
  tx: Db | Tx,
  input: {
    unmatchedId: string;
    decision: FilingDecision;
    /** The admin; null when the worker re-applies a stored decision. */
    decidedBy: string | null;
    /** The nine features of D-291 from matchFeatures; null for match_result, reject, and a create with no suggested person. */
    features: MatchFeatures | null;
    now: Date;
    /** When the list with the filing was read; `now` when the caller does not know. */
    seenAt?: Date;
    /** Records every write in bundle_changes: the worker's re-application inside a bundle's match. */
    recordChange?: ChangeRecorder;
  },
): Promise<{
  resolution: 'matched' | 'created' | 'rejected';
  personId: string | null;
  candidacyId: string | null;
  candidacyCreated: boolean;
}> {
  const { decision, now } = input;
  const record = input.recordChange ?? null;
  const row = await lockedRow(tx, input.unmatchedId);
  const today = localDateTimeIn(DATE_ZONE, now).date;
  let resolution: 'matched' | 'created' | 'rejected';
  let personId: string | null = null;
  let officeId: string | null = null;
  let candidacyId: string | null = null;
  let candidacyCreated = false;

  if (decision.action === 'match' || decision.action === 'create') {
    if (row.kind !== 'filing') {
      throw new FilingDecisionError('action_not_allowed');
    }
    const raw = AllowedFilingRowSchema.parse(row.raw);
    await checkElection(tx, decision.officeId, decision.electionId);
    if (decision.action === 'match') {
      personId = await livePerson(tx, decision.personId, input.decidedBy === null);
      resolution = 'matched';
    } else {
      const p = decision.person;
      const named = await insertFilingPerson(tx, {
        filingKey: row.filing_key,
        name: p.name,
        first: p.firstName ?? raw.first_name,
        middle: p.middleName ?? raw.middle_name,
        last: p.lastName ?? raw.last_name,
        suffix: p.suffix ?? raw.suffix,
        party: p.party ?? raw.party,
        createdBy: 'admin',
        record,
      });
      if (named.id === null) {
        throw new FilingDecisionError('person_unavailable');
      }
      personId = named.id;
      resolution = 'created';
    }
    officeId = decision.officeId;
    const attached = await attachFiling(tx, {
      filing: { filingKey: row.filing_key, source: row.source, raw },
      personId,
      electionId: decision.electionId,
      matchConfidence: ADMIN_MATCH_CONFIDENCE,
      seenAt: input.seenAt ?? now,
      today,
      record,
    });
    candidacyId = attached.candidacyId;
    candidacyCreated = attached.created;
    await insertAliases(tx, personId, [raw.name], record);
  } else if (decision.action === 'match_result') {
    if (row.kind !== 'result') {
      throw new FilingDecisionError('action_not_allowed');
    }
    const closed = await closeCandidacy(tx, row, decision.candidacyId, now, record);
    personId = closed.personId;
    officeId = closed.officeId;
    candidacyId = decision.candidacyId;
    resolution = 'matched';
  } else {
    resolution = 'rejected';
  }

  if (input.decidedBy !== null) {
    const features =
      decision.action === 'match' || decision.action === 'create' ? input.features : null;
    // index: unmatched_filings_pkey
    await tx.execute(
      sql`update unmatched_filings
          set resolution = ${resolution}, office_id = ${officeId}::uuid,
              person_id = ${personId}::uuid, decided_by = ${input.decidedBy}::uuid,
              resolved_at = ${now.toISOString()}::timestamptz,
              features = ${features === null ? null : JSON.stringify(features)}::jsonb
          where id = ${row.id}::uuid`,
    );
  }
  return { resolution, personId, candidacyId, candidacyCreated };
}
