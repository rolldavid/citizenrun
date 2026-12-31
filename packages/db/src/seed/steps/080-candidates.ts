import { civicId, personSlug } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../../client.ts';
import {
  claimDecisionRow,
  claimPromptRow,
  helpOfferRow,
  newFilingRow,
} from '../../notifications/storage.ts';
import type { NotificationRowInput } from '../../notifications/storage.ts';
import { notifications } from '../../schema/notifications.ts';
import { claims, declarations, helpOffers } from '../../schema/social.ts';
import { buildSuggestionsFor } from '../../sql/suggestions.ts';
import { SEED_USER_IDS, seedId } from '../ids.ts';
import type { SeedUserKey } from '../ids.ts';
import { SeedError } from '../step.ts';
import type { SeedContext, SeedStep } from '../index.ts';

// Seed step 080-candidates (TEST-seed-candidates): one invented candidate in the race of the first
// sample candidacy in Durham or Orange County, one approved claim by seed_user_09 on that candidate,
// the candidate's three owner links, five help offers, one setting and four notifications, all dated
// from the anchor. A sample with no candidacy at all gets the no-candidacy form: no candidate, the
// offers go to seed_user_02, only the help_offer notification is written and one warn line names the
// missing owner input. Nobody in the sample is ever claimed: they are real people, and a claim is
// invented. The step writes no other civic row. Step 060 builds the suggestions
// before this step runs, and the build leaves out a user who owns a claimed person, so the step
// rebuilds the seed users' suggestions whenever it writes or clears an owner: a first run and a
// re-run then leave the same rows. Logs carry counts only.

const STEP_NAME = '080-candidates';
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** The filing that only the seed makes, and the candidate it names: nobody of the sample. */
const FILING_KEY = 'seed:080-candidates:1';
const PERSON_KEY = `filing:${FILING_KEY}`;
const SEED_CANDIDATE = {
  personId: civicId('people', PERSON_KEY),
  candidacyId: civicId('candidacies', FILING_KEY),
  name: 'Seed Candidate',
  firstName: 'Seed',
  lastName: 'Candidate',
} as const;

/** The claimed person's three owner links (example.test is the synthetic seed domain). */
const SEED_CANDIDATE_LINKS = {
  website: 'https://example.test/seed-candidate',
  donateUrl: 'https://example.test/seed-candidate/donate',
  volunteerUrl: 'https://example.test/seed-candidate/volunteer',
} as const;

/** The claim's proof by email (D-798): the campaign's website, the sender address and the code. */
const SEED_CLAIM = {
  website: 'https://example.test/seed-candidate',
  senderEmail: 'seed-candidate@example.test',
  code: 'SEED-9999',
} as const;

/** The offerers, in offer order; user 11 is in the block pair and makes no offer. */
const OFFERERS = [10, 12, 13, 14, 15] as const;

/** The notification types this step owns for the seed users; no earlier step writes them. */
export const CANDIDATE_NOTIFICATION_TYPES = [
  'new_filing',
  'claim_prompt',
  'claim_decision',
  'help_offer',
] as const;

type Candidacy = { id: string; personId: string; electionId: string; officeId: string };
/** The race the invented candidate joins, and the day the sample's own candidate in it filed. */
type Race = { electionId: string; officeId: string; filedOn: string | null };

function userId(key: SeedUserKey): string {
  return SEED_USER_IDS[key];
}

function offererId(n: number): string {
  return SEED_USER_IDS[String(n).padStart(2, '0') as SeedUserKey]; // 10 to 15 are keys
}

function at(anchor: Date, offsetMs: number): Date {
  return new Date(anchor.getTime() + offsetMs);
}

/**
 * The race of the first sample candidacy by filing key whose office's district label point lies in
 * one of `counties` (state and county name); geometry is read inside SQL only.
 */
async function firstRaceIn(
  tx: Tx,
  counties: ReadonlyArray<readonly [string, string]>,
): Promise<Race | undefined> {
  const match = sql.join(
    counties.map(([state, name]) => sql`(cj.state = ${state} and cty.name = ${name})`),
    sql` or `,
  );
  const [row] = await tx.execute<Race>(
    sql`select c.election_id::text as "electionId", e.office_id::text as "officeId",
               c.filed_on::text as "filedOn"
        from candidacies c
        join elections e on e.id = c.election_id
        join offices o on o.id = e.office_id
        join districts d on d.id = o.district_id
        join districts cty on cty.level = 'county'
        join jurisdictions cj on cj.id = cty.jurisdiction_id
        where (${match}) and st_covers(cty.geom, d.label_point)
          and c.filing_key <> ${FILING_KEY}
        order by c.filing_key
        limit 1`,
    'objects',
  );
  return row;
}

