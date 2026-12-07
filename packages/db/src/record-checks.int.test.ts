import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { newId } from '@citizenrun/shared';
import { personQuotes } from './schema/records.ts';
import {
  getTestDb,
  insertEntityTopicLink,
  insertIssueFamily,
  insertIssueMoneyList,
  insertJurisdiction,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureVersion,
  insertPerson,
  insertPersonQuote,
  insertPositionClaim,
  insertPositionClaimEvidence,
  insertRecordBody,
  insertRecordBodyMember,
  insertRecordHold,
  insertRollCall,
  makePersonQuote,
  setRecordScopeRule,
} from './testing/index.ts';

// The behaviour the record tables' constraints promise, row by row, on factory rows in the
// fixture state `ZZ` (a real state code only where a check names one).

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const NOT_NULL_VIOLATION = '23502';
const FOREIGN_KEY_VIOLATION = '23503';

type DatabaseError = { code?: unknown; constraint?: unknown; column?: unknown };

// The Postgres error under a Drizzle query error: the first error in the cause chain with a code.
function databaseError(error: unknown): DatabaseError | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && typeof current === 'object' && current !== null; depth += 1) {
    if ('code' in current && typeof current.code === 'string') {
      return current;
    }
    current = 'cause' in current ? current.cause : null;
  }
  return null;
}

/** The database error an attempt fails with; the attempt must fail. */
async function refusal(attempt: Promise<unknown>): Promise<DatabaseError | null> {
  return attempt.then(
    () => {
      throw new Error('the statement was accepted');
    },
    (caught: unknown) => databaseError(caught),
  );
}

async function expectCheck(attempt: Promise<unknown>, constraint: string): Promise<void> {
  expect(await refusal(attempt)).toMatchObject({ code: CHECK_VIOLATION, constraint });
}

async function countOf(query: SQL): Promise<number> {
  const [row] = await getTestDb().execute<{ n: number }>(query, 'objects');
  return row?.n ?? -1;
}

const TODAY = '2026-06-15';

