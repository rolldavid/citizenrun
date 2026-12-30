import {
  claimPromptRow,
  closeFromResults,
  deadlineChangedRow,
  deadlineReminderRow,
  declarations,
  follows,
  governmentEndsRow,
  newFilingRow,
  newRegistrationRow,
  notifications,
  publicDeclarationRow,
} from '@citizenrun/db';
import type { NotificationRowInput } from '@citizenrun/db';
import {
  captureLogs,
  getTestDb,
  insertBundleChange,
  insertCandidacy,
  insertDataBundle,
  insertDeclaration,
  insertElection,
  insertFilingTrack,
  insertFollow,
  insertJurisdiction,
  insertNotification,
  insertOffice,
  insertPerson,
  insertPushToken,
  insertResult,
  insertUser,
} from '@citizenrun/db/testing';
import type { DeclarationOverrides } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type * as Shared from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import type { PushMessage } from '../../lib/push.ts';
import { CaptureMailer } from '../../testing/fakes/mailer.ts';
import { FakePush } from '../../testing/fakes/push.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { notifyEmail } from './email.ts';
import { notifyEvent } from './event.ts';
import { notifyPush } from './push.ts';

// An alert about the recipient's own run is sent only while that very run is open, with its privacy
// as it is when the alert goes out (INV-46): push and email from one set of rows. News of an office
// keeps the privacy of the newest run once none is open (D-1172).

vi.mock('@citizenrun/shared', async (importOriginal) => {
  const real = await importOriginal<typeof Shared>();
  const contacts = {
    supportEmail: 'support@example.test',
    postalAddress: 'Fixture Address, Fixture City, ZZ 00000',
  };
  return { ...real, BRAND: { ...real.BRAND, contacts: { ...real.BRAND.contacts, ...contacts } } };
});

const RUN_BEGAN = new Date('2027-02-01T12:00:00.000Z');
const WRITTEN = new Date('2027-03-02T17:00:00.000Z');
/** 10:00 in Los Angeles, the zone of the device. */
const DAY = '2027-03-02T18:00:00.000Z';
/** 22:00 in Los Angeles the evening before. */
const NIGHT = '2027-03-02T06:00:00.000Z';
const WITHDRAWN = new Date('2027-03-02T17:30:00.000Z');
const TITLE = 'Fixture Board of Education';
const LAW = 'https://laws.example.test/order';

type Scene = Awaited<ReturnType<typeof scene>>;

/** A person with a device and an open run, private and unnamed unless told otherwise. */
async function scene(run: DeclarationOverrides = {}) {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, {
    name: 'Fixture County',
    state: 'ZZ',
    timezone: 'America/New_York',
    endedOn: '2027-12-31',
  });
  await db.execute(
    sql`update jurisdictions set field_meta = ${JSON.stringify({ ended_on: { source_url: LAW } })}::jsonb
        where id = ${jurisdiction.id}::uuid`,
  );
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id, title: TITLE });
  const election = await insertElection(db, { officeId: office.id, electionDate: '2027-11-02' });
  await insertFilingTrack(db, {
    electionId: election.id,
    opensOn: null,
    closesOn: '2027-03-16',
    closesTime: '17:00',
  });
  const user = await insertUser(db, {
    notificationSettings: { deadline_reminder: { push: true, email: true } },
  });
  await insertPushToken(db, { userId: user.id, timezone: 'America/Los_Angeles' });
  const own = await insertDeclaration(db, {
    userId: user.id,
    officeId: office.id,
    createdAt: RUN_BEGAN,
    ...run,
  });
  return { office, election, user, own };
}

const reminderRow = (s: Scene, declarationId: string | null = s.own.id): NotificationRowInput =>
  deadlineReminderRow({
    electionId: s.election.id,
    officeId: s.office.id,
    declarationId,
    days: 14,
    threshold: 14,
    closesOn: '2027-03-16',
    closesTime: '17:00',
  });

const changedRow = (s: Scene, declarationId: string = s.own.id): NotificationRowInput =>
  deadlineChangedRow({
    targetType: 'election',
    targetId: s.election.id,
    officeId: s.office.id,
    declarationId,
    bundleId: null,
    changes: [{ field: 'closes_on', old: '2027-03-12', new: '2027-03-16', formId: null }],
    utcDate: '2027-03-02',
  });

const endsRow = (s: Scene, declarationId: string = s.own.id): NotificationRowInput =>
  governmentEndsRow({ declarationId, officeId: s.office.id, bundleId: newId() });

