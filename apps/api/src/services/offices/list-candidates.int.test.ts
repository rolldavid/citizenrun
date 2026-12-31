import type { Db } from '@citizenrun/db';
import {
  captureStatements,
  insertCandidacy,
  insertPerson,
  insertPersonQuote,
  setOfficeIssues,
  setRecordScopeRule,
} from '@citizenrun/db/testing';
import { CandidacyViewPageSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { turnFundingOff } from '../funding/testing/worked-examples.ts';
import { resetRecordContextCache } from '../records/context.ts';
import {
  insertFormerSenator,
  insertM16RecordFixture,
  insertRecordFixture,
  turnRecordSwitches,
} from '../records/testing/record-fixture.ts';
import { loadOfficeDetail } from './get-office.ts';
import { listOfficeCandidates } from './list-candidates.ts';

// E-OFF-02's service: every candidacy of a page carries the person's positions (D-949 item 4),
// read in one batch whatever the number of candidates.

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  db = testApp.deps.db;
});

function page(officeId: string, limit: number) {
  return listOfficeCandidates(testApp.deps, {
    officeId,
    electionId: null,
    cursor: null,
    limit,
    viewerId: null,
    now: testApp.deps.clock.now(),
  });
}

describe('listOfficeCandidates positions', () => {
  it('every holder and candidate carries positions from one read', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    const off = await page(f.officeId, 20);
    expect(off.items.map((item) => item.positions)).toEqual([null]);
    await turnRecordSwitches(db, testApp.deps.clock, { records: true, lists: { US: 'on' } });
    await setOfficeIssues(db, f.officeId, [{ issueId: f.issueId, relevance: 3 }]);
    const [election] = await db.execute<{ id: string }>(
      sql`select id from elections where office_id = ${f.officeId}::uuid`,
      'objects',
    );
    // Two more filed candidates, one with own words on the office's issue.
    for (const name of ['Fixture Candidate D', 'Fixture Candidate E']) {
      const person = await insertPerson(db, { name });
      await insertCandidacy(db, { personId: person.id, electionId: election?.id ?? '' });
      if (name.endsWith('D')) {
        await insertPersonQuote(db, {
          person: { id: person.id, sourceKey: person.sourceKey },
          issueId: f.issueId,
        });
      }
    }
    // The switches and scope rules are read once per 30 seconds; read them before counting.
    await page(f.officeId, 1);
    const one = await captureStatements(() => page(f.officeId, 1));
    const three = await captureStatements(() => page(f.officeId, 20));
    const marked = (statements: readonly string[]) =>
      statements.filter((text) => text.trimStart().startsWith('/* positions */'));
    expect(marked(one.statements)).toHaveLength(3);
    expect(marked(three.statements)).toHaveLength(3);
    const items = CandidacyViewPageSchema.parse(three.result).items;
    expect(items).toHaveLength(3);
    const byName = new Map(
      items.map((item) => [
        item.person.name,
        item.positions?.map((entry) => [entry.issueId, entry.method, entry.basis.statements]),
      ]),
    );
    // Logged out, each candidate is read on the office's impact issue under the same rule.
    expect(byName.get('Fixture Candidate C')).toEqual([]);
    expect(byName.get('Fixture Candidate D')).toEqual([[f.issueId, 'template', 1]]);
    expect(byName.get('Fixture Candidate E')).toEqual([]);
  });
});

