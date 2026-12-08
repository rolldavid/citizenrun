import { gzipSync } from 'node:zlib';
import {
  captureLogs,
  getTestDb,
  insertDonorEntity,
  insertEntityTopicLink,
  insertIssueFamily,
  insertPerson,
  insertRecordBody,
  insertRecordBodyMember,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import type { RecordRef } from '@citizenrun/db/testing';
import type * as Shared from '@citizenrun/shared';
import { BRAND, newId } from '@citizenrun/shared';
import type { EmailMessage, JobPayload } from '@citizenrun/shared';
import type { RecordNoticeContactRow } from '@citizenrun/shared/kinds';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SCHEDULE_REGISTRY } from '../../queues.ts';
import { CaptureMailer } from '../../testing/fakes/mailer.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { noticeListKey, recordNoticesSend } from './record-notices-send.ts';

// TEST-record-jobs, J-record-notices.send (CTL-106, CTL-107; D-588): built and idle. Addresses
// live in the private list and in the job's memory for one send, never in a row, a log line, a
// payload or an error (INV-86).

// The brand's support address as a case sets it: null, as brand.json holds it until the owner
// gives it, or the fixture address below.
const brand = vi.hoisted(() => ({ supportEmail: null as string | null }));

vi.mock('@citizenrun/shared', async (importOriginal) => {
  const real = await importOriginal<typeof Shared>();
  return {
    ...real,
    BRAND: {
      ...real.BRAND,
      get contacts() {
        return { ...real.BRAND.contacts, supportEmail: brand.supportEmail };
      },
    },
  };
});

// The fixture brand's support address. Not on example.test: the notice text carries it by design,
// and the always-on scan reads any example.test address in a captured email as a leaked one.
const SUPPORT = 'support@fixture.invalid';
const NOW = '2027-03-02T15:00:00.000Z';
const LIST_RUN = '20270302T140000Z';

beforeEach(async () => {
  brand.supportEmail = SUPPORT;
  await resetStorage();
});

type Line = Omit<RecordNoticeContactRow, 'line'>;

function memberLine(
  personKey: string,
  delivery: 'email' | 'web_form' | 'post' | 'no_address',
  email: string | null = null,
): Line {
  return {
    addressee: 'member',
    person_key: personKey,
    entity_key: null,
    issue_id: null,
    delivery,
    email: delivery === 'email' ? email : null,
    web_form_url:
      delivery === 'web_form' ? `https://member.example.test/contact/${marker()}` : null,
    postal_address: delivery === 'post' ? [`1 Fixture Street ${marker()}`, 'Fixture City'] : null,
  };
}

function clerkLine(email: string): Line {
  return {
    addressee: 'clerk',
    person_key: null,
    entity_key: null,
    issue_id: null,
    delivery: 'email',
    email,
    web_form_url: null,
    postal_address: null,
  };
}

function committeeLine(entityKey: string, issueId: string, email: string): Line {
  return {
    addressee: 'committee',
    person_key: null,
    entity_key: entityKey,
    issue_id: issueId,
    delivery: 'email',
    email,
    web_form_url: null,
    postal_address: null,
  };
}

/** Writes the run's private list, numbering its lines from 1. */
async function putList(
  kind: 'body_go_live' | 'committee_listed',
  lines: readonly Line[],
): Promise<void> {
  const text = lines.map((line, index) => JSON.stringify({ line: index + 1, ...line })).join('\n');
  await putTestObject(
    'data',
    noticeListKey(kind, LIST_RUN),
    gzipSync(`${text}\n`),
    'application/gzip',
  );
}

function address(n: number): string {
  return `member-${String(n)}-${marker()}@example.test`;
}

type World = { body: RecordRef & { name: string }; members: RecordRef[] };

/** A body with `count` current members and one former member. */
async function insertBody(count: number): Promise<World & { former: RecordRef }> {
  const db = getTestDb();
  const bodyRow = await insertRecordBody(db);
  const body = { id: bodyRow.id, sourceKey: bodyRow.sourceKey, name: bodyRow.name };
  const members: RecordRef[] = [];
  for (let index = 0; index < count; index += 1) {
    const person = await insertPerson(db);
    await insertRecordBodyMember(db, {
      body,
      person: { id: person.id, sourceKey: person.sourceKey },
    });
    members.push({ id: person.id, sourceKey: person.sourceKey });
  }
  const formerRow = await insertPerson(db);
  const former = { id: formerRow.id, sourceKey: formerRow.sourceKey };
  await insertRecordBodyMember(db, {
    body,
    person: former,
    isCurrent: false,
    lastDay: '2026-01-03',
  });
  return { body, members, former };
}