/** The race the invented candidate joins, or null when the sample holds no candidacy at all. */
async function chooseRace(tx: Tx): Promise<Race | null> {
  const [any] = await tx.execute<{ any_candidacy: boolean }>(
    sql`select exists (select 1 from candidacies
                       where filing_key <> ${FILING_KEY}) as any_candidacy`,
    'objects',
  );
  if (any?.any_candidacy !== true) {
    return null;
  }
  const found =
    (await firstRaceIn(tx, [
      ['NC', 'Durham County'],
      ['NC', 'Orange County'],
    ])) ??
    (await firstRaceIn(tx, [
      ['NC', 'Durham County'],
      ['NC', 'Orange County'],
      ['WA', 'Thurston County'],
      ['WA', 'Mason County'],
    ]));
  if (found === undefined) {
    // A sample with candidacies, none of them in the four counties, is a broken sample.
    throw new SeedError(
      'seed 080: the sample bundle holds no candidacy in the four sample counties',
    );
  }
  return found;
}

/** The invented candidate and their filing, as the filing match writes them; a re-run moves both. */
async function writeCandidate(tx: Tx, anchor: Date, race: Race): Promise<Candidacy> {
  const { personId, candidacyId, name, firstName, lastName } = SEED_CANDIDATE;
  const origin = JSON.stringify({ created_by: 'filing', key: FILING_KEY, datasets: [] });
  const filedAt = at(anchor, -4 * DAY_MS).toISOString();
  const history = JSON.stringify([
    { status: 'filed', on: race.filedOn ?? filedAt.slice(0, 10), source_url: null },
  ]);
  await tx.execute(
    sql`insert into people (id, source_key, slug, name, first_name, last_name, origin)
        values (${personId}::uuid, ${PERSON_KEY}, ${personSlug(name, PERSON_KEY)}, ${name},
                ${firstName}, ${lastName}, ${origin}::jsonb)
        on conflict (id) do update set retired_at = null`,
  );
  await tx.execute(
    sql`insert into candidacies (id, filing_key, source, person_id, election_id, status,
                                 status_history, filed_on, raw_name, first_name, last_name,
                                 created_at)
        values (${candidacyId}::uuid, ${FILING_KEY}, 'seed', ${personId}::uuid,
                ${race.electionId}::uuid, 'filed', ${history}::jsonb, ${race.filedOn}::date,
                ${name}, ${firstName}, ${lastName}, ${filedAt}::timestamptz)
        on conflict (id) do update set election_id = excluded.election_id,
          status_history = excluded.status_history, filed_on = excluded.filed_on, created_at = excluded.created_at`,
  );
  await tx.execute(
    sql`insert into candidacy_filings (filing_key, candidacy_id, source, status, last_seen_at,
                                       created_at)
        values (${FILING_KEY}, ${candidacyId}::uuid, 'seed', 'filed', ${filedAt}::timestamptz,
                ${filedAt}::timestamptz)
        on conflict (filing_key) do update set last_seen_at = excluded.last_seen_at,
          created_at = excluded.created_at`,
  );
  return { id: candidacyId, personId, electionId: race.electionId, officeId: race.officeId };
}

/** The no-candidacy form after a claim form: the filing goes, and its candidate is not shown. */
async function withdrawCandidate(tx: Tx, anchor: Date): Promise<void> {
  const { personId, candidacyId } = SEED_CANDIDATE;
  await tx.execute(
    sql`update declarations set candidacy_id = null where candidacy_id = ${candidacyId}::uuid`,
  );
  await tx.execute(sql`delete from candidacies where id = ${candidacyId}::uuid`);
  await tx.execute(
    sql`update people set retired_at = ${anchor.toISOString()}::timestamptz
        where id = ${personId}::uuid`,
  );
}

/**
 * 1.1: everything the step owns, the claimed person's owner links with the claim. Resolves with
 * the number of people whose owner it cleared.
 */