describe('track records of the people an office lists', () => {
  // The Funding switch stays off here, so the money half reads off for everyone.
  const funding = { status: 'off', period: null };
  const NOT_KNOWN = { votes: { status: 'not_known', bodies: [] }, funding };
  const OFF = { votes: { status: 'off', bodies: [] }, funding };

  beforeEach(async () => {
    await turnFundingOff(testApp);
  });

  /** A House race with the fixture's sitting member, a former senator and a newcomer in it. */
  async function race() {
    const m = await insertM16RecordFixture(db);
    const [election] = await db.execute<{ id: string }>(
      sql`select id from elections where office_id = ${m.officeId}::uuid`,
      'objects',
    );
    const former = await insertFormerSenator(db, m, 'Former Senator');
    const newcomer = await insertPerson(db, { name: 'Fixture Newcomer' });
    for (const personId of [former.id, newcomer.id]) {
      await insertCandidacy(db, { personId, electionId: election?.id ?? '' });
    }
    return { m, former, newcomer };
  }

  function detailOf(officeId: string) {
    return loadOfficeDetail(testApp.deps, {
      idOrSlug: officeId,
      viewerId: null,
      singleIssueId: null,
      now: testApp.deps.clock.now(),
    });
  }

  it('every person has one, off for all or by what is on file for each', async () => {
    const { m, former, newcomer } = await race();
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    const off = await page(m.officeId, 20);
    expect(off.items.length).toBeGreaterThanOrEqual(3);
    expect(off.items.every((item) => item.trackRecord.votes.status === 'off')).toBe(true);
    expect((await detailOf(m.officeId))?.officeholders[0]?.trackRecord).toEqual(OFF);
    await turnRecordSwitches(db, testApp.deps.clock, {
      records: true,
      lists: { US: 'on', ZZ: 'on' },
    });
    const items = CandidacyViewPageSchema.parse(await page(m.officeId, 20)).items;
    const byId = new Map(items.map((item) => [item.person.id, item.trackRecord]));
    expect(byId.get(newcomer.id)).toEqual(NOT_KNOWN);
    expect(byId.get(former.id)).toEqual({
      votes: {
        status: 'known',
        bodies: [
          {
            bodyKey: 'zz-senate',
            name: 'Fixture State Senate',
            relation: 'prior_office',
            years: { from: 2019, to: 2024 },
            votesCast: 2,
            incomplete: false,
          },
        ],
      },
      funding,
    });
    const detail = await detailOf(m.officeId);
    const holder = detail?.officeholders.find((item) => item.person.id === m.member.id);
    // The House first, then the earlier senate, each with its own count.
    expect(holder?.trackRecord.votes.bodies.map((body) => [body.bodyKey, body.relation])).toEqual([
      ['us-house', 'current'],
      ['zz-senate', 'prior_office'],
    ]);
    expect(detail?.candidates.find((item) => item.person.id === former.id)?.trackRecord).toEqual(
      byId.get(former.id),
    );
    // An incomplete member's count is not sent; the body and its years stay.
    await db.execute(
      sql`update record_body_members set roll_calls_linked = 0, votes_cast = 0, complete = false
          where person_id = ${former.id}::uuid`,
    );
    const incomplete = (await page(m.officeId, 20)).items.find(
      (item) => item.person.id === former.id,
    );
    expect(incomplete?.trackRecord.votes.bodies.map((body) => body.votesCast)).toEqual([null]);
    expect(incomplete?.trackRecord.votes.bodies[0]?.incomplete).toBe(false);
    // With some of the votes on file the body says that they are not all.
    await db.execute(
      sql`update record_body_members set roll_calls_linked = 1, votes_cast = 1
          where person_id = ${former.id}::uuid`,
    );
    const partly = (await page(m.officeId, 20)).items.find((item) => item.person.id === former.id);
    expect(partly?.trackRecord.votes.bodies[0]).toMatchObject({
      votesCast: null,
      incomplete: true,
    });
    // The earlier body's own scope decides it.
    await setRecordScopeRule(db, 'ZZ', { lists: 'off', directions: 'off' });
    await turnRecordSwitches(db, testApp.deps.clock, { records: true });
    const hidden = (await page(m.officeId, 20)).items.find((item) => item.person.id === former.id);
    // Votes on file that are not shown are never said to be not known.
    expect(hidden?.trackRecord).toEqual(OFF);
  });

  it('nothing is said of the votes of a roster-only holder, as their Record is not found', async () => {
    const { m } = await race();
    await turnRecordSwitches(db, testApp.deps.clock, {
      records: true,
      lists: { US: 'on', ZZ: 'on' },
    });
    const holder = async () =>
      (await detailOf(m.officeId))?.officeholders.find((item) => item.person.id === m.member.id);
    expect((await holder())?.trackRecord.votes.status).toBe('known');
    await db.execute(sql`update people set roster_only = true where id = ${m.member.id}::uuid`);
    const roster = await holder();
    expect(roster?.person.rosterOnly).toBe(true);
    expect(roster?.trackRecord).toEqual(OFF);
    expect(roster?.recordPointer).toBeNull();
    expect(roster?.positions).toBeNull();
    expect((await testApp.request.get(`/v1/people/${m.member.id}/record`)).status).toBe(404);
  });

  it('the sections of the people listed are read once for every part that needs them', async () => {
    const { m } = await race();
    await turnRecordSwitches(db, testApp.deps.clock, {
      records: true,
      lists: { US: 'on', ZZ: 'on' },
    });
    // The switches and scope rules are read once per 30 seconds; read them before counting.
    await page(m.officeId, 20);
    const earlier = (statements: readonly string[]) =>
      statements.filter((text) => text.includes('m.is_current = false')).length;
    expect(earlier((await captureStatements(() => page(m.officeId, 20))).statements)).toBe(1);
    // The office page too: this race has no holder up next for the win path to read.
    expect(earlier((await captureStatements(() => detailOf(m.officeId))).statements)).toBe(1);
  });
});
