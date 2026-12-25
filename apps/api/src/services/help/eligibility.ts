import { electionStandsSql, governmentEndedOnSql, officeTodaySql } from '@citizenrun/db';
import type { Db, FlagReader, Tx } from '@citizenrun/db';
import { localDateTimeIn } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { candidateToolsOn } from './candidate-tools.ts';

// L-help-eligibility: who can receive "I'll help" offers (D-095, D-480). A user is a candidate
// through a claimed person with a candidacy or through a public, open, unhidden declaration within
// E-USR-01's 14-day rule, in a state whose candidate tools are on. A run for an office whose
// government has ended, or in an election it will not hold, is over (D-1111).

// "Today" for a stored date: the date wherever the day ends last.
const TODAY_ZONE = 'Pacific/Pago_Pago';
const DECLARATION_GRACE_DAYS = 14;

export type HelpAvailability = { available: true; offered: boolean };

type CandidateRow = { status: string; accepts_help: boolean; states: string[] | null };

/** Whether the user can receive "I'll help" offers now (D-095). False for an unknown id. */
export async function canReceiveOffers(
  tx: Db | Tx,
  flags: FlagReader,
  userId: string,
  now: Date,
): Promise<boolean> {
  const today = localDateTimeIn(TODAY_ZONE, now).date;
  const stands = sql`(${governmentEndedOnSql('j', officeTodaySql(sql`j.timezone`, now))}) is null
              and (e.id is null or ${electionStandsSql('e', 'j')})`;
  // index: users_pkey; people_one_owner; candidacies_person_election_key; declarations_user
  const [row] = await tx.execute<CandidateRow>(
    sql`select u.status, u.accepts_help,
          array(
            select distinct o.state
            from people p
            join candidacies c on c.person_id = p.id
            join elections e on e.id = c.election_id
            join offices o on o.id = e.office_id
            join jurisdictions j on j.id = o.jurisdiction_id
            where p.claimed_by = u.id and p.retired_at is null and p.merged_into is null
              and ${stands}
            union
            select distinct o.state
            from declarations d
            join offices o on o.id = d.office_id
            join jurisdictions j on j.id = o.jurisdiction_id
            left join elections e on e.id = d.election_id
            where d.user_id = u.id and d.is_public and d.ended_at is null and d.hidden_at is null
              and (d.candidacy_id is not null or e.filing_deadline is null
                   or e.filing_deadline + ${DECLARATION_GRACE_DAYS}::int >= ${today}::date)
              and ${stands}
          ) as states
        from users u
        where u.id = ${userId}::uuid`,
    'objects',
  );
  if (row === undefined || row.status !== 'active' || !row.accepts_help) {
    return false;
  }
  for (const state of row.states ?? []) {
    if (await candidateToolsOn(flags, state)) {
      return true;
    }
  }
  return false;
}

/** UserProfile.help and PersonDetail.help: null when the viewer is the target or the target cannot receive offers; offered is false when logged out. */
export async function helpAvailability(
  tx: Db | Tx,
  flags: FlagReader,
  input: { viewerId: string | null; targetUserId: string; now: Date },
): Promise<HelpAvailability | null> {
  const { viewerId, targetUserId, now } = input;
  if (viewerId === targetUserId || !(await canReceiveOffers(tx, flags, targetUserId, now))) {
    return null;
  }
  if (viewerId === null) {
    return { available: true, offered: false };
  }
  // index: help_offers_pkey
  const [row] = await tx.execute<{ offered: boolean }>(
    sql`select exists (
          select 1 from help_offers
          where user_id = ${viewerId}::uuid and candidate_user_id = ${targetUserId}::uuid
            and withdrawn_at is null
        ) as offered`,
    'objects',
  );
  return { available: true, offered: row?.offered === true };
}