async function candidate(s: Scene, status: 'filed' | 'committee_registered' = 'filed') {
  const db = getTestDb();
  const person = await insertPerson(db, { name: 'Fixture Candidate' });
  const candidacy = await insertCandidacy(db, {
    personId: person.id,
    electionId: s.election.id,
    status,
  });
  return { candidacyId: candidacy.id, officeId: s.office.id, personId: person.id };
}

const promptRow = async (s: Scene): Promise<NotificationRowInput> =>
  claimPromptRow(await candidate(s));

/** The alerts that are about the recipient's own run. */
const OWN: ReadonlyArray<
  [string, (s: Scene) => NotificationRowInput | Promise<NotificationRowInput>]
> = [
  ['a filing reminder', (s) => reminderRow(s)],
  ['a changed deadline', (s) => changedRow(s)],
  ['the end of a government', (s) => endsRow(s)],
  ['an "Is this you?" prompt', promptRow],
];

/** The alerts an office's followers and runners both get. */
const NEWS: ReadonlyArray<[string, (s: Scene) => Promise<NotificationRowInput>]> = [
  ['a new filing', async (s) => newFilingRow(await candidate(s))],
  ['a registration', async (s) => newRegistrationRow(await candidate(s, 'committee_registered'))],
  [
    'a public run of someone else',
    async (s) => {
      const other = await insertDeclaration(getTestDb(), { officeId: s.office.id, public: true });
      return publicDeclarationRow({
        declarationId: other.id,
        officeId: s.office.id,
        declarerId: other.userId,
      });
    },
  ],
];

async function write(s: Scene, row: NotificationRowInput): Promise<string> {
  const stored = await insertNotification(getTestDb(), {
    ...row,
    userId: s.user.id,
    createdAt: WRITTEN,
  });
  return stored.id;
}

const single = (notificationId: string): JobPayload<'notify.push'> => ({
  kind: 'notification',
  notificationId,
  sessionIds: null,
});

async function push(
  payload: JobPayload<'notify.push'>,
  client = new FakePush(),
  at = DAY,
): Promise<readonly PushMessage[]> {
  await runJob(notifyPush, payload, { clock: new FakeClock(at), push: client });
  return client.messages;
}

async function endRun(id: string): Promise<void> {
  await getTestDb().update(declarations).set({ endedAt: WITHDRAWN }).where(eq(declarations.id, id));
}

async function newRun(s: Scene, run: DeclarationOverrides = { public: true }): Promise<string> {
  const row = await insertDeclaration(getTestDb(), {
    userId: s.user.id,
    officeId: s.office.id,
    createdAt: new Date('2027-03-02T17:40:00.000Z'),
    ...run,
  });
  return row.id;
}

async function setRun(id: string, set: Partial<typeof declarations.$inferInsert>): Promise<void> {
  await getTestDb().update(declarations).set(set).where(eq(declarations.id, id));
}

async function isUnsent(id: string): Promise<boolean> {
  const [row] = await getTestDb()
    .select({ pushedAt: notifications.pushedAt })
    .from(notifications)
    .where(eq(notifications.id, id));
  return row?.pushedAt === null;
}

/** Nothing of the office in the title, the body, the route or any other field of a push. */
function expectNameless(s: Scene, messages: readonly PushMessage[]): void {
  expect(messages).toHaveLength(1);
  const text = JSON.stringify(messages);
  expect(text).not.toContain(s.office.title);
  expect(text).not.toContain(s.office.slug);
  expect(text).not.toContain('Fixture Candidate');
  // The push service gets every field: no public id leads back to the office either.
  expect(text).not.toContain(s.office.id);
  expect(text).not.toContain(s.election.id);
  expect(messages[0]?.data.url).toBe('/profile');
}

/** Nameless, and with no word of a run that is no longer open. */
function expectNamelessAfterRun(s: Scene, messages: readonly PushMessage[]): void {
  expectNameless(s, messages);
  expect(messages[0]?.body).toContain('one of your offices');
}

function expectNamed(s: Scene, messages: readonly PushMessage[]): void {
  expect(messages).toHaveLength(1);
  expect(JSON.stringify(messages)).toContain(s.office.title);
  expect(messages[0]?.data.url).not.toBe('/profile');
}

async function follow(s: Scene): Promise<void> {
  await insertFollow(getTestDb(), { followerId: s.user.id, targetId: s.office.id });
}

async function unfollow(s: Scene): Promise<void> {
  await getTestDb()
    .delete(follows)
    .where(and(eq(follows.followerId, s.user.id), eq(follows.targetId, s.office.id)));
}