async function deleteOwned(tx: Tx, seedParam: SQL): Promise<number> {
  const types = sql`${sql.param([...CANDIDATE_NOTIFICATION_TYPES])}::text[]`;
  await tx.execute(
    sql`delete from notifications where user_id = any(${seedParam}) and type = any(${types})`,
  );
  await tx.execute(
    sql`delete from help_offers
        where user_id = any(${seedParam}) and candidate_user_id = any(${seedParam})`,
  );
  await tx.execute(sql`delete from claims where user_id = any(${seedParam})`);
  // One statement: every expression reads the row as it was, so each case still sees the owner
  // entry the same statement removes. Admin entries and every other key stay.
  const cleared = await tx.execute<{ id: string }>(
    sql`update people                                              -- index: people_one_owner
        set website       = case when overrides -> 'website'       ->> 'role' = 'owner' then null else website end,
            donate_url    = case when overrides -> 'donate_url'    ->> 'role' = 'owner' then null else donate_url end,
            volunteer_url = case when overrides -> 'volunteer_url' ->> 'role' = 'owner' then null else volunteer_url end,
            overrides     = coalesce((select jsonb_object_agg(e.k, e.v)
                                      from jsonb_each(overrides) as e(k, v)
                                      where not (e.k in ('website', 'donate_url', 'volunteer_url')
                                                 and e.v ->> 'role' = 'owner')),
                                     '{}'::jsonb),
            claimed_by    = null
        where claimed_by = any(${seedParam})
        returning id`,
    'objects',
  );
  await tx.execute(
    sql`update declarations set candidacy_id = null
        where user_id = any(${seedParam}) and candidacy_id is not null`,
  );
  await tx.execute(sql`update users set accepts_help = true where id = any(${seedParam})`);
  return cleared.length;
}

/** 1.3: seed_user_09's open declaration on the office, or a new private one. */
async function ownerDeclaration(tx: Tx, anchor: Date, candidacy: Candidacy): Promise<string> {
  const owner = userId('09');
  const [open] = await tx.execute<{ id: string }>(
    sql`select id::text as id from declarations
        where user_id = ${owner}::uuid and office_id = ${candidacy.officeId}::uuid
          and ended_at is null
        order by created_at, id
        limit 1`,
    'objects',
  );
  if (open !== undefined) {
    return open.id;
  }
  const createdAt = at(anchor, -3 * DAY_MS);
  const id = seedId('declaration-080', 1, createdAt);
  await tx.insert(declarations).values({
    id,
    userId: owner,
    officeId: candidacy.officeId,
    electionId: candidacy.electionId,
    ballotLine: null,
    isPublic: false,
    createdAt,
  });
  return id;
}

/** 1.4: the approved claim, then the owner and the three owner links in one statement. */
async function approvedClaim(
  tx: Tx,
  anchor: Date,
  candidacy: Candidacy,
  declarationId: string,
): Promise<string> {
  const owner = userId('09');
  const createdAt = at(anchor, -3 * DAY_MS);
  const decidedAt = at(anchor, -2 * DAY_MS);
  const id = seedId('claim', 1, createdAt);
  await tx.insert(claims).values({
    id,
    userId: owner,
    personId: candidacy.personId,
    evidence: null,
    website: SEED_CLAIM.website,
    senderEmail: SEED_CLAIM.senderEmail,
    code: SEED_CLAIM.code,
    status: 'approved',
    decidedBy: userId('admin'),
    decidedAt,
    createdAt,
  });
  // Each link as an approved owner change writes it: the column and its overrides entry, dated at
  // the claim's decision (the seed writes no pending_links row to take a request time from).
  const { website, donateUrl, volunteerUrl } = SEED_CANDIDATE_LINKS;
  const linksAt = decidedAt.toISOString();
  const entry = (value: string) =>
    sql`jsonb_build_object('value', ${value}::text, 'suppressed', false, 'by', ${owner}::text,
                           'role', 'owner', 'at', ${linksAt}::text)`;
  await tx.execute(
    sql`update people
        set claimed_by    = ${owner}::uuid,
            website       = ${website},
            donate_url    = ${donateUrl},
            volunteer_url = ${volunteerUrl},
            overrides = jsonb_set(jsonb_set(jsonb_set(overrides,
              '{website}',       ${entry(website)}),
              '{donate_url}',    ${entry(donateUrl)}),
              '{volunteer_url}', ${entry(volunteerUrl)})
        where id = ${candidacy.personId}::uuid`,
  );
  await tx.execute(
    sql`update declarations set candidacy_id = ${candidacy.id}::uuid
        where id = ${declarationId}::uuid`,
  );
  return id;
}