describe('the record tables', () => {
  it('a listed own_statement topic link needs its saved copy', async () => {
    const db = getTestDb();
    const ownStatement = {
      basis: 'own_statement',
      term: null,
      quote: 'Fixture statement of purpose',
      quoteUrl: 'https://fixture.example.test/about',
      quoteReadOn: TODAY,
      status: 'listed',
    } as const;
    await expectCheck(
      insertEntityTopicLink(db, { ...ownStatement, savedCopySha256: null }),
      'entity_topic_links_basis_shape_check',
    );
    const listed = await insertEntityTopicLink(db, {
      ...ownStatement,
      savedCopySha256: 'b'.repeat(64),
    });
    expect(listed.basis).toBe('own_statement');
  });

  it('directed needs a passed audit, and local bodies are never directed', async () => {
    const db = getTestDb();
    const shown = { stage: 'directed', listedOn: TODAY, directedOn: TODAY } as const;
    await expectCheck(
      insertRecordBody(db, { ...shown, auditStatus: 'in_progress' }),
      'record_bodies_directed_check',
    );
    const jurisdiction = await insertJurisdiction(db);
    await expectCheck(
      insertRecordBody(db, {
        ...shown,
        auditStatus: 'passed',
        auditedOn: TODAY,
        tier: 'local',
        jurisdictionId: jurisdiction.id,
        legistarClient: 'fixture-city',
        sourceKey: 'legistar:fixture-city',
      }),
      'record_bodies_local_check',
    );
    const directed = await insertRecordBody(db, {
      ...shown,
      auditStatus: 'passed',
      auditedOn: TODAY,
    });
    expect(directed.stage).toBe('directed');
  });

  it('a category needs five counted votes and a majority', async () => {
    const db = getTestDb();
    await expectCheck(
      insertPositionClaim(db, {
        advancesFor: 4,
        advancesOf: 4,
        advancesPassed: 4,
        kSide: 4,
        mCounted: 4,
        category: 'mostly_for',
      }),
      'position_claims_category_rule_check',
    );
    await expectCheck(
      insertPositionClaim(db, {
        advancesFor: 2,
        advancesOf: 6,
        advancesPassed: 6,
        kSide: 2,
        mCounted: 6,
        category: 'mostly_for',
      }),
      'position_claims_category_rule_check',
    );
    const counted = await insertPositionClaim(db, {
      advancesFor: 5,
      advancesOf: 5,
      advancesPassed: 5,
      kSide: 5,
      mCounted: 5,
      category: 'mostly_for',
    });
    expect(counted.category).toBe('mostly_for');
  });

  it("evidence rests on the member's own vote", async () => {
    const db = getTestDb();
    const claim = await insertPositionClaim(db);
    const otherRollCall = await insertRollCall(db);
    const label = await insertMeasureLabel(db);
    expect(
      await refusal(
        insertPositionClaimEvidence(db, {
          claimId: claim.id,
          personId: claim.personId,
          rollCallId: otherRollCall.id,
          measureLabelId: label.id,
        }),
      ),
    ).toMatchObject({
      code: FOREIGN_KEY_VIOLATION,
      constraint: 'position_claim_evidence_member_vote_fkey',
    });
  });

  it('a present vote never counts', async () => {
    const db = getTestDb();
    await expectCheck(
      insertPositionClaimEvidence(db, { vote: 'present', counted: true }),
      'position_claim_evidence_counted_check',
    );
    const absence = await insertPositionClaimEvidence(db, { vote: 'present', counted: false });
    expect(absence.counted).toBe(false);
  });

  it('one active hold per measure', async () => {
    const db = getTestDb();
    const measure = await insertMeasure(db);
    const version = await insertMeasureVersion(db, { measure });
    const versionRef = { id: version.id, sourceKey: version.sourceKey, measureId: measure.id };
    const first = await insertMeasureLabel(db, { version: versionRef });
    const second = await insertMeasureLabel(db, { version: versionRef });
    await insertRecordHold(db, {
      targetType: 'measure_label',
      targetId: first.id,
      measureId: measure.id,
      targetKey: first.sourceKey,
    });
    expect(
      await refusal(
        insertRecordHold(db, {
          targetType: 'measure_label',
          targetId: second.id,
          measureId: measure.id,
          targetKey: second.sourceKey,
        }),
      ),
    ).toMatchObject({ code: UNIQUE_VIOLATION, constraint: 'record_holds_one_measure' });
  });

  it('contested means at least ten percent on the losing side', async () => {
    const db = getTestDb();
    await expectCheck(
      insertRollCall(db, { yesCount: 95, noCount: 5 }),
      'roll_calls_contest_rule_check',
    );
    const contested = await insertRollCall(db, { yesCount: 90, noCount: 10 });
    expect(contested.contest).toBe('contested');
  });

  it("completeness is ninety-five percent of the member's own service", async () => {
    const db = getTestDb();
    await expectCheck(
      insertRecordBodyMember(db, { rollCallsInService: 100, rollCallsLinked: 94, complete: true }),
      'record_body_members_complete_check',
    );
    const complete = await insertRecordBodyMember(db, {
      rollCallsInService: 100,
      rollCallsLinked: 95,
      complete: true,
    });
    expect(complete.complete).toBe(true);
  });

  it('the scope rules and the flags', async () => {
    const db = getTestDb();
    await expectCheck(
      setRecordScopeRule(db, 'NC', { lists: 'off', directions: 'on' }),
      'record_scope_rules_order_check',
    );
    await expectCheck(
      db.execute(sql`insert into app_flags (key, enabled) values ('records_x', false)`),
      'app_flags_key_check',
    );
    await setRecordScopeRule(db, 'NC', { directions: 'on' });
    expect(
      await countOf(
        sql`select count(*)::int as n from record_scope_rules
            where scope = 'NC' and lists = 'on' and directions = 'on'`,
      ),
    ).toBe(1);
    await expect(setRecordScopeRule(db, 'ZZ', { lists: 'off' })).rejects.toThrow(RangeError);
  });

  it('checks that a null could pass', async () => {
    const db = getTestDb();
    await expectCheck(
      insertRollCall(db, { kind: 'procedure', yesRelation: 'none', notCountedReason: null }),
      'roll_calls_reason_rule_check',
    );
    await expectCheck(insertRecordBody(db, { state: null }), 'record_bodies_scope_check');
  });

  it('a quote is replaced in one transaction', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const personRef = { id: person.id, sourceKey: person.sourceKey };
    const older = await insertPersonQuote(db, { person: personRef });
    const newer = makePersonQuote({ person: personRef });
    await db.transaction(async (tx) => {
      // The older row first, naming a row that does not exist until the next statement.
      await tx.execute(
        sql`update person_quotes set replaced_by = ${newer.id} where id = ${older.id}`,
      );
      await tx.insert(personQuotes).values(newer);
    });
    expect(
      await countOf(
        sql`select count(*)::int as n from person_quotes
            where person_id = ${person.id} and replaced_by is null and roll_call_id is null`,
      ),
    ).toBe(1);
    expect(await refusal(insertPersonQuote(db, { person: personRef }))).toMatchObject({
      code: UNIQUE_VIOLATION,
      constraint: 'person_quotes_one_current',
    });
  });

  it('untied votes', async () => {
    const db = getTestDb();
    await expectCheck(
      insertRollCall(db, { notCountedReason: 'no_version' }),
      'roll_calls_reason_rule_check',
    );
    await expectCheck(
      insertRollCall(db, { measureVersionId: null }),
      'roll_calls_reason_rule_check',
    );
    const untied = await insertRollCall(db, {
      measureVersionId: null,
      notCountedReason: 'no_version',
    });
    expect(untied).toMatchObject({ measureVersionId: null, notCountedReason: 'no_version' });
    await expectCheck(
      insertRecordBody(db, { officialHosts: [] }),
      'record_bodies_official_hosts_check',
    );
  });

  it('families and money lists', async () => {
    const db = getTestDb();
    const missing = await refusal(
      db.execute(
        sql`insert into issue_families
              (id, source_key, issue_id, topic_name, effect_phrase, reverse_phrase, outcome_name,
               exclusions, sort, version)
            values (${newId()}::uuid, (select id from issues order by sort limit 1) || '.fixture-family-x',
                    (select id from issues order by sort limit 1), 'Fixture topic', 'fixture effect',
                    'fixture reverse', 'fixture outcome', '{}', 900, '2026.1')`,
      ),
    );
    expect(missing).toMatchObject({ code: NOT_NULL_VIOLATION, column: 'issue_topic_name' });
    const family = await insertIssueFamily(db);
    expect(family).toMatchObject({
      issueTopicName: 'Fixture issue topic',
      topicNameEs: null,
      issueTopicNameEs: null,
      effectPhraseEs: null,
      reversePhraseEs: null,
      outcomeNameEs: null,
    });
    const list = await insertIssueMoneyList(db);
    expect(list.approvedOn).toBeNull();
    await db.execute(
      sql`update issue_money_lists set approved_on = ${TODAY} where id = ${list.id}`,
    );
    expect(
      await countOf(
        sql`select count(*)::int as n from issue_money_lists
            where id = ${list.id} and approved_on = ${TODAY}`,
      ),
    ).toBe(1);
  });
});