describe.each(OWN)('a push of %s', (_, rowOf) => {
  it('goes out nameless while the private run is open', async () => {
    const s = await scene();
    expectNameless(s, await push(single(await write(s, await rowOf(s)))));
  });

  it('is never sent for a withdrawn run, nor for a public one that took its place', async () => {
    const s = await scene();
    const id = await write(s, await rowOf(s));
    await endRun(s.own.id);
    expect(await push(single(id))).toEqual([]);
    const next = await newRun(s);
    expect(await push(single(id))).toEqual([]);
    await setRun(next, { isPublic: false, nameInAlerts: true });
    expect(await push(single(id))).toEqual([]);
    expect(await isUnsent(id)).toBe(true);
    // No log line says which office it was.
    const lines = JSON.stringify(captureLogs().lines);
    expect(lines).not.toContain(s.office.title);
    expect(lines).not.toContain(s.office.slug);
  });

  it('is not sent on the retry after an outage when the run ended meanwhile', async () => {
    const s = await scene();
    const id = await write(s, await rowOf(s));
    const client = new FakePush();
    client.failNext();
    expect(await push(single(id), client)).toEqual([]);
    await endRun(s.own.id);
    await newRun(s);
    expect(await push(single(id), client)).toEqual([]);
  });

  it('follows the privacy of the run as it is at the moment of sending', async () => {
    const s = await scene({ nameInAlerts: true });
    const id = await write(s, await rowOf(s));
    await setRun(s.own.id, { nameInAlerts: false });
    expectNameless(s, await push(single(id)));

    const open = await scene();
    const other = await write(open, await rowOf(open));
    await setRun(open.own.id, { isPublic: true });
    const [message] = await push(single(other));
    expect(`${message?.title ?? ''} ${message?.body ?? ''}`).toContain(TITLE);
    expect(message?.data.url).not.toBe('/profile');
  });
});

describe('a push of an own run', () => {
  it('is not sent after quiet hours when the run ended in the night', async () => {
    const s = await scene();
    const id = await write(s, reminderRow(s));
    expect(await push(single(id), new FakePush(), NIGHT)).toEqual([]);
    const [waiting] = await peekQueue('notify.push');
    const payload = waiting?.data as JobPayload<'notify.push'>;
    expect(payload).toMatchObject({ notificationId: id });
    await endRun(s.own.id);
    await newRun(s);
    expect(await push(payload, new FakePush(), '2027-03-02T16:05:00.000Z')).toEqual([]);
  });

  it("is not sent when it names another person's run, or a run for another office", async () => {
    const s = await scene({ public: true });
    const stranger = await insertDeclaration(getTestDb(), { officeId: s.office.id, public: true });
    const elsewhere = await insertDeclaration(getTestDb(), { userId: s.user.id, public: true });
    for (const wrong of [stranger.id, elsewhere.id, newId()]) {
      for (const row of [reminderRow(s, wrong), changedRow(s, wrong), endsRow(s, wrong)]) {
        const stored = { ...row, dedupeKey: `${row.dedupeKey}:${wrong}` };
        expect(await push(single(await write(s, stored)))).toEqual([]);
      }
    }
  });
});

describe('a filing reminder to a follower', () => {
  const sent = async (s: Scene) => push(single(await write(s, reminderRow(s, null))));

  it('names the office when they never ran for it', async () => {
    const s = await scene();
    await getTestDb().delete(declarations).where(eq(declarations.id, s.own.id));
    await follow(s);
    const messages = await sent(s);
    expect(messages[0]).toMatchObject({ title: TITLE, body: 'Filing closes in 14 days.' });
    expect(messages[0]?.data.url).toBe(`/office/${s.office.slug}`);
  });

  it('is nameless while they run for the office privately', async () => {
    const s = await scene();
    await follow(s);
    expectNameless(s, await sent(s));
  });

  it('stays nameless after a private run ended, also when they stopped following', async () => {
    const s = await scene();
    await follow(s);
    await endRun(s.own.id);
    const id = await write(s, reminderRow(s, null));
    const messages = await push(single(id));
    expectNamelessAfterRun(s, messages);
    expect(messages[0]?.body).toBe('A filing deadline for one of your offices is in 14 days.');

    const gone = await scene();
    await follow(gone);
    const late = await write(gone, reminderRow(gone, null));
    await endRun(gone.own.id);
    await unfollow(gone);
    expectNamelessAfterRun(gone, await push(single(late)));
  });

  it('says so on the closing day too', async () => {
    const s = await scene();
    await follow(s);
    await endRun(s.own.id);
    const id = await write(s, reminderRow(s, null));
    const [message] = await push(single(id), new FakePush(), '2027-03-16T17:00:00.000Z');
    expect(message?.body).toBe('A filing deadline for one of your offices is today.');
  });
});