/** 1.6: five offers to the recipient, offer k at anchor - k hours; the fifth withdrawn. */
async function writeHelpOffers(tx: Tx, anchor: Date, recipient: string): Promise<void> {
  for (const [index, offerer] of OFFERERS.entries()) {
    const k = index + 1;
    const createdAt = at(anchor, -k * HOUR_MS);
    await tx.insert(helpOffers).values({
      userId: offererId(offerer),
      candidateUserId: recipient,
      createdAt,
      notifiedAt: createdAt,
      withdrawnAt: k === OFFERERS.length ? at(anchor, -30 * MINUTE_MS) : null,
    });
  }
}

/** 1.8: notification n of the step's table, for `recipient`, at anchor - n hours. */
async function writeNotification(
  tx: Tx,
  anchor: Date,
  n: number,
  recipient: string,
  row: NotificationRowInput,
): Promise<void> {
  const createdAt = at(anchor, -n * HOUR_MS);
  await tx.insert(notifications).values({
    id: seedId('notification-080', n, createdAt),
    userId: recipient,
    type: row.type,
    actorId: row.actorId,
    target: row.target,
    groupKey: row.groupKey,
    dedupeKey: row.dedupeKey,
    pinned: row.pinned,
    readAt: null,
    createdAt,
  });
}

function helpOfferNotice(anchor: Date): NotificationRowInput {
  return helpOfferRow({
    offererId: offererId(10),
    utcDate: at(anchor, -4 * HOUR_MS)
      .toISOString()
      .slice(0, 10),
  });
}

async function seedCandidates(tx: Tx, ctx: SeedContext): Promise<void> {
  const { anchor } = ctx;
  const seedParam = sql`${sql.param(Object.values(SEED_USER_IDS))}::uuid[]`;

  const cleared = await deleteOwned(tx, seedParam);
  const race = await chooseRace(tx);
  const seedUsers = Object.values(SEED_USER_IDS);

  if (race === null) {
    // The no-candidacy form: no candidate, claim, declaration link, owner link or claim notice.
    await withdrawCandidate(tx, anchor);
    const recipient = userId('02');
    await writeHelpOffers(tx, anchor, recipient);
    await tx.execute(sql`update users set accepts_help = false where id = ${userId('43')}::uuid`);
    await writeNotification(tx, anchor, 4, recipient, helpOfferNotice(anchor));
    if (cleared > 0) {
      await buildSuggestionsFor(tx, seedUsers, anchor);
    }
    ctx.log.warn('seed.no_candidacy', { step: STEP_NAME, ownerInput: 'OI-local-fetches' });
    return;
  }

  const candidacy = await writeCandidate(tx, anchor, race);
  const declarationId = await ownerDeclaration(tx, anchor, candidacy);
  const claimId = await approvedClaim(tx, anchor, candidacy, declarationId);
  // 1.5: no state_rules row; candidate tools are on in every state by the migration's value.
  await writeHelpOffers(tx, anchor, userId('09'));
  await tx.execute(sql`update users set accepts_help = false where id = ${userId('43')}::uuid`);

  const named = {
    candidacyId: candidacy.id,
    officeId: candidacy.officeId,
    personId: candidacy.personId,
  };
  await writeNotification(tx, anchor, 1, userId('01'), newFilingRow(named));
  await writeNotification(tx, anchor, 2, userId('01'), claimPromptRow(named));
  await writeNotification(
    tx,
    anchor,
    3,
    userId('09'),
    claimDecisionRow({ claimId, personId: candidacy.personId, decision: 'approved' }),
  );
  await writeNotification(tx, anchor, 4, userId('09'), helpOfferNotice(anchor));
  await buildSuggestionsFor(tx, seedUsers, anchor);

  // Counts only.
  ctx.log.info('seed.step_done', {
    step: STEP_NAME,
    claims: 1,
    helpOffers: OFFERERS.length,
    notifications: 4,
  });
}

/** Seed step `080-candidates`. */
export const step: SeedStep = { name: STEP_NAME, run: seedCandidates };
