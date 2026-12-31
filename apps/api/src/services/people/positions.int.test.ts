import type { Db } from '@citizenrun/db';
import {
  captureStatements,
  insertCandidacy,
  insertElection,
  insertIssueFamily,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureVersion,
  insertMemberVote,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPersonQuote,
  insertPositionSummary,
  insertRecordBodyMember,
  insertRecordHold,
  insertRollCall,
  insertUser,
  setOfficeIssues,
  setUserIssues,
} from '@citizenrun/db/testing';
import {
  ISSUE_IDS,
  PERSON_POSITIONS_PUBLIC_MAX,
  PERSON_POSITIONS_ROW_MAX,
  PersonPositionSchema,
} from '@citizenrun/shared';
import type { PersonPosition } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { buildWinPathRecord } from '../offices/win-path-record.ts';
import { resetRecordContextCache } from '../records/context.ts';
import { insertRecordFixture, turnRecordSwitches } from '../records/testing/record-fixture.ts';
import type { RecordFixture } from '../records/testing/record-fixture.ts';
import { officeRowPositions, personPositions, POSITIONS_MIN_ITEMS } from './positions.ts';

// A person's positions on the office page's holder and candidate rows and on the person page
// (D-949 item 4): the verified summary where one is servable, else the template facts, under the
// Record section's switches, scope rules, holds and overrides, from one batched read.

const SECOND_ISSUE = ISSUE_IDS[1];
const PositionsSchema = z.array(PersonPositionSchema);

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  db = testApp.deps.db;
});

function now(): Date {
  return testApp.deps.clock.now();
}

async function recordsOn(): Promise<void> {
  await turnRecordSwitches(db, testApp.deps.clock, { records: true, lists: { US: 'on' } });
}

type Who = { id: string; slug: string };

/** The positions of the people for a row (or the page) on the given viewer issues. */
async function positionsFor(
  people: readonly Who[],
  o: {
    viewerIssueIds?: readonly string[];
    fallbackIssueId?: string | null;
    mode?: 'row' | 'page';
    publicPage?: boolean;
  } = {},
): Promise<Map<string, PersonPosition[] | null>> {
  const positions = await personPositions(testApp.deps, {
    people: people.map((person) => ({ personId: person.id, slug: person.slug })),
    viewerIssueIds: o.viewerIssueIds ?? [],
    fallbackIssueId: o.fallbackIssueId ?? null,
    mode: o.mode ?? 'row',
    publicPage: o.publicPage ?? false,
    now: now(),
  });
  for (const list of positions.values()) {
    if (list !== null) {
      expect(PositionsSchema.parse(list)).toEqual(list);
    }
  }
  return positions;
}

async function memberOn(f: RecordFixture, issueIds: readonly string[]): Promise<PersonPosition[]> {
  const list = (await positionsFor([f.member], { viewerIssueIds: issueIds })).get(f.member.id);
  if (list === undefined || list === null) {
    throw new Error('no positions');
  }
  return list;
}

async function rollCallKeyOf(measureKey: string): Promise<string> {
  const [row] = await db.execute<{ source_key: string }>(
    sql`select rc.source_key
        from roll_calls rc join measures m on m.id = rc.measure_id
        where m.source_key = ${measureKey}
        order by rc.vote_date desc limit 1`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('no roll call');
  }
  return row.source_key;
}

async function measureIdOf(key: string): Promise<string> {
  const [row] = await db.execute<{ id: string }>(
    sql`select id from measures where source_key = ${key}`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('no measure');
  }
  return row.id;
}

/** The member's tier 1 summary on the fixture issue citing the given vote key and their own words. */
async function summary(f: RecordFixture, voteKey: string): Promise<void> {
  const [quote] = await db.execute<{ quote: string }>(
    sql`select quote from person_quotes where source_key = ${f.quoteKey}`,
    'objects',
  );
  await insertPositionSummary(db, {
    person: { id: f.member.id, sourceKey: f.member.key },
    issueId: f.issueId,
    tier: 1,
    inputHash: 'd'.repeat(64),
    generatedAt: new Date('2026-12-01T05:00:00.000Z'),
    sentences: [
      { text: 'Voted yes on the fixture measure.', cites: [voteKey] },
      { text: `Said "${quote?.quote ?? ''}" on the official site.`, cites: [f.quoteKey] },
    ],
  });
}

