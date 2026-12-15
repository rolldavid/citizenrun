import { ISSUE_IDS } from '@citizenrun/shared';
import type { MemberVoteOption } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  captureStatements,
  getTestDb,
  insertIssueFamily,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureSponsor,
  insertMeasureVersion,
  insertMemberVote,
  insertPerson,
  insertPersonQuote,
  insertRecordBody,
  insertRecordHold,
  insertRollCall,
} from '../testing/index.ts';
import type { FamilyRef, RecordRef } from '../testing/index.ts';
import { winPathRecordRows } from './win-path.ts';
import type { WinPathRecordPerson } from './win-path.ts';

// The record reads of the win path: the newest rows per issue, what is listed, own words, and the
// statements they cost.

const ISSUE_A = ISSUE_IDS[0];
const ISSUE_B = ISSUE_IDS[1];
const ISSUE_C = ISSUE_IDS[2];

type Setup = {
  db: Db;
  body: RecordRef;
  person: RecordRef;
  families: Record<string, FamilyRef>;
};

async function setup(): Promise<Setup> {
  const db = getTestDb();
  const body = await insertRecordBody(db, { stage: 'listed', listedOn: '2026-06-01' });
  const person = await insertPerson(db, { name: 'Fixture Holder' });
  const families: Record<string, FamilyRef> = {};
  for (const issueId of [ISSUE_A, ISSUE_B, ISSUE_C]) {
    const family = await insertIssueFamily(db, { issueId });
    families[issueId] = { id: family.id, sourceKey: family.sourceKey, issueId };
  }
  return {
    db,
    body: { id: body.id, sourceKey: body.sourceKey },
    person: { id: person.id, sourceKey: person.sourceKey },
    families,
  };
}

type VoteOptions = {
  family: FamilyRef | null;
  date: string;
  option?: MemberVoteOption;
  titleOnly?: boolean;
};

/** A measure of the body, labelled on the family's issue unless `family` is null, with the person's vote. */
async function vote(
  s: Setup,
  o: VoteOptions,
): Promise<{ measureId: string; measureKey: string; rollCallKey: string }> {
  const measure = await insertMeasure(s.db, { bodyId: s.body.id });
  const version = await insertMeasureVersion(s.db, {
    measure: { id: measure.id, sourceKey: measure.sourceKey },
  });
  const versionRef = { id: version.id, sourceKey: version.sourceKey, measureId: measure.id };
  if (o.family !== null) {
    await insertMeasureLabel(
      s.db,
      o.titleOnly === true
        ? {
            version: versionRef,
            family: o.family,
            familyId: null,
            yesMeans: null,
            clean: null,
            binding: null,
            quoteSource: 'title',
            method: 'title_only',
            model: null,
          }
        : { version: versionRef, family: o.family },
    );
  }
  const rollCall = await insertRollCall(s.db, {
    body: s.body,
    measure: { id: measure.id, sourceKey: measure.sourceKey },
    version: { id: version.id, sourceKey: version.sourceKey },
    voteDate: o.date,
  });
  await insertMemberVote(s.db, {
    rollCall: { id: rollCall.id, measureVersionId: null },
    person: s.person,
    option: o.option ?? 'yes',
  });
  return { measureId: measure.id, measureKey: measure.sourceKey, rollCallKey: rollCall.sourceKey };
}

function personOf(s: Setup, ownWords = true): WinPathRecordPerson {
  return { personId: s.person.id, bodyIds: [s.body.id], executiveScopes: [], ownWords };
}

function familyOf(s: Setup, issueId: string): FamilyRef {
  const family = s.families[issueId];
  if (family === undefined) {
    throw new Error('no family');
  }
  return family;
}

