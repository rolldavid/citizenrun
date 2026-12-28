import type { Tx } from '@citizenrun/db';
import {
  ApiError,
  LIMITS,
  emailMatchesSite,
  isFirstDay,
  newId,
  parseSafeUrl,
  uuidFloor,
} from '@citizenrun/shared';
import type { ClaimPersonBody, ClaimPersonResponse } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { candidateToolsOn } from '../help/candidate-tools.ts';
import { newClaimCode } from './claim-code.ts';
import { personRowOf } from './person-row.ts';
import { personToolsState } from './tools-state.ts';

// E-PPL-05: a claim on a candidate's profile, waiting for an admin (D-798). The checks run in
// the contract's order, the first failing one answering. The website, the sender address and the
// evidence are never logged, and only the claimant is answered the code (D-403, D-798).

const DAY_MS = 24 * 60 * 60 * 1000;
const SECOND_MS = 1000;
const CLAIM_WINDOW_MS = 30 * DAY_MS;

/** The claimant and the account age the first-day rule reads. */
export type ClaimViewer = { userId: string; createdAt: Date };

type ClaimFacts = {
  hasCandidacy: boolean;
  personApproved: boolean;
  userApproved: boolean;
  userPending: boolean;
};

async function claimFacts(tx: Tx, personId: string, userId: string): Promise<ClaimFacts> {
  // index: candidacies_person_election_key (person prefix), claims_one_approved_person,
  // claims_one_approved_user, claims_one_pending
  const rows = await tx.execute<ClaimFacts>(
    sql`select exists (select 1 from candidacies where person_id = ${personId}::uuid)
                 as "hasCandidacy",
               exists (select 1 from claims
                       where person_id = ${personId}::uuid and status = 'approved')
                 as "personApproved",
               exists (select 1 from claims
                       where user_id = ${userId}::uuid and status = 'approved')
                 as "userApproved",
               exists (select 1 from claims
                       where user_id = ${userId}::uuid and status = 'pending')
                 as "userPending"`,
    'objects',
  );
  const row = rows[0];
  if (row === undefined) {
    throw new Error('The claim facts query returned no row.');
  }
  return row;
}

/** The seconds until the oldest claim of the last 30 days leaves the window, or null under the limit. */
async function claimLimitWait(tx: Tx, userId: string, now: Date): Promise<number | null> {
  // index: claims_user
  const rows = await tx.execute<{ n: number; oldest: string | null }>(
    sql`select count(*)::int as n,
               to_char(min(created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as oldest
        from claims
        where user_id = ${userId}::uuid
          and id >= ${uuidFloor(new Date(now.getTime() - CLAIM_WINDOW_MS))}::uuid`,
    'objects',
  );
  const row = rows[0];
  if (row === undefined || row.n < LIMITS.claimsPer30Days) {
    return null;
  }
  const oldestMs = row.oldest === null ? now.getTime() : new Date(row.oldest).getTime();
  return Math.max(1, Math.ceil((oldestMs + CLAIM_WINDOW_MS - now.getTime()) / SECOND_MS));
}

/** E-PPL-05: writes one pending claim and answers its code and the claims address. */
export async function claimPerson(
  deps: Deps,
  input: { viewer: ClaimViewer; personId: string; body: ClaimPersonBody; now: Date },
): Promise<ClaimPersonResponse> {
  const { viewer, body, now } = input;
  // Claims are off while the claims address is unset; nothing is read (D-798).
  const sendTo = deps.env.CLAIMS_EMAIL;
  if (sendTo === null) {
    throw new ApiError('unavailable');
  }
  const flags = await flagsOf(deps).readAhead();
  return deps.db.transaction(async (tx) => {
    // One claim at a time per user, so the 30-day count below is exact.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('claims:' || ${viewer.userId}::text, 0))`,
    );
    // A load that is joining this page to another holds it: the claim waits, and is then read, and
    // written, for the page that stands.
    // index: people_pkey
    await tx.execute(sql`select 1 from people where id = ${input.personId}::uuid for key share`);
    const person = await personRowOf(tx, input.personId);
    if (!(await candidateToolsOn(flags, await personToolsState(tx, person.id, now)))) {
      throw new ApiError('candidate_tools_off');
    }
    const site = parseSafeUrl(body.website);
    if (site === null) {
      throw new ApiError('link_invalid', { fields: { website: 'invalid_format' } });
    }
    if (!emailMatchesSite(body.senderEmail, site.domain)) {
      throw new ApiError('claim_email_domain_mismatch', {
        fields: { senderEmail: 'invalid_value' },
      });
    }
    if (isFirstDay(viewer.createdAt, now)) {
      throw new ApiError('account_too_new');
    }
    const facts = await claimFacts(tx, person.id, viewer.userId);
    if (!facts.hasCandidacy) {
      throw new ApiError('not_a_candidate');
    }
    if (facts.personApproved) {
      throw new ApiError('already_claimed');
    }
    if (facts.userApproved) {
      throw new ApiError('already_owner');
    }
    if (facts.userPending) {
      throw new ApiError('claim_pending');
    }
    const wait = await claimLimitWait(tx, viewer.userId, now);
    if (wait !== null) {
      throw new ApiError('claim_limit', { retryAfterSeconds: wait });
    }
    const code = newClaimCode();
    // index: claims_one_pending
    const inserted = await tx.execute<{ id: string }>(
      sql`insert into claims (id, user_id, person_id, evidence, website, sender_email, code, created_at)
          values (${newId()}::uuid, ${viewer.userId}::uuid, ${person.id}::uuid,
                  ${body.evidence ?? null}, ${site.url}, ${body.senderEmail}, ${code},
                  ${now.toISOString()}::timestamptz)
          on conflict (user_id) where status = 'pending' do nothing
          returning id`,
      'objects',
    );
    const row = inserted[0];
    if (row === undefined) {
      throw new ApiError('claim_pending');
    }
    return { id: row.id, status: 'pending', code, sendTo };
  });
}
