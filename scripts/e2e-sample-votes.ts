// Made-up votes for the share journey (apps/mobile/e2e/web/share.spec.ts), for a seeded stack whose
// sample holds no records: a member of a made-up House seat, a bill and the member's vote on it.
// Test tooling only: no app or worker code imports it, and importing it starts nothing. The
// factories are read one by one, since the entry point of the database's test harness needs a test
// runner round it.
import type { Db } from '../packages/db/src/client.ts';
import { insertOffice } from '../packages/db/src/testing/factories/civic.ts';
import { insertJurisdiction } from '../packages/db/src/testing/factories/geo.ts';
import { insertOfficeholder, insertPerson } from '../packages/db/src/testing/factories/people.ts';
import {
  insertMeasure,
  insertMeasureVersion,
  insertMemberVote,
  insertRecordBody,
  insertRecordBodyMember,
  insertRollCall,
} from '../packages/db/src/testing/factories-records.ts';

/** The member whose votes these are. */
export const SAMPLE_VOTER = 'Fixture Sample Member';

export async function insertSampleVotes(db: Db): Promise<void> {
  const body = await insertRecordBody(db, {
    congress: 'us-house',
    stage: 'listed',
    listedOn: '2026-06-01',
    windowFrom: '2025-01-03',
    asOf: '2026-11-01',
  });
  const bodyRef = { id: body.id, sourceKey: body.sourceKey };
  const place = await insertJurisdiction(db, { state: 'ZZ' });
  const office = await insertOffice(db, { jurisdictionId: place.id, officeTypeId: 'us-house' });
  const member = await insertPerson(db, {
    name: SAMPLE_VOTER,
    firstName: 'Fixture',
    lastName: 'Sample Member',
  });
  const person = { id: member.id, sourceKey: member.sourceKey };
  await insertOfficeholder(db, { personId: member.id, officeId: office.id });
  await insertRecordBodyMember(db, {
    body: bodyRef,
    person,
    officeId: office.id,
    firstDay: '2025-01-03',
    rollCallsInService: 2,
    rollCallsLinked: 2,
    votesCast: 2,
    complete: true,
  });
  for (const [title, voteDate] of [
    ['Fixture Bridge Repair Act', '2025-03-10'],
    ['Fixture Water Testing Act', '2025-03-11'],
  ] as const) {
    const bill = await insertMeasure(db, { bodyId: body.id, title });
    const measure = { id: bill.id, sourceKey: bill.sourceKey };
    const text = await insertMeasureVersion(db, { measure });
    const rollCall = await insertRollCall(db, {
      body: bodyRef,
      measure,
      version: { id: text.id, sourceKey: text.sourceKey },
      voteDate,
    });
    await insertMemberVote(db, {
      rollCall: { id: rollCall.id, measureVersionId: text.id },
      person,
      option: 'yes',
    });
  }
}