describe('winPathRecordRows', () => {
  it('latest votes per issue, newest first, limited', async () => {
    const s = await setup();
    const a = familyOf(s, ISSUE_A);
    const voted: Array<{ measureId: string; rollCallKey: string }> = [];
    for (const date of ['2025-01-10', '2025-03-10', '2025-02-10', '2025-04-10']) {
      voted.push(await vote(s, { family: a, date, option: 'no' }));
    }
    const keys = voted.map((row) => row.rollCallKey);
    await vote(s, { family: familyOf(s, ISSUE_B), date: '2024-06-01' });
    // A sponsored measure on B, dated by its earliest version, is newer than B's vote.
    const sponsored = await insertMeasure(s.db, { bodyId: s.body.id });
    const version = await insertMeasureVersion(s.db, {
      measure: { id: sponsored.id, sourceKey: sponsored.sourceKey },
      versionDate: '2025-05-01',
    });
    await insertMeasureLabel(s.db, {
      version: { id: version.id, sourceKey: version.sourceKey, measureId: sponsored.id },
      family: familyOf(s, ISSUE_B),
    });
    await insertMeasureSponsor(s.db, {
      measure: { id: sponsored.id, sourceKey: sponsored.sourceKey },
      person: s.person,
    });

    const rows = await winPathRecordRows(s.db, {
      people: [personOf(s)],
      issueIds: [ISSUE_A, ISSUE_B],
      limit: 3,
    });
    const onA = rows.latest.filter((row) => row.issueId === ISSUE_A);
    expect(onA.map((row) => row.date)).toEqual(['2025-04-10', '2025-03-10', '2025-02-10']);
    expect(onA[0]).toMatchObject({
      personId: s.person.id,
      kind: 'vote',
      option: 'no',
      rollCallKey: keys[3],
      memberVoteKey: `${keys[3] ?? ''}|${s.person.sourceKey}`,
    });
    expect(onA[0]?.sourceUrl).toMatch(/^https:\/\//);
    expect(onA[0]?.measureUrl).toMatch(/^https:\/\//);
    const onB = rows.latest.filter((row) => row.issueId === ISSUE_B);
    expect(onB.map((row) => [row.kind, row.date])).toEqual([
      ['sponsored', '2025-05-01'],
      ['vote', '2024-06-01'],
    ]);
    expect(onB[0]).toMatchObject({
      identifier: sponsored.identifier,
      option: null,
      memberVoteKey: null,
      measureSlug: sponsored.slug,
    });

    // A held member vote is left out and the next one takes its place.
    await insertRecordHold(s.db, {
      targetType: 'member_vote',
      targetKey: `${keys[3] ?? ''}|${s.person.sourceKey}`,
      personId: s.person.id,
      measureId: voted[3]?.measureId ?? null,
    });
    const held = await winPathRecordRows(s.db, {
      people: [personOf(s)],
      issueIds: [ISSUE_A],
      limit: 3,
    });
    expect(held.latest.map((row) => row.date)).toEqual(['2025-03-10', '2025-02-10', '2025-01-10']);
  });

  it('listed count per issue', async () => {
    const s = await setup();
    for (const date of ['2025-01-10', '2025-02-10', '2025-03-10']) {
      await vote(s, { family: familyOf(s, ISSUE_A), date });
    }
    const held = await vote(s, { family: familyOf(s, ISSUE_A), date: '2025-04-10' });
    await vote(s, { family: familyOf(s, ISSUE_B), date: '2025-01-10' });
    // A hold leaves the row out of the newest rows, never out of what is listed.
    await insertRecordHold(s.db, {
      targetType: 'measure_label',
      targetKey: held.measureKey,
      measureId: held.measureId,
    });
    const rows = await winPathRecordRows(s.db, {
      people: [personOf(s)],
      issueIds: [ISSUE_A, ISSUE_B, ISSUE_C],
      limit: 1,
    });
    const count = (issueId: string): number =>
      rows.listed.filter((row) => row.issueId === issueId).reduce((sum, row) => sum + row.count, 0);
    expect(count(ISSUE_A)).toBe(4);
    expect(count(ISSUE_B)).toBe(1);
    expect(count(ISSUE_C)).toBe(0);
    expect(rows.listed.find((row) => row.issueId === ISSUE_A)).toMatchObject({
      bodyId: s.body.id,
      familyId: familyOf(s, ISSUE_A).id,
    });
    expect(rows.latest.filter((row) => row.issueId === ISSUE_A).map((row) => row.date)).toEqual([
      '2025-03-10',
    ]);
  });

  it('current own words only', async () => {
    const s = await setup();
    const current = await insertPersonQuote(s.db, { person: s.person, issueId: ISSUE_A });
    await insertPersonQuote(s.db, {
      person: s.person,
      issueId: ISSUE_A,
      pageDate: '2025-01-15',
      replacedBy: current.id,
    });
    const voted = await insertRollCall(s.db, { body: s.body });
    await insertPersonQuote(s.db, { person: s.person, issueId: ISSUE_B, rollCallId: voted.id });
    await insertPersonQuote(s.db, { person: s.person, issueId: ISSUE_C, pageDate: null });

    const rows = await winPathRecordRows(s.db, {
      people: [personOf(s)],
      issueIds: [ISSUE_A, ISSUE_B, ISSUE_C],
      limit: 3,
    });
    expect(rows.quotes).toEqual([
      {
        personId: s.person.id,
        issueId: ISSUE_A,
        sourceKey: current.sourceKey,
        quote: current.quote,
        sourceUrl: current.sourceUrl,
        pageDate: '2026-01-15',
        checkedAt: current.checkedAt,
      },
    ]);
    // A person whose own words do not show has none read.
    const withheld = await winPathRecordRows(s.db, {
      people: [personOf(s, false)],
      issueIds: [ISSUE_A],
      limit: 3,
    });
    expect(withheld.quotes).toEqual([]);
  });

  it('four statements for three issues', async () => {
    const s = await setup();
    for (const issueId of [ISSUE_A, ISSUE_B, ISSUE_C]) {
      await vote(s, { family: familyOf(s, issueId), date: '2025-01-10' });
      await insertPersonQuote(s.db, { person: s.person, issueId });
    }
    const one = await captureStatements(() =>
      winPathRecordRows(s.db, { people: [personOf(s)], issueIds: [ISSUE_A], limit: 3 }),
    );
    const three = await captureStatements(() =>
      winPathRecordRows(s.db, {
        people: [personOf(s), personOf(s)],
        issueIds: [ISSUE_A, ISSUE_B, ISSUE_C],
        limit: 3,
      }),
    );
    expect(three.statements.length).toBeLessThanOrEqual(4);
    expect(three.statements.length).toBe(one.statements.length);
    for (const statement of three.statements) {
      expect(statement.trimStart().startsWith('/* win-path-record */')).toBe(true);
    }
    expect(three.result.quotes).toHaveLength(3);
    expect(new Set(three.result.latest.map((row) => row.issueId)).size).toBe(3);
    // Nothing to read sends nothing.
    const none = await captureStatements(() =>
      winPathRecordRows(s.db, { people: [personOf(s)], issueIds: [], limit: 3 }),
    );
    expect(none.statements).toEqual([]);
  });

  it('a vote on an untagged measure is not listed', async () => {
    const s = await setup();
    await vote(s, { family: null, date: '2025-01-10' });
    await vote(s, { family: familyOf(s, ISSUE_A), date: '2025-02-10', titleOnly: true });
    const rows = await winPathRecordRows(s.db, {
      people: [personOf(s)],
      issueIds: [ISSUE_A],
      limit: 3,
    });
    expect(rows.latest).toEqual([]);
    expect(rows.listed).toEqual([]);
  });
});
