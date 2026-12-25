import { sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { insertNotificationRows, newMoneyRow, newVoteRow } from '../notifications/index.ts';
import type { NotificationRowInput } from '../notifications/index.ts';
import {
  insertDataBundle,
  insertJurisdiction,
  insertOffice,
  insertPerson,
} from './factories/index.ts';
import { insertMoneyPersonCycle, insertMoneyScope, insertRecordHold } from './factories-money.ts';
import {
  insertMeasure,
  insertMeasureVersion,
  insertMemberVote,
  insertRecordBody,
  insertRollCall,
} from './factories-records.ts';
import { idAt } from './ids.ts';

// The alert rows of one follower after several loads on one day: the suites of the Activity list
// and of the push read the same rows, so the two say the same number.

const VOTE_DATE = '2027-03-01';
const CYCLE = 2026;

/** Writes the rows a millisecond apart, the first the oldest, from a minute before `now`. */
async function writeInOrder(
  db: Db,
  input: { userId: string; now: Date },
  rows: readonly NotificationRowInput[],
): Promise<void> {
  const from = input.now.getTime() - 60_000;
  await db.transaction((tx) =>
    insertNotificationRows(
      tx,
      rows.map((row, index) => ({
        ...row,
        id: idAt(new Date(from + index)),
        userId: input.userId,
      })),
    ),
  );
}

async function houseOffice(db: Db) {
  const jurisdiction = await insertJurisdiction(db, { name: 'Fixture County', state: 'ZZ' });
  return insertOffice(db, { jurisdictionId: jurisdiction.id, officeTypeId: 'us-house' });
}

/**
 * Votes of one office and one vote day, a row for each load: `counts` votes of Fixture Holder, the
 * oldest load first; before them five votes of another holder; after them two of Fixture Holder
 * whose headline vote is held. Needs `records_on`.
 */
export async function insertVoteLoads(
  db: Db,
  input: { userId: string; now: Date; counts: readonly number[] },
): Promise<void> {
  await db.execute(sql`update app_flags set enabled = true where key = 'records_on'`);
  const office = await houseOffice(db);
  const holder = await insertPerson(db, { name: 'Fixture Holder' });
  const other = await insertPerson(db, { name: 'Fixture Other' });
  const body = await insertRecordBody(db, {
    congress: 'us-house',
    stage: 'listed',
    listedOn: '2026-01-05',
  });
  const load = async (
    person: { id: string; sourceKey: string },
    rollCallCount: number,
    held = false,
  ): Promise<NotificationRowInput> => {
    const measure = await insertMeasure(db, { bodyId: body.id });
    const measureRef = { id: measure.id, sourceKey: measure.sourceKey };
    const version = await insertMeasureVersion(db, { measure: measureRef });
    const rollCall = await insertRollCall(db, {
      body: { id: body.id, sourceKey: body.sourceKey },
      measure: measureRef,
      version: { id: version.id, sourceKey: version.sourceKey },
      voteDate: VOTE_DATE,
    });
    await insertMemberVote(db, {
      rollCall: { id: rollCall.id, measureVersionId: version.id },
      person: { id: person.id, sourceKey: person.sourceKey },
      option: 'yes',
    });
    if (held) {
      await insertRecordHold(db, {
        targetType: 'member_vote',
        targetId: rollCall.id,
        personId: person.id,
        measureId: measure.id,
        targetKey: `${rollCall.sourceKey}|${person.sourceKey}`,
      });
    }
    const bundle = await insertDataBundle(db, { kind: 'records' });
    return newVoteRow({
      officeId: office.id,
      personId: person.id,
      bundleId: bundle.id,
      voteDate: VOTE_DATE,
      rollCallCount,
      issueIds: [],
      headlineRollCallId: rollCall.id,
    });
  };
  const rows = [await load(other, 5)];
  for (const count of input.counts) {
    rows.push(await load(holder, count));
  }
  rows.push(await load(holder, 2, true));
  await writeInOrder(db, input, rows);
}

/**
 * Money reports of one office, a row for each load: one of each name of `people`, the oldest load
 * first, and a name given twice is one person; after them one of a person whose link is held.
 * Needs `funding_on`.
 */
export async function insertMoneyLoads(
  db: Db,
  input: { userId: string; now: Date; people: readonly string[] },
): Promise<void> {
  await db.execute(sql`update app_flags set enabled = true where key = 'funding_on'`);
  await insertMoneyScope(db);
  const office = await houseOffice(db);
  const ids = new Map<string, string>();
  const held = 'Fixture Held';
  const rows: NotificationRowInput[] = [];
  for (const name of [...input.people, held]) {
    let personId = ids.get(name);
    if (personId === undefined) {
      const person = await insertPerson(db, { name });
      personId = person.id;
      ids.set(name, personId);
      await insertMoneyPersonCycle(db, {
        person: { id: person.id, sourceKey: person.sourceKey },
        cycle: CYCLE,
        coverage: 'covered',
        totalReceiptsCents: 4_321_000,
        through: '2026-09-30',
      });
      if (name === held) {
        await insertRecordHold(db, {
          targetType: 'finance_link',
          personId,
          targetKey: `fixture-finance-link-${personId}`,
        });
      }
    }
    const bundle = await insertDataBundle(db, { kind: 'money' });
    rows.push(
      newMoneyRow({
        officeId: office.id,
        personId,
        bundleId: bundle.id,
        scope: 'federal',
        cycle: CYCLE,
      }),
    );
  }
  await writeInOrder(db, input, rows);
}