describe('news of an office after a run for it', () => {
  const ENDED = { endedAt: WITHDRAWN };
  const news = async (s: Scene) => push(single(await write(s, newFilingRow(await candidate(s)))));

  it.each<[string, DeclarationOverrides]>([
    ['was public', { public: true }],
    ['was private and could be named', { nameInAlerts: true }],
  ])('names the office when the run %s', async (_, run) => {
    const s = await scene({ ...run, ...ENDED });
    await follow(s);
    expectNamed(s, await news(s));
  });

  it('follows the open run, whatever the earlier one was', async () => {
    const s = await scene(ENDED);
    await follow(s);
    const next = await newRun(s);
    expectNamed(s, await news(s));
    await setRun(next, { isPublic: false });
    expectNameless(s, await news(s));
  });

  it('follows the newest run when none is open', async () => {
    const LATER = { endedAt: new Date('2027-03-02T17:50:00.000Z') };
    const s = await scene(ENDED);
    await follow(s);
    await newRun(s, { public: true, ...LATER });
    expectNamed(s, await news(s));

    const other = await scene({ public: true, ...ENDED });
    await follow(other);
    await newRun(other, LATER);
    expectNamelessAfterRun(other, await news(other));
  });

  it("is untouched by another person's private run, and by one for another office", async () => {
    const s = await scene({ public: true });
    await getTestDb().delete(declarations).where(eq(declarations.id, s.own.id));
    await follow(s);
    await insertDeclaration(getTestDb(), { officeId: s.office.id, ...ENDED });
    await insertDeclaration(getTestDb(), { userId: s.user.id, ...ENDED });
    expectNamed(s, await news(s));
  });
});

describe('a certified result that ends a run', () => {
  const ELECTION_DAY = '2026-11-03';
  const LOADED = new Date('2026-12-09T09:00:00.000Z');
  const AFTER = '2026-12-09T18:00:00.000Z';

  /** A load certifies the result of the run's election: the run ends, the followers are told. */
  async function certify(run: DeclarationOverrides) {
    const db = getTestDb();
    const s = await scene();
    await db.delete(declarations).where(eq(declarations.id, s.own.id));
    await follow(s);
    const election = await insertElection(db, {
      officeId: s.office.id,
      electionDate: ELECTION_DAY,
    });
    const own = await insertDeclaration(db, {
      userId: s.user.id,
      officeId: s.office.id,
      electionId: election.id,
      createdAt: new Date('2026-08-01T12:00:00.000Z'),
      ...run,
    });
    // The state had certified results before, so the new one is news.
    const known = await insertOffice(db, { jurisdictionId: s.office.jurisdictionId });
    await insertResult(db, { officeId: known.id, electionDate: '2024-11-05', certified: true });
    await insertDataBundle(db, { loadedAt: new Date('2026-12-01T09:00:00.000Z') });
    const bundle = await insertDataBundle(db, { loadedAt: LOADED });
    const result = await insertResult(db, {
      officeId: s.office.id,
      electionId: election.id,
      electionDate: ELECTION_DAY,
      kind: 'general',
      certified: true,
      sourceUrl: 'https://results.example.test/fixture',
    });
    await db.execute(
      sql`insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
          values (${bundle.id}::uuid, 'results', 1, ${result.id}::uuid, ${result.sourceKey}, '{}'::jsonb)`,
    );
    await insertBundleChange(db, {
      bundleId: bundle.id,
      tableName: 'results',
      rowKey: { id: result.id },
      op: 'insert',
      before: null,
    });
    await closeFromResults(db, bundle.id, { now: LOADED, today: '2026-12-09' });
    const [closed] = await db
      .select({ endedAt: declarations.endedAt })
      .from(declarations)
      .where(eq(declarations.id, own.id));
    expect(closed?.endedAt).toEqual(LOADED);
    await runJob(
      notifyEvent,
      { event: 'office_news', bundleId: bundle.id },
      { clock: new FakeClock(AFTER) },
    );
    const [row] = await db
      .select({ id: notifications.id, type: notifications.type })
      .from(notifications)
      .where(eq(notifications.userId, s.user.id));
    expect(row?.type).toBe('result_certified');
    return { s, id: row?.id ?? '' };
  }

  it('is held back from the lock screen after a private run, and stays in Activity', async () => {
    const { s, id } = await certify({});
    expect(await push(single(id), new FakePush(), AFTER)).toEqual([]);
    expect(await isUnsent(id)).toBe(true);
    await unfollow(s);
    expect(await push(single(id), new FakePush(), AFTER)).toEqual([]);
  });

  it('is told by name after a public run', async () => {
    const { s, id } = await certify({ public: true });
    expectNamed(s, await push(single(id), new FakePush(), AFTER));
  });
});