/** A vote of the person in the fixture body on a new measure labelled on `issueId`. */
async function voteOn(
  f: RecordFixture,
  person: { id: string; key: string },
  issueId: string,
  date: string,
): Promise<void> {
  const [body] = await db.execute<{ source_key: string }>(
    sql`select source_key from record_bodies where id = ${f.bodyId}::uuid`,
    'objects',
  );
  const family = await insertIssueFamily(db, { issueId });
  const measure = await insertMeasure(db, { bodyId: f.bodyId });
  const version = await insertMeasureVersion(db, {
    measure: { id: measure.id, sourceKey: measure.sourceKey },
  });
  await insertMeasureLabel(db, {
    version: { id: version.id, sourceKey: version.sourceKey, measureId: measure.id },
    family: { id: family.id, sourceKey: family.sourceKey, issueId },
  });
  const rollCall = await insertRollCall(db, {
    body: { id: f.bodyId, sourceKey: body?.source_key ?? '' },
    measure: { id: measure.id, sourceKey: measure.sourceKey },
    version: { id: version.id, sourceKey: version.sourceKey },
    voteDate: date,
  });
  await insertMemberVote(db, {
    rollCall: { id: rollCall.id, measureVersionId: null },
    person: { id: person.id, sourceKey: person.key },
    option: 'yes',
  });
}