function goLive(bodyKey: string, runId = newId()): JobPayload<'record-notices.send'> {
  return { runId, kind: 'body_go_live', listRunId: LIST_RUN, bodyKey };
}

type NoticeRow = {
  id: string;
  addressee: string;
  delivery: string;
  person_id: string | null;
  contact_ref: string | null;
  sent_at: string | null;
  failure: string | null;
};

async function noticeRows(): Promise<NoticeRow[]> {
  return getTestDb().execute<NoticeRow>(
    sql`select id::text as id, addressee, delivery, person_id::text as person_id, contact_ref,
               sent_at::text as sent_at, failure
        from record_notices order by contact_ref nulls last, id`,
    'objects',
  );
}

function logged(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

async function run(
  payload: JobPayload<'record-notices.send'>,
  mailer: CaptureMailer,
  retryCount = 0,
) {
  return runJob(recordNoticesSend, payload, { clock: new FakeClock(NOW), mailer, retryCount });
}

/** Fails its third send once with a provider outage, as a retry would meet it. */
class ThirdSendFails extends CaptureMailer {
  #calls = 0;

  override sendEmail(message: EmailMessage): Promise<void> {
    this.#calls += 1;
    if (this.#calls === 3) {
      this.failNext('5xx');
    }
    return super.sendEmail(message);
  }
}

describe('J-record-notices.send', () => {
  it('with no run started the job never runs and record_notices stays empty', async () => {
    await insertBody(2);
    expect(SCHEDULE_REGISTRY.some((entry) => entry.queue === 'record-notices.send')).toBe(false);
    expect(await peekQueue('record-notices.send')).toEqual([]);
    const ran = await runQueued({ queues: ['record-notices.send'] });
    expect(ran).toEqual([]);
    expect(await noticeRows()).toEqual([]);
  });

  it('a run of three email rows and one web-form row writes four rows and sends three emails', async () => {
    const { body, members } = await insertBody(4);
    const [first, second, third, fourth] = members.map((member) => member.sourceKey);
    await putList('body_go_live', [
      memberLine(first ?? '', 'email', address(1)),
      memberLine(second ?? '', 'email', address(2)),
      memberLine(third ?? '', 'email', address(3)),
      memberLine(fourth ?? '', 'web_form'),
    ]);
    const mailer = new CaptureMailer();
    const result = await run(goLive(body.sourceKey), mailer);
    expect(result.outcome, String(result.error)).toBe('completed');

    const rows = await noticeRows();
    expect(
      rows.map((row) => [row.contact_ref, row.addressee, row.delivery, row.sent_at !== null]),
    ).toEqual([
      [`${LIST_RUN}/1`, 'member', 'email', true],
      [`${LIST_RUN}/2`, 'member', 'email', true],
      [`${LIST_RUN}/3`, 'member', 'email', true],
      [`${LIST_RUN}/4`, 'member', 'web_form', false],
    ]);
    expect(rows.map((row) => row.person_id)).toEqual(members.map((member) => member.id));
    const byRef = new Map(rows.map((row) => [row.contact_ref, row.id]));
    const sent = mailer.sent.map((message) => `${message.to.join()} ${message.idempotencyKey}`);
    expect(sent.sort()).toEqual(
      [1, 2, 3]
        .map((n) => `${address(n)} record-notice:${byRef.get(`${LIST_RUN}/${String(n)}`) ?? ''}`)
        .sort(),
    );
    expect(logged('record_notices.sent')).toEqual([
      expect.objectContaining({
        inserted: 4,
        sent: 3,
        failed: 0,
        manual: 1,
        noAddress: 0,
        skipped: 0,
      }),
    ]);
  });

  it('the go-live text is the same for every recipient', async () => {
    const { body, members } = await insertBody(3);
    await putList(
      'body_go_live',
      members.map((member, index) => memberLine(member.sourceKey, 'email', address(index + 1))),
    );
    const mailer = new CaptureMailer();
    expect((await run(goLive(body.sourceKey), mailer)).outcome).toBe('completed');
    expect(mailer.sent).toHaveLength(3);
    const texts = new Set(
      mailer.sent.map((message) => JSON.stringify([message.subject, message.text, message.html])),
    );
    expect(texts.size).toBe(1);
    const [message] = mailer.sent;
    expect(message?.subject).toBe(`Votes of the ${body.name} now appear on ${BRAND.displayName}`);
    expect(message?.text).toContain(
      `members of the ${body.name} now appear on ${BRAND.displayName}`,
    );
    expect(message?.text).toContain('https://app.example.test/how-we-count');
    expect(message?.text).toContain('https://app.example.test/support');
    expect(message?.text).toContain(SUPPORT);
    expect(message?.headers).toEqual({});
    expect(message?.html).toContain('<h1');
  });

  it('a retry sends none twice', async () => {
    const { body, members } = await insertBody(3);
    await putList(
      'body_go_live',
      members.map((member, index) => memberLine(member.sourceKey, 'email', address(index + 1))),
    );
    const mailer = new ThirdSendFails();
    const payload = goLive(body.sourceKey);
    const first = await run(payload, mailer);
    expect(first.outcome).toBe('failed');
    expect((await noticeRows()).filter((row) => row.sent_at !== null)).toHaveLength(2);
    const second = await run(payload, mailer, 1);
    expect(second.outcome, String(second.error)).toBe('completed');
    expect(mailer.sent).toHaveLength(3);
    expect(new Set(mailer.sent.map((message) => message.idempotencyKey)).size).toBe(3);
    expect((await noticeRows()).every((row) => row.sent_at !== null)).toBe(true);
  });

  it('is idempotent', async () => {
    const { body, members } = await insertBody(2);
    await putList(
      'body_go_live',
      members.map((member, index) => memberLine(member.sourceKey, 'email', address(index + 1))),
    );
    const mailer = new CaptureMailer();
    const payload = goLive(body.sourceKey);
    expect((await run(payload, mailer)).outcome).toBe('completed');
    const afterFirst = await noticeRows();
    expect((await run(payload, mailer)).outcome).toBe('completed');
    expect(await noticeRows()).toEqual(afterFirst);
    expect(mailer.sent).toHaveLength(2);
    expect(logged('record_notices.sent').at(-1)).toMatchObject({ inserted: 0, sent: 0 });
  });

  it('a member who is no longer current is skipped', async () => {
    const { body, members, former } = await insertBody(1);
    const stranger = await insertPerson(getTestDb());
    await putList('body_go_live', [
      memberLine(members[0]?.sourceKey ?? '', 'email', address(1)),
      memberLine(former.sourceKey, 'email', address(2)),
      memberLine(stranger.sourceKey, 'email', address(3)),
    ]);
    const mailer = new CaptureMailer();
    expect((await run(goLive(body.sourceKey), mailer)).outcome).toBe('completed');
    expect((await noticeRows()).map((row) => row.person_id)).toEqual([members[0]?.id]);
    expect(mailer.sent.map((message) => message.to)).toEqual([[address(1)]]);
    expect(logged('record_notices.sent')).toEqual([
      expect.objectContaining({ inserted: 1, skipped: 2 }),
    ]);
  });

  it('the clerk gets one row: the first clerk line', async () => {
    const { body } = await insertBody(0);
    await putList('body_go_live', [clerkLine(address(1)), clerkLine(address(2))]);
    const mailer = new CaptureMailer();
    expect((await run(goLive(body.sourceKey), mailer)).outcome).toBe('completed');
    const rows = await noticeRows();
    expect(rows.map((row) => [row.addressee, row.person_id, row.contact_ref])).toEqual([
      ['clerk', null, `${LIST_RUN}/1`],
    ]);
    expect(mailer.sent.map((message) => message.to)).toEqual([[address(1)]]);
  });

  it('a no-address line is final and has no contact ref', async () => {
    const { body, members } = await insertBody(2);
    await putList('body_go_live', [
      memberLine(members[0]?.sourceKey ?? '', 'no_address'),
      memberLine(members[1]?.sourceKey ?? '', 'post'),
    ]);
    const mailer = new CaptureMailer();
    expect((await run(goLive(body.sourceKey), mailer)).outcome).toBe('completed');
    expect(
      (await noticeRows()).map((row) => [row.delivery, row.contact_ref, row.sent_at, row.failure]),
    ).toEqual([
      ['post', `${LIST_RUN}/2`, null, null],
      ['no_address', null, null, null],
    ]);
    expect(mailer.sent).toEqual([]);
    expect(logged('record_notices.sent')).toEqual([
      expect.objectContaining({ sent: 0, manual: 1, noAddress: 1 }),
    ]);
  });

  it('a provider refusal marks send_failed', async () => {
    const { body, members } = await insertBody(2);
    await putList(
      'body_go_live',
      members.map((member, index) => memberLine(member.sourceKey, 'email', address(index + 1))),
    );
    const mailer = new CaptureMailer();
    mailer.failNext('4xx');
    const payload = goLive(body.sourceKey);
    expect((await run(payload, mailer)).outcome).toBe('completed');
    const rows = await noticeRows();
    expect(rows.map((row) => row.failure).sort()).toEqual([null, 'send_failed']);
    expect(rows.filter((row) => row.sent_at !== null)).toHaveLength(1);
    expect(mailer.sent).toHaveLength(1);
    // The refused row is final: a second run sends nothing more.
    expect((await run(payload, mailer)).outcome).toBe('completed');
    expect(mailer.sent).toHaveLength(1);
  });

  it('no address in any row, log line or payload', async () => {
    const { body, members } = await insertBody(4);
    const [first, second, third, fourth] = members.map((member) => member.sourceKey);
    await putList('body_go_live', [
      memberLine(first ?? '', 'email', address(1)),
      memberLine(second ?? '', 'web_form'),
      memberLine(third ?? '', 'post'),
      memberLine(fourth ?? '', 'email', address(4)),
      clerkLine(`clerk-${marker()}@example.test`),
    ]);
    const mailer = new CaptureMailer();
    const payload = goLive(body.sourceKey);
    const result = await run(payload, mailer);
    expect(result.outcome).toBe('completed');
    // Through the queue as well, so the job table holds the payload.
    await result.ctx.enqueue('record-notices.send', payload);
    await runQueued({ queues: ['record-notices.send'], mailer });
    expect(mailer.sent).toHaveLength(3);

    const rows = await getTestDb().execute<{ row: string }>(
      sql`select row_to_json(n)::text as row from record_notices n`,
      'objects',
    );
    const jobs = await getTestDb().execute<{ data: string }>(
      sql`select data::text as data from pgboss.job where name = 'record-notices.send'`,
      'objects',
    );
    expect(rows).toHaveLength(5);
    expect(jobs.length).toBeGreaterThan(0);
    for (const text of [
      ...rows.map((row) => row.row),
      ...jobs.map((job) => job.data),
      ...captureLogs().lines.map((line) => line.raw),
    ]) {
      expect(text).not.toContain(marker());
      expect(text).not.toContain('example.test');
    }
  });

  it('with no support address nothing is sent and the rows stay pending', async () => {
    brand.supportEmail = null;
    const { body, members } = await insertBody(3);
    await putList(
      'body_go_live',
      members.map((member, index) => memberLine(member.sourceKey, 'email', address(index + 1))),
    );
    const mailer = new CaptureMailer();
    const payload = goLive(body.sourceKey);
    expect((await run(payload, mailer)).outcome).toBe('completed');
    expect(mailer.sent).toEqual([]);
    const rows = await noticeRows();
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.sent_at === null && row.failure === null)).toBe(true);
    expect(logged('record_notices.skipped')).toEqual([
      expect.objectContaining({ runId: payload.runId, reason: 'no_support_email', count: 3 }),
    ]);
    expect(logged('record_notices.sent')).toEqual([]);
  });

  it('the committee notice carries the basis sentence and the neutral topic name', async () => {
    const db = getTestDb();
    const family = await insertIssueFamily(db, { issueTopicName: 'Fixture neutral topic' });
    const committee = await insertDonorEntity(db);
    await insertEntityTopicLink(db, {
      entity: { id: committee.id, sourceKey: committee.sourceKey },
      issueId: family.issueId,
      term: 'FIXTURE TERM',
    });
    await putList('committee_listed', [
      committeeLine(committee.sourceKey, family.issueId, address(1)),
    ]);
    const mailer = new CaptureMailer();
    const payload: JobPayload<'record-notices.send'> = {
      runId: newId(),
      kind: 'committee_listed',
      listRunId: LIST_RUN,
      bodyKey: null,
    };
    expect((await run(payload, mailer)).outcome).toBe('completed');
    const [message] = mailer.sent;
    expect(mailer.sent).toHaveLength(1);
    expect(message?.subject).toBe(
      `${committee.nameAsFiled} is on a topic list on ${BRAND.displayName}`,
    );
    expect(message?.text).toContain(
      `${committee.nameAsFiled} is on the list for the topic "Fixture neutral topic" on ${BRAND.displayName}.`,
    );
    expect(message?.text).toContain(
      "On this topic's list because its name includes 'FIXTURE TERM'.",
    );
    expect(message?.text).toContain('https://app.example.test/support');
    expect(message?.text).toContain(SUPPORT);
    const rows = await getTestDb().execute<{
      addressee: string;
      entity_id: string;
      issue_id: string;
      body_id: string | null;
    }>(
      sql`select addressee, entity_id::text as entity_id, issue_id, body_id::text as body_id from record_notices`,
      'objects',
    );
    expect(rows).toEqual([
      { addressee: 'committee', entity_id: committee.id, issue_id: family.issueId, body_id: null },
    ]);
  });

  it('a committee whose placement is not listed is skipped', async () => {
    const db = getTestDb();
    const family = await insertIssueFamily(db);
    const listed = await insertDonorEntity(db);
    const queued = await insertDonorEntity(db);
    const unplaced = await insertDonorEntity(db);
    await insertEntityTopicLink(db, {
      entity: { id: listed.id, sourceKey: listed.sourceKey },
      issueId: family.issueId,
    });
    await insertEntityTopicLink(db, {
      entity: { id: queued.id, sourceKey: queued.sourceKey },
      issueId: family.issueId,
      status: 'queued',
      reviewedOn: null,
    });
    await putList('committee_listed', [
      committeeLine(listed.sourceKey, family.issueId, address(1)),
      committeeLine(queued.sourceKey, family.issueId, address(2)),
      committeeLine(unplaced.sourceKey, family.issueId, address(3)),
    ]);
    const mailer = new CaptureMailer();
    const payload: JobPayload<'record-notices.send'> = {
      runId: newId(),
      kind: 'committee_listed',
      listRunId: LIST_RUN,
      bodyKey: null,
    };
    expect((await run(payload, mailer)).outcome).toBe('completed');
    const rows = await getTestDb().execute<{ entity_id: string }>(
      sql`select entity_id::text as entity_id from record_notices`,
      'objects',
    );
    expect(rows).toEqual([{ entity_id: listed.id }]);
    expect(mailer.sent.map((message) => message.to)).toEqual([[address(1)]]);
    expect(logged('record_notices.sent')).toEqual([
      expect.objectContaining({ inserted: 1, skipped: 2 }),
    ]);
  });

  it('a missing list logs and returns', async () => {
    const { body } = await insertBody(1);
    const mailer = new CaptureMailer();
    const payload = goLive(body.sourceKey);
    expect((await run(payload, mailer)).outcome).toBe('completed');
    expect(logged('record_notices.list_missing')).toEqual([
      expect.objectContaining({ level: 'warn', runId: payload.runId, kind: 'body_go_live' }),
    ]);
    expect(await noticeRows()).toEqual([]);
    expect(mailer.sent).toEqual([]);
  });

  it('a missing body logs and returns', async () => {
    await putList('body_go_live', [clerkLine(address(1))]);
    const mailer = new CaptureMailer();
    const payload = goLive('zz-fixture-missing');
    expect((await run(payload, mailer)).outcome).toBe('completed');
    expect(logged('record_notices.body_missing')).toEqual([
      expect.objectContaining({ runId: payload.runId }),
    ]);
    expect(await noticeRows()).toEqual([]);
  });

  it('a line that does not parse fails for good, naming its number only', async () => {
    const { body, members } = await insertBody(1);
    const good = JSON.stringify({
      line: 1,
      ...memberLine(members[0]?.sourceKey ?? '', 'email', address(1)),
    });
    const bad = JSON.stringify({
      line: 2,
      ...memberLine(members[0]?.sourceKey ?? '', 'email', null),
    });
    await putTestObject(
      'data',
      noticeListKey('body_go_live', LIST_RUN),
      gzipSync(`${good}\n${bad}\n`),
      'application/gzip',
    );
    const mailer = new CaptureMailer();
    const result = await run(goLive(body.sourceKey), mailer);
    expect(result.outcome).toBe('permanent');
    expect(String(result.error)).toContain('Line 2 ');
    expect(String(result.error)).not.toContain('example.test');
    expect(await noticeRows()).toEqual([]);
    expect(mailer.sent).toEqual([]);
  });
});
