import {
  insertCandidacy,
  insertDeclaration,
  insertElection,
  insertHelpOffer,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertUser,
} from '@citizenrun/db/testing';
import type { UserOverrides } from '@citizenrun/db/testing';
import type { FlagReader } from '@citizenrun/db';
import { helpOffers } from '@citizenrun/db';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { canReceiveOffers, helpAvailability } from './eligibility.ts';

// L-help-eligibility. NOW is 05:00 UTC on 6 March, still 5 March in Pacific/Pago_Pago, the date
// every "on or after today" filter uses: a deadline 14 days before 5 March is 19 February.
const NOW = new Date('2027-03-06T05:00:00.000Z');
const DEADLINE_14_DAYS_PAST = '2027-02-19';
const DEADLINE_15_DAYS_PAST = '2027-02-18';

let testApp: TestApp;
let flags: FlagReader;

beforeEach(async () => {
  testApp = await createTestApp();
  flags = flagsOf(testApp.deps);
});

function db() {
  return testApp.deps.db;
}

async function officeIn(state: string) {
  const jurisdiction = await insertJurisdiction(db(), { state });
  return insertOffice(db(), { jurisdictionId: jurisdiction.id });
}

async function user(overrides: UserOverrides = {}) {
  return insertUser(db(), overrides);
}

/** A user who owns a person with a candidacy for an office in `state`. */
async function claimedCandidate(
  state: string,
  options: { user?: UserOverrides; retired?: boolean; merged?: boolean } = {},
) {
  const owner = await user(options.user);
  const office = await officeIn(state);
  const election = await insertElection(db(), { officeId: office.id });
  const survivor = options.merged === true ? await insertPerson(db()) : null;
  const person = await insertPerson(db(), {
    claimedBy: owner.id,
    retiredAt: options.retired === true ? NOW : null,
    mergedInto: survivor?.id ?? null,
  });
  await insertCandidacy(db(), { personId: person.id, electionId: election.id });
  return { owner, person };
}

/** A user with one declaration on an office in `state`, public and open unless told otherwise. */
async function declarer(
  state: string,
  options: {
    public?: boolean;
    endedAt?: Date | null;
    hiddenAt?: Date | null;
    filingDeadline?: string | null;
  } = {},
) {
  const author = await user();
  const office = await officeIn(state);
  const election =
    options.filingDeadline === undefined
      ? null
      : await insertElection(db(), { officeId: office.id, filingDeadline: options.filingDeadline });
  await insertDeclaration(db(), {
    userId: author.id,
    officeId: office.id,
    electionId: election?.id ?? null,
    public: options.public ?? true,
    endedAt: options.endedAt ?? null,
    hiddenAt: options.hiddenAt ?? null,
  });
  return author;
}

async function switchOff(state: string): Promise<void> {
  await db().execute(sql`update state_rules set candidate_tools = false where state = ${state}`);
  flags.invalidate();
}