describe('personPositions', () => {
  it('a servable summary gives method model with its cites', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await recordsOn();
    const cited = f.measures[5];
    const voteKey = `${cited?.rollCallKey ?? ''}|${f.member.key}`;
    await summary(f, voteKey);
    const [entry] = await memberOn(f, [f.issueId]);
    expect(entry).toMatchObject({
      issueId: f.issueId,
      topicName: 'Fixture housing topic',
      method: 'model',
      // Six advancing measures, the larger bill and the procedural vote; never the title-only one.
      facts: { listedCount: 8, latest: { kind: 'vote', date: '2025-04-01', option: 'yes' } },
      basis: { votes: 8, bills: 0, statements: 1 },
      recordHref: `/c/${f.member.slug}/record/${f.issueId}`,
    });
    expect(entry?.summary?.modelTier).toBe('haiku');
    expect(entry?.summary?.sentences[0]?.cites).toEqual([
      {
        itemUrl: `/c/${f.member.slug}/record/${f.issueId}?vote=${encodeURIComponent(cited?.rollCallKey ?? '')}`,
        label: expect.any(String),
      },
    ]);
    expect(entry?.summary?.quotes).toHaveLength(1);
    expect(entry?.facts.ownWords?.pageDate).toBe('2026-01-15');
    expect(JSON.stringify(entry)).not.toContain('fixture-model');
  });

  it('a stale hash gives method template with the facts', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await recordsOn();
    await summary(f, `${f.measures[5]?.rollCallKey ?? ''}|${f.member.key}`);
    // The tier is an input of the hash: a summary of a tier no longer the person's is stale.
    await db.execute(
      sql`update position_summaries set tier = 3 where person_id = ${f.member.id}::uuid`,
    );
    const [entry] = await memberOn(f, [f.issueId]);
    expect(entry).toMatchObject({
      method: 'template',
      summary: null,
      facts: { listedCount: 8, latest: { date: '2025-04-01' } },
      basis: { votes: 8, bills: 0, statements: 1 },
    });
    expect(entry?.facts.ownWords).not.toBeNull();
  });

  it('a held cite drops the summary and the held row', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await recordsOn();
    const newest = `${await rollCallKeyOf(f.largerMeasureKey)}|${f.member.key}`;
    await summary(f, newest);
    expect((await memberOn(f, [f.issueId]))[0]?.method).toBe('model');
    await insertRecordHold(db, {
      targetType: 'member_vote',
      targetKey: newest,
      personId: f.member.id,
      measureId: await measureIdOf(f.largerMeasureKey),
    });
    const [entry] = await memberOn(f, [f.issueId]);
    // The entry falls back to the template, never to nothing, and the held vote leaves it.
    expect(entry).toMatchObject({
      method: 'template',
      summary: null,
      facts: { listedCount: 8, latest: { date: '2025-03-15' } },
      basis: { votes: 7, statements: 1 },
    });
    expect(JSON.stringify(entry)).not.toContain('2025-04-01');
  });

  it('records_on off gives null', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await summary(f, `${f.measures[5]?.rollCallKey ?? ''}|${f.member.key}`);
    const positions = await positionsFor([f.member, f.other, f.candidate], {
      viewerIssueIds: [f.issueId],
    });
    expect([...positions.values()]).toEqual([null, null, null]);
  });

  it('a scope whose lists are off gives null', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await turnRecordSwitches(db, testApp.deps.clock, { records: true, lists: { US: 'off' } });
    const positions = await positionsFor([f.member, f.candidate], { viewerIssueIds: [f.issueId] });
    expect([...positions.values()]).toEqual([null, null]);
  });

  it('a person with no Record section gives null', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await recordsOn();
    // A mayor whose seat maps to no body has no record scope, so no Record section.
    const mayor = await insertPerson(db, { name: 'Fixture Mayor' });
    const office = await insertOffice(db, { officeTypeId: 'mayor' });
    await insertOfficeholder(db, { personId: mayor.id, officeId: office.id });
    await insertPersonQuote(db, {
      person: { id: mayor.id, sourceKey: mayor.sourceKey },
      issueId: f.issueId,
    });
    const positions = await positionsFor([mayor, f.member], { viewerIssueIds: [f.issueId] });
    expect(positions.get(mayor.id)).toBeNull();
    expect(positions.get(f.member.id)).toHaveLength(1);
  });

  it('an earlier office alone gives null, as its rival with no office gets', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await recordsOn();
    const former = await insertPerson(db, { name: 'Fixture Former Member' });
    const rival = await insertPerson(db, { name: 'Fixture Rival' });
    await insertRecordBodyMember(db, {
      body: { id: f.bodyId, sourceKey: f.bodyKey },
      person: { id: former.id, sourceKey: former.sourceKey },
      firstDay: '2019-01-03',
      lastDay: '2021-01-03',
      isCurrent: false,
    });
    const office = await insertOffice(db, { officeTypeId: 'mayor' });
    const election = await insertElection(db, { officeId: office.id });
    for (const person of [former, rival]) {
      await insertCandidacy(db, { personId: person.id, electionId: election.id });
      await insertPersonQuote(db, {
        person: { id: person.id, sourceKey: person.sourceKey },
        issueId: f.issueId,
      });
    }
    const positions = await positionsFor([former, rival], { viewerIssueIds: [f.issueId] });
    expect(positions.get(former.id)).toBeNull();
    expect(positions.get(rival.id)).toBeNull();
  });

  it('no shown item on any chosen issue gives []', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await recordsOn();
    await insertIssueFamily(db, { issueId: SECOND_ISSUE, issueTopicName: 'Fixture second topic' });
    const positions = await positionsFor([f.member, f.candidate], {
      viewerIssueIds: [SECOND_ISSUE],
    });
    expect(positions.get(f.member.id)).toEqual([]);
    // A candidate whose record shows, with nothing on the fixture issue either.
    expect(
      (await positionsFor([f.candidate], { viewerIssueIds: [f.issueId] })).get(f.candidate.id),
    ).toEqual([]);
  });

  it('a row takes at most three issues, starred first', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await recordsOn();
    const picks = ISSUE_IDS.slice(1, 5);
    for (const issueId of picks) {
      await insertIssueFamily(db, { issueId });
      await insertPersonQuote(db, {
        person: { id: f.member.id, sourceKey: f.member.key },
        issueId,
      });
    }
    const user = await insertUser(db);
    const starred = picks[3] ?? '';
    await setUserIssues(
      db,
      user.id,
      picks.map((issueId) => ({ issueId, starred: issueId === starred })),
    );
    const sorts = await db.execute<{ id: string }>(
      sql`select id from issues where id = any(${sql.param([...picks])}::text[]) order by sort`,
      'objects',
    );
    const bySort = sorts.map((row) => row.id).filter((id) => id !== starred);
    const positions = await officeRowPositions(testApp.deps, {
      officeId: f.officeId,
      people: [f.member, f.other].map((person) => ({ personId: person.id, slug: person.slug })),
      viewerId: user.id,
      publicPage: false,
      now: now(),
    });
    const issues = positions.get(f.member.id)?.map((entry) => entry.issueId);
    expect(issues).toHaveLength(PERSON_POSITIONS_ROW_MAX);
    expect(issues).toEqual([starred, ...bySort.slice(0, 2)]);
    // The other holder has nothing on those issues: the same rule gives [] for them.
    expect(positions.get(f.other.id)).toEqual([]);
  });

  it("logged out, a row takes the office's impact issue", async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await recordsOn();
    await insertIssueFamily(db, { issueId: SECOND_ISSUE });
    await insertPersonQuote(db, {
      person: { id: f.member.id, sourceKey: f.member.key },
      issueId: SECOND_ISSUE,
    });
    await setOfficeIssues(db, f.officeId, [
      { issueId: SECOND_ISSUE, relevance: 1 },
      { issueId: f.issueId, relevance: 3 },
    ]);
    const read = () =>
      officeRowPositions(testApp.deps, {
        officeId: f.officeId,
        people: [{ personId: f.member.id, slug: f.member.slug }],
        viewerId: null,
        publicPage: false,
        now: now(),
      });
    expect((await read()).get(f.member.id)?.map((entry) => entry.issueId)).toEqual([f.issueId]);
    await setOfficeIssues(db, f.officeId, [
      { issueId: SECOND_ISSUE, relevance: 3 },
      { issueId: f.issueId, relevance: 1 },
    ]);
    expect((await read()).get(f.member.id)?.map((entry) => entry.issueId)).toEqual([SECOND_ISSUE]);
    // A viewer with no issue reads the same as no viewer.
    const page = await positionsFor([f.member], { fallbackIssueId: f.issueId });
    expect(page.get(f.member.id)?.map((entry) => entry.issueId)).toEqual([f.issueId]);
  });

  it("logged out, the person page takes the person's issues with at least two shown items, at most five", async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await recordsOn();
    const member = { id: f.member.id, key: f.member.key };
    // Six more issues with two shown items each (a vote and own words), one with only own words.
    const twoEach: string[] = ISSUE_IDS.filter((id) => id !== f.issueId).slice(0, 6);
    const oneOnly = ISSUE_IDS.filter((id) => id !== f.issueId)[6] ?? '';
    for (const issueId of twoEach) {
      await voteOn(f, member, issueId, '2025-05-01');
      await insertPersonQuote(db, {
        person: { id: f.member.id, sourceKey: f.member.key },
        issueId,
      });
    }
    await insertIssueFamily(db, { issueId: oneOnly });
    await insertPersonQuote(db, {
      person: { id: f.member.id, sourceKey: f.member.key },
      issueId: oneOnly,
    });
    const sorted = await db.execute<{ id: string }>(
      sql`select id from issues
          where id = any(${sql.param([f.issueId, ...twoEach])}::text[]) order by sort`,
      'objects',
    );
    const list = (await positionsFor([f.member], { mode: 'page' })).get(f.member.id) ?? [];
    expect(list.map((entry) => entry.issueId)).toEqual(
      sorted.map((row) => row.id).slice(0, PERSON_POSITIONS_PUBLIC_MAX),
    );
    expect(list.map((entry) => entry.issueId)).not.toContain(oneOnly);
    for (const entry of list) {
      expect(entry.basis.votes + entry.basis.bills + entry.basis.statements).toBeGreaterThanOrEqual(
        POSITIONS_MIN_ITEMS,
      );
    }
    // A signed-in viewer's issues are taken in their order, each with a shown item.
    const viewer = await positionsFor([f.member], {
      mode: 'page',
      viewerIssueIds: [oneOnly, f.issueId, SECOND_ISSUE],
    });
    expect(viewer.get(f.member.id)?.map((entry) => entry.issueId)).toEqual(
      [oneOnly, f.issueId, SECOND_ISSUE].filter(
        (id) => id === oneOnly || id === f.issueId || twoEach.includes(id),
      ),
    );
  });

  it('the same rule for a holder and a challenger', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await recordsOn();
    await insertIssueFamily(db, { issueId: SECOND_ISSUE });
    for (const person of [f.member, f.candidate]) {
      await insertPersonQuote(db, {
        person: { id: person.id, sourceKey: person.key },
        issueId: SECOND_ISSUE,
        pageDate: '2026-02-01',
      });
    }
    const positions = await positionsFor([f.member, f.candidate], {
      viewerIssueIds: [SECOND_ISSUE],
    });
    const shape = (who: Who) =>
      (positions.get(who.id) ?? []).map((entry) => ({
        issueId: entry.issueId,
        topicName: entry.topicName,
        method: entry.method,
        summary: entry.summary,
        listedCount: entry.facts.listedCount,
        latest: entry.facts.latest,
        ownWords: entry.facts.ownWords === null ? null : entry.facts.ownWords.pageDate,
        basis: entry.basis,
        recordHref: entry.recordHref.replace(who.slug, '<slug>'),
      }));
    expect(shape(f.member)).toHaveLength(1);
    expect(shape(f.candidate)).toEqual(shape(f.member));
  });

  it('the public page carries positions exactly when it carries the record part', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await summary(f, `${f.measures[5]?.rollCallKey ?? ''}|${f.member.key}`);
    await insertIssueFamily(db, { issueId: SECOND_ISSUE });
    const both = async () => {
      const part = await buildWinPathRecord(testApp.deps, {
        officeId: f.officeId,
        officeTypeId: 'us-house',
        holdersUpNext: [
          {
            personId: f.member.id,
            slug: f.member.slug,
            name: 'Fixture Member A',
            cashOnHandCents: null,
            cashAsOf: null,
          },
        ],
        viewerIssueIds: [f.issueId],
        publicPage: true,
        now: now(),
      });
      // A public page reads as logged out: the viewer's issues are not read, the office's issue is.
      const publicPage = await positionsFor([f.member], {
        viewerIssueIds: [SECOND_ISSUE],
        fallbackIssueId: f.issueId,
        publicPage: true,
      });
      const loggedOut = await positionsFor([f.member], { fallbackIssueId: f.issueId });
      expect(publicPage).toEqual(loggedOut);
      return { part, positions: publicPage.get(f.member.id) ?? null };
    };
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    const hidden = await both();
    expect(hidden.part.status).toBe('not_shown');
    expect(hidden.positions).toBeNull();
    await recordsOn();
    const shown = await both();
    expect(shown.part.status).toBe('known');
    expect(shown.positions?.map((entry) => [entry.issueId, entry.method])).toEqual([
      [f.issueId, 'model'],
    ]);
    expect(shown.positions?.[0]?.summary).toEqual(shown.part.topics[0]?.positionSummary);
  });

  it('no entry holds a party, a tally or a money value', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await recordsOn();
    // A party key is lower case; the marker, lowered, is still found by the privacy scans.
    const mark = marker().toLowerCase();
    await db.execute(
      sql`update people set party = ${mark} where id in (${f.member.id}::uuid, ${f.candidate.id}::uuid)`,
    );
    await db.execute(
      sql`update roll_calls set party_tallies = ${JSON.stringify([
        { party: mark, yes: 3, no: 2, other: 0 },
      ])}::jsonb`,
    );
    await summary(f, `${f.measures[5]?.rollCallKey ?? ''}|${f.member.key}`);
    const positions = await positionsFor([f.member, f.other, f.candidate], {
      viewerIssueIds: [f.issueId],
    });
    const text = JSON.stringify([...positions.values()]);
    expect(positions.get(f.member.id)?.[0]?.method).toBe('model');
    expect(text).not.toContain(mark);
    const keys = new Set<string>();
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(walk);
      } else if (typeof value === 'object' && value !== null) {
        for (const [key, child] of Object.entries(value)) {
          keys.add(key);
          walk(child);
        }
      }
    };
    walk([...positions.values()]);
    expect([...keys].filter((key) => /party|tall|cents|amount|money|cash/i.test(key))).toEqual([]);
  });

  it('one batched read whatever the number of people', async () => {
    const f = await insertRecordFixture(db, { stage: 'listed', auditStatus: 'none' });
    await recordsOn();
    // A sitting member and a candidate, then every person of the race.
    const two = [f.member, f.candidate];
    const three = [f.member, f.other, f.candidate];
    // The switches and scope rules are read once per 30 seconds; read them before counting.
    await positionsFor(two, { viewerIssueIds: [f.issueId] });
    const few = await captureStatements(() => positionsFor(two, { viewerIssueIds: [f.issueId] }));
    const all = await captureStatements(() =>
      positionsFor(three, { viewerIssueIds: [f.issueId, SECOND_ISSUE] }),
    );
    const marked = (statements: readonly string[]) =>
      statements.filter((text) => text.trimStart().startsWith('/* positions */'));
    expect(marked(all.statements)).toHaveLength(3);
    expect(marked(few.statements)).toHaveLength(3);
    expect(all.statements.length).toBe(few.statements.length);
  });
});
