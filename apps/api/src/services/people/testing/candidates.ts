import type { PersonRow, UserRow } from '@citizenrun/db';
import {
  insertCandidacy,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertUser,
} from '@citizenrun/db/testing';
import type { UserOverrides } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { signIn } from '../../../testing/auth.ts';
import type { TestApp } from '../../../testing/app.ts';
import type { TestAuth } from '../../../testing/request.ts';

// Fixture candidates of the person-route suites: made-up people with a candidacy for an office of
// a given state (`ZZ`, the test state, unless told otherwise).

const SECOND_MS = 1000;
const DAY_MS = 24 * 60 * 60 * SECOND_MS;

/** The milliseconds the flag reader caches `state_rules`, plus one second. */
export const FLAG_CACHE_PASSED_MS = 31 * SECOND_MS;

/** A person with one candidacy for a new office of `state`. */
export async function candidateIn(
  testApp: TestApp,
  state = 'ZZ',
  overrides: Parameters<typeof insertPerson>[1] = {},
): Promise<PersonRow> {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { state });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id });
  const election = await insertElection(db, { officeId: office.id });
  const person = await insertPerson(db, overrides);
  await insertCandidacy(db, { personId: person.id, electionId: election.id });
  return person;
}

/** A person holding a current seat of a new office of `state`, with no candidacy. */
export async function holderIn(
  testApp: TestApp,
  state = 'ZZ',
  overrides: Parameters<typeof insertPerson>[1] = {},
): Promise<PersonRow> {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { state });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id });
  const person = await insertPerson(db, overrides);
  await insertOfficeholder(db, { personId: person.id, officeId: office.id, since: '2021-01-04' });
  return person;
}

/** A finished account `ageMs` old at the clock's time, signed in by bearer unless told otherwise. */
export async function memberOf(
  testApp: TestApp,
  options: { ageMs?: number; overrides?: UserOverrides; kind?: 'bearer' | 'cookie' } = {},
): Promise<{ user: UserRow; auth: TestAuth }> {
  const { db } = testApp.deps;
  const createdAt = new Date(testApp.deps.clock.now().getTime() - (options.ageMs ?? 30 * DAY_MS));
  const user = await insertUser(db, { createdAt, onboardedAt: createdAt, ...options.overrides });
  return { user, auth: await signIn(db, user, options.kind ?? 'bearer') };
}

/**
 * Switches candidate tools off in `state` and moves the clock past the flag cache, so the next
 * read sees it; the returned function switches them back on.
 */
export async function switchToolsOff(
  testApp: TestApp,
  state: string,
): Promise<() => Promise<void>> {
  const { db, clock } = testApp.deps;
  await db.execute(sql`update state_rules set candidate_tools = false where state = ${state}`);
  clock.set(new Date(clock.now().getTime() + FLAG_CACHE_PASSED_MS));
  return async () => {
    await db.execute(sql`update state_rules set candidate_tools = true where state = ${state}`);
  };
}