describe('canReceiveOffers', () => {
  it('the owner of a claimed person with a candidacy can receive offers', async () => {
    const { owner } = await claimedCandidate('ZZ');
    expect(await canReceiveOffers(db(), flags, owner.id, NOW)).toBe(true);
    // A person with no candidacy does not make its owner a candidate.
    const other = await user();
    await insertPerson(db(), { claimedBy: other.id });
    expect(await canReceiveOffers(db(), flags, other.id, NOW)).toBe(false);
  });

  it('a public, open, unhidden declaration makes a user eligible', async () => {
    const author = await declarer('ZZ');
    expect(await canReceiveOffers(db(), flags, author.id, NOW)).toBe(true);
  });

  it('a private declaration does not', async () => {
    const author = await declarer('ZZ', { public: false });
    expect(await canReceiveOffers(db(), flags, author.id, NOW)).toBe(false);
  });

  it('an ended or hidden declaration does not', async () => {
    const ended = await declarer('ZZ', { endedAt: NOW });
    const hidden = await declarer('ZZ', { hiddenAt: NOW });
    expect(await canReceiveOffers(db(), flags, ended.id, NOW)).toBe(false);
    expect(await canReceiveOffers(db(), flags, hidden.id, NOW)).toBe(false);
  });

  it('a declaration 15 days past the filing deadline with no candidacy does not, and 14 days past does', async () => {
    const late = await declarer('ZZ', { filingDeadline: DEADLINE_15_DAYS_PAST });
    const inside = await declarer('ZZ', { filingDeadline: DEADLINE_14_DAYS_PAST });
    const noDeadline = await declarer('ZZ', { filingDeadline: null });
    expect(await canReceiveOffers(db(), flags, late.id, NOW)).toBe(false);
    expect(await canReceiveOffers(db(), flags, inside.id, NOW)).toBe(true);
    expect(await canReceiveOffers(db(), flags, noDeadline.id, NOW)).toBe(true);
  });

  it('a run for an office of a government that ended does not, and one for another office does', async () => {
    const author = await declarer('ZZ');
    const { owner, person } = await claimedCandidate('ZZ');
    const endAll = (day: string) =>
      db().execute(sql`update jurisdictions set ended_on = ${day}::date`);
    // The fixture election is later than either day: one that will not be held is no run either.
    await endAll('2027-03-20');
    expect(await canReceiveOffers(db(), flags, author.id, NOW)).toBe(true);
    expect(await canReceiveOffers(db(), flags, owner.id, NOW)).toBe(false);
    await endAll('2027-03-05');
    expect(await canReceiveOffers(db(), flags, author.id, NOW)).toBe(false);
    expect(await canReceiveOffers(db(), flags, owner.id, NOW)).toBe(false);
    const other = await officeIn('ZZ');
    const election = await insertElection(db(), { officeId: other.id });
    await insertCandidacy(db(), { personId: person.id, electionId: election.id });
    await insertDeclaration(db(), { userId: author.id, officeId: other.id, public: true });
    expect(await canReceiveOffers(db(), flags, owner.id, NOW)).toBe(true);
    expect(await canReceiveOffers(db(), flags, author.id, NOW)).toBe(true);
  });

  it('accepts_help off refuses', async () => {
    const { owner } = await claimedCandidate('ZZ', { user: { acceptsHelp: false } });
    expect(await canReceiveOffers(db(), flags, owner.id, NOW)).toBe(false);
  });

  it('a suspended user refuses', async () => {
    const { owner } = await claimedCandidate('ZZ', {
      user: { status: 'suspended', suspendedAt: NOW, suspendedReason: 'spam' },
    });
    expect(await canReceiveOffers(db(), flags, owner.id, NOW)).toBe(false);
  });

  it('a claimed person that is retired or merged does not count', async () => {
    const retired = await claimedCandidate('ZZ', { retired: true });
    const merged = await claimedCandidate('ZZ', { merged: true });
    expect(await canReceiveOffers(db(), flags, retired.owner.id, NOW)).toBe(false);
    expect(await canReceiveOffers(db(), flags, merged.owner.id, NOW)).toBe(false);
  });

  it('a state switched off refuses while a candidacy in an on state still counts', async () => {
    const offOnly = await claimedCandidate('NC');
    const both = await claimedCandidate('NC');
    const zzOffice = await officeIn('ZZ');
    await insertDeclaration(db(), { userId: both.owner.id, officeId: zzOffice.id, public: true });
    const declaredOff = await declarer('NC');
    await switchOff('NC');
    expect(await canReceiveOffers(db(), flags, offOnly.owner.id, NOW)).toBe(false);
    expect(await canReceiveOffers(db(), flags, declaredOff.id, NOW)).toBe(false);
    expect(await canReceiveOffers(db(), flags, both.owner.id, NOW)).toBe(true);
  });

  it('a candidate in DC is eligible with the default rows', async () => {
    const { owner } = await claimedCandidate('DC');
    const author = await declarer('DC');
    expect(await canReceiveOffers(db(), flags, owner.id, NOW)).toBe(true);
    expect(await canReceiveOffers(db(), flags, author.id, NOW)).toBe(true);
  });

  it('an unknown id and a user who is no candidate refuse', async () => {
    const plain = await user();
    expect(await canReceiveOffers(db(), flags, plain.id, NOW)).toBe(false);
    expect(await canReceiveOffers(db(), flags, '00000000-0000-7000-8000-00000000ffff', NOW)).toBe(
      false,
    );
  });
});

describe('helpAvailability', () => {
  it('the viewer themself gets null', async () => {
    const { owner } = await claimedCandidate('ZZ');
    expect(
      await helpAvailability(db(), flags, { viewerId: owner.id, targetUserId: owner.id, now: NOW }),
    ).toBeNull();
    // A target who cannot receive offers gets null too.
    const plain = await user();
    expect(
      await helpAvailability(db(), flags, { viewerId: owner.id, targetUserId: plain.id, now: NOW }),
    ).toBeNull();
  });

  it('offered is true for a standing offer and false after withdrawal', async () => {
    const { owner } = await claimedCandidate('ZZ');
    const viewer = await user();
    const input = { viewerId: viewer.id, targetUserId: owner.id, now: NOW };
    expect(await helpAvailability(db(), flags, input)).toEqual({
      available: true,
      offered: false,
    });
    await insertHelpOffer(db(), { userId: viewer.id, candidateUserId: owner.id });
    expect(await helpAvailability(db(), flags, input)).toEqual({ available: true, offered: true });
    await db()
      .update(helpOffers)
      .set({ withdrawnAt: NOW })
      .where(and(eq(helpOffers.userId, viewer.id), eq(helpOffers.candidateUserId, owner.id)));
    expect(await helpAvailability(db(), flags, input)).toEqual({
      available: true,
      offered: false,
    });
  });

  it('logged out, offered is false', async () => {
    const { owner } = await claimedCandidate('ZZ');
    const someone = await user();
    await insertHelpOffer(db(), { userId: someone.id, candidateUserId: owner.id });
    expect(
      await helpAvailability(db(), flags, { viewerId: null, targetUserId: owner.id, now: NOW }),
    ).toEqual({ available: true, offered: false });
  });
});
