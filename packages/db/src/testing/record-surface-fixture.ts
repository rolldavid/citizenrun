import { sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { insertElection, insertOffice } from './factories/civic.ts';
import { insertJurisdiction } from './factories/geo.ts';
import { insertCandidacy, insertOfficeholder, insertPerson } from './factories/people.ts';
import {
  FIXTURE_RECORD_ISSUE_ID,
  insertEntityTopicLink,
  insertIssueFamily,
  insertIssueMoneyList,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureVersion,
  insertMemberVote,
  insertPersonQuote,
  insertPersonReply,
  insertRecordBody,
  insertRecordBodyMember,
  insertRollCall,
  setRecordScopeRule,
} from './factories-records.ts';
import { MONEY_MARKER_NAME } from './money-surface-fixture.ts';

// The fixture of the record boundary suites (TEST-records-no-ranking, TEST-records-surfaces): a
// House body at `listed`, one federal office in ZZ with one officeholder and one filed candidate,
// a measure, a family, a roll call, a quote and a reply that each carry a marker no other fixture
// holds, and the issue's published money list with a listed placement of the money fixture's
// marker committee. Every name, key
// and text is a fixture value; no individual is named. The money fixture
// (insertMoneySurfaceFixture) is inserted first, so `funding_on` and the federal scope exist.

/** The marker every record text of the fixture carries. */
export const RECORD_MARKER = 'Zqxrecord';

/** What a calling test names of the fixture. */
export type RecordSurfaceFixture = {
  officeId: string;
  officeSlug: string;
  holderId: string;
  holderSlug: string;
  candidateId: string;
  measureSlug: string;
  issueId: string;
};

const HOLDER = { name: 'Fixture Recordholder', slug: 'fixture-recordholder' };
const CANDIDATE = { name: 'Fixture Recordrunner', slug: 'fixture-recordrunner' };
const MEASURE_SLUG = `${RECORD_MARKER.toLowerCase()}-fixture-measure`;
const LISTED_ON = '2026-06-01';
const AS_OF = '2026-11-01';
const WINDOW_FROM = '2025-01-03';
const VOTE_DATE = '2025-03-10';

/**
 * Inserts the fixture with the record factories and turns `records_on` and `topic_lines_on` on, with
 * the federal money scope's topic lines live and the `US` lists rule on. Run
 * insertMoneySurfaceFixture first. The calling test empties its record context cache and advances
 * its clock by 30,000 ms, so the flag helper reads the switches again.
 */
export async function insertRecordSurfaceFixture(db: Db): Promise<RecordSurfaceFixture> {
  const issueId = FIXTURE_RECORD_ISSUE_ID;
  const body = await insertRecordBody(db, {
    congress: 'us-house',
    stage: 'listed',
    listedOn: LISTED_ON,
    asOf: AS_OF,
    windowFrom: WINDOW_FROM,
  });
  const bodyRef = { id: body.id, sourceKey: body.sourceKey };

  const zz = await insertJurisdiction(db, { state: 'ZZ' });
  const office = await insertOffice(db, { jurisdictionId: zz.id, officeTypeId: 'us-house' });
  const holder = await insertPerson(db, {
    name: HOLDER.name,
    slug: HOLDER.slug,
    firstName: 'Fixture',
    lastName: 'Recordholder',
  });
  const candidate = await insertPerson(db, {
    name: CANDIDATE.name,
    slug: CANDIDATE.slug,
    firstName: 'Fixture',
    lastName: 'Recordrunner',
  });
  await insertOfficeholder(db, { personId: holder.id, officeId: office.id });
  const election = await insertElection(db, { officeId: office.id });
  await insertCandidacy(db, { personId: candidate.id, electionId: election.id });
  const holderRef = { id: holder.id, sourceKey: holder.sourceKey };

  const family = await insertIssueFamily(db, {
    issueId,
    topicName: `${RECORD_MARKER} fixture topic`,
    issueTopicName: `${RECORD_MARKER} fixture issue topic`,
    effectPhrase: `${RECORD_MARKER} fixture effect`,
    reversePhrase: `${RECORD_MARKER} fixture reverse`,
    outcomeName: `${RECORD_MARKER} fixture outcome`,
  });
  const measure = await insertMeasure(db, {
    bodyId: body.id,
    slug: MEASURE_SLUG,
    identifier: `H.R. ${RECORD_MARKER}`,
    title: `${RECORD_MARKER} fixture measure`,
  });
  const measureRef = { id: measure.id, sourceKey: measure.sourceKey };
  const version = await insertMeasureVersion(db, { measure: measureRef });
  const versionRef = { id: version.id, sourceKey: version.sourceKey, measureId: measure.id };
  await insertMeasureLabel(db, {
    version: versionRef,
    family: { id: family.id, sourceKey: family.sourceKey, issueId },
    quote: `${RECORD_MARKER} fixture quote of the text`,
  });
  const rollCall = await insertRollCall(db, {
    body: bodyRef,
    measure: measureRef,
    version: versionRef,
    voteDate: VOTE_DATE,
  });
  await insertMemberVote(db, {
    rollCall: { id: rollCall.id, measureVersionId: version.id },
    person: holderRef,
    option: 'yes',
  });
  await insertRecordBodyMember(db, {
    body: bodyRef,
    person: holderRef,
    officeId: office.id,
    firstDay: WINDOW_FROM,
    rollCallsInService: 1,
    rollCallsLinked: 1,
    votesCast: 1,
    complete: true,
  });
  await insertPersonQuote(db, {
    person: holderRef,
    issueId,
    quote: `${RECORD_MARKER} fixture statement`,
    pageDate: '2026-01-15',
  });
  await insertPersonReply(db, {
    person: holderRef,
    issueId,
    body: `${RECORD_MARKER} fixture reply`,
  });

  // A listed placement of the money fixture's marker committee on the fixture's issue.
  const [committee] = await db.execute<{ id: string; source_key: string }>(
    sql`select id, source_key from donor_entities where display_name = ${MONEY_MARKER_NAME}`,
    'objects',
  );
  if (committee === undefined) {
    throw new Error('Insert the money surface fixture before the record surface fixture.');
  }
  await insertEntityTopicLink(db, {
    entity: { id: committee.id, sourceKey: committee.source_key },
    issueId,
    status: 'listed',
  });

  await insertIssueMoneyList(db, { issueId, listedCount: 1, approvedOn: '2026-10-01' });

  await setRecordScopeRule(db, 'US', { lists: 'on' });
  await db.execute(sql`update money_scopes set topic_lines_live = true where scope = 'federal'`);
  await db.execute(
    sql`update app_flags set enabled = true where key in ('records_on', 'topic_lines_on')`,
  );
  return {
    officeId: office.id,
    officeSlug: office.slug,
    holderId: holder.id,
    holderSlug: HOLDER.slug,
    candidateId: candidate.id,
    measureSlug: MEASURE_SLUG,
    issueId,
  };
}

// Children before parents: evidence names claims, roll calls, labels and quotes; votes, quotes and
// members name roll calls and bodies; labels name versions and families; versions, sponsors and
// roll calls name measures; measures and roll calls name bodies.
const CLEAR_ORDER = [
  'position_claim_evidence',
  'position_claims',
  'record_body_members',
  'person_replies',
  'person_quotes',
  'member_votes',
  'roll_calls',
  'measure_sponsors',
  'measure_labels',
  'measure_versions',
  'measures',
  'issue_families',
  'record_bodies',
  'entity_topic_links',
  'issue_money_lists',
] as const;

/**
 * Deletes every row of the record tables, children first, and puts the switch rows back to the
 * migration's values: `records_on` and `topic_lines_on` off, every scope's lists on and directions
 * off.
 */
export async function clearRecordTables(db: Db): Promise<void> {
  for (const table of CLEAR_ORDER) {
    await db.execute(sql`delete from ${sql.identifier(table)}`);
  }
  await db.execute(
    sql`update app_flags set enabled = false where key in ('records_on', 'topic_lines_on')`,
  );
  await db.execute(sql`update record_scope_rules set lists = 'on', directions = 'off'`);
}