describe.each(NEWS)('a push of %s', (_, rowOf) => {
  it('goes to a runner, and to nobody once the run it was written for ended', async () => {
    const s = await scene();
    const id = await write(s, await rowOf(s));
    const client = new FakePush();
    client.failNext();
    expect(await push(single(id), client)).toEqual([]);
    expectNameless(s, await push(single(id)));

    const gone = await scene();
    const late = await write(gone, await rowOf(gone));
    await endRun(gone.own.id);
    expect(await push(single(late))).toEqual([]);
    await newRun(gone);
    expect(await push(single(late))).toEqual([]);
  });

  it('still goes to someone who follows the office', async () => {
    const s = await scene();
    await follow(s);
    const id = await write(s, await rowOf(s));
    await endRun(s.own.id);
    // The run was private: the news comes without the office's name.
    expectNamelessAfterRun(s, await push(single(id)));

    const open = await scene({ public: true });
    await follow(open);
    const other = await write(open, await rowOf(open));
    await endRun(open.own.id);
    expectNamed(open, await push(single(other)));
  });

  it('names the office for a follower who never ran for it', async () => {
    const s = await scene();
    await getTestDb().delete(declarations).where(eq(declarations.id, s.own.id));
    await follow(s);
    expectNamed(s, await push(single(await write(s, await rowOf(s)))));
  });

  it('goes to nobody who withdrew and stopped following', async () => {
    const s = await scene();
    await follow(s);
    const id = await write(s, await rowOf(s));
    await endRun(s.own.id);
    await unfollow(s);
    expect(await push(single(id))).toEqual([]);
  });

  it('goes to a runner whose run began after an earlier one ended', async () => {
    const s = await scene({ endedAt: new Date('2027-02-10T12:00:00.000Z') });
    await newRun(s, { createdAt: new Date('2027-02-11T12:00:00.000Z') });
    const id = await write(s, await rowOf(s));
    expectNameless(s, await push(single(id)));
  });
});

describe('an email of an own run', () => {
  const EMAILS: ReadonlyArray<
    [string, (s: Scene) => NotificationRowInput, (id: string) => JobPayload<'notify.email'>]
  > = [
    [
      'a filing reminder',
      (s) => reminderRow(s),
      (notificationId) => ({ template: 'deadline_reminder', notificationId }),
    ],
    [
      'a changed deadline',
      (s) => changedRow(s),
      (notificationId) => ({ template: 'deadline_changed', notificationId, fields: ['closes_on'] }),
    ],
    [
      'the end of a government',
      (s) => endsRow(s),
      (notificationId) => ({ template: 'government_ends', notificationId }),
    ],
  ];

  async function mail(payload: JobPayload<'notify.email'>, mailer = new CaptureMailer()) {
    await runJob(notifyEmail, payload, { clock: new FakeClock(DAY), mailer });
    return mailer.sent;
  }

  it.each(EMAILS)('%s is bound to its run', async (_, rowOf, payloadOf) => {
    const s = await scene();
    const id = await write(s, rowOf(s));
    const [sent] = await mail(payloadOf(id));
    expect(JSON.stringify(sent)).not.toContain(TITLE);
    expect(JSON.stringify(sent)).not.toContain(s.office.slug);

    const late = await scene();
    const lateId = await write(late, rowOf(late));
    const mailer = new CaptureMailer();
    mailer.failNext('5xx');
    expect(await mail(payloadOf(lateId), mailer)).toEqual([]);
    await endRun(late.own.id);
    expect(await mail(payloadOf(lateId), mailer)).toEqual([]);
    await newRun(late);
    expect(await mail(payloadOf(lateId), mailer)).toEqual([]);
  });

  it.each(EMAILS)('%s follows the present privacy of its run', async (_, rowOf, payloadOf) => {
    const s = await scene({ nameInAlerts: true });
    const id = await write(s, rowOf(s));
    await setRun(s.own.id, { nameInAlerts: false });
    const sent = await mail(payloadOf(id));
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent)).not.toContain(TITLE);
  });

  it('a reminder written for a follower is not emailed, whatever they run for later', async () => {
    const s = await scene({ public: true });
    const id = await write(s, reminderRow(s, null));
    expect(await mail({ template: 'deadline_reminder', notificationId: id })).toEqual([]);
  });
});
