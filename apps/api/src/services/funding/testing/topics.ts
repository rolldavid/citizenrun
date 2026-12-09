import type { Db } from '@citizenrun/db';
import type { DonorEntityRow, EntityTopicLinkRow } from '@citizenrun/db/records';
import {
  insertEntityTopicLink,
  insertIssueFamily,
  insertIssueMoneyList,
  insertRecordHold,
  insertRecordOverride,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { resetRecordContextCache } from '../../records/context.ts';
import { FLAG_CACHE_ADVANCE_MS, insertGiver } from './worked-examples.ts';
import type { WorkedExamples } from './worked-examples.ts';

// Test fixtures of the topic lists: two topics' money lists over the worked-example committees.
// Every subject, scan term, quote, page and date below is a fixture value, not a real one.

/** The topic whose list holds several committees, and the one whose list holds one. */
export const LIST_ISSUE = 'defund-israel';
export const SHORT_ISSUE = 'rent-housing';
export const LIST_TOPIC_NAME = 'Fixture foreign aid topic';
export const SHORT_TOPIC_NAME = 'Fixture housing topic';
const REVIEWED_ON = '2026-10-05';
const READ_ON = '2026-10-01';
const SAVED_COPY = 'a'.repeat(64);

type Clocked = { deps: { db: Db; clock: { advance(ms: number): void } } };

/**
 * Publishes the topic lists: `funding_on`, `records_on` and `topic_lines_on` on and the federal
 * scope's topic lines live (the `US` lists rule is on from the migration).
 */
export async function publishTopicLists(app: Clocked): Promise<void> {
  const { db } = app.deps;
  await db.execute(
    sql`update app_flags set enabled = true
        where key in ('funding_on', 'records_on', 'topic_lines_on')`,
  );
  await db.execute(sql`update money_scopes set topic_lines_live = true where scope = 'federal'`);
  refreshContext(app);
}

/** The context read afresh: past the flag helper's 30 seconds, with the scope cache emptied. */
export function refreshContext(app: Clocked): void {
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_ADVANCE_MS);
}

export type TopicFixture = Awaited<ReturnType<typeof insertTopicFixture>>;

/**
 * The two topics' families and money lists, and their placements: on the long list UDP (its
 * connected organisation's words), JStreetPAC (its name), AIPAC PAC (its own words) and a
 * committee with no page (its name), with one queued, one rejected and one withdrawn committee
 * beside them; on the short list NORPAC (its name).
 */
export async function insertTopicFixture(db: Db, w: WorkedExamples) {
  await insertIssueFamily(db, { issueId: LIST_ISSUE, issueTopicName: LIST_TOPIC_NAME });
  await insertIssueFamily(db, { issueId: SHORT_ISSUE, issueTopicName: SHORT_TOPIC_NAME });
  await insertIssueMoneyList(db, {
    issueId: LIST_ISSUE,
    subject: 'Fixture subject of the long list',
    scanTerms: ['ISRAEL', 'PRO-ISRAEL'],
    exclusions: ['FIXTURE EXCLUDED'],
    queuedCount: 1,
    listedCount: 4,
    rejectedCount: 1,
    equalTreatment: {
      committees_listed: 4,
      people_named: { republican: 3, none: 0, democratic: 2 },
      as_of: READ_ON,
    },
    approvedOn: READ_ON,
  });
  await insertIssueMoneyList(db, {
    issueId: SHORT_ISSUE,
    subject: 'Fixture subject of the short list',
    scanTerms: ['FIXTURE'],
    listedCount: 1,
    approvedOn: READ_ON,
  });
  const noPage = await insertGiver(
    db,
    { fecId: 'C99000710', name: 'FIXTURE ISRAEL PAC', type: 'Q' },
    { page: false },
  );
  const queued = await insertGiver(
    db,
    { fecId: 'C99000711', name: 'FIXTURE QUEUED PAC', type: 'Q' },
    { page: false },
  );
  const rejected = await insertGiver(
    db,
    { fecId: 'C99000712', name: 'FIXTURE REJECTED PAC', type: 'Q' },
    { page: false },
  );
  const withdrawn = await insertGiver(
    db,
    { fecId: 'C99000713', name: 'FIXTURE WITHDRAWN PAC', type: 'Q' },
    { page: false },
  );
  const byName = (entity: DonorEntityRow, issueId: string, term: string) =>
    insertEntityTopicLink(db, {
      entity,
      issueId,
      basis: 'name',
      term,
      reviewedOn: REVIEWED_ON,
    });
  const udp = await insertEntityTopicLink(db, {
    entity: w.committees.udp,
    issueId: LIST_ISSUE,
    basis: 'connected_org_statement',
    term: null,
    quote: 'the fixture organization works for the fixture subject',
    quoteUrl: 'https://aipac.example.test/about',
    quoteReadOn: READ_ON,
    savedCopySha256: SAVED_COPY,
    connectedOrgName: 'AIPAC',
    connectedOrgSource: 'bulk_cm',
    method: 'registration_queue',
    reviewedOn: REVIEWED_ON,
  });
  const aipac = await insertEntityTopicLink(db, {
    entity: w.committees.aipac,
    issueId: LIST_ISSUE,
    basis: 'own_statement',
    term: null,
    quote: 'a fixture description of the committee',
    quoteUrl: 'https://aipac.example.test/pac',
    quoteReadOn: READ_ON,
    savedCopySha256: SAVED_COPY,
    reviewedOn: REVIEWED_ON,
  });
  const jstreet = await byName(w.committees.jstreet, LIST_ISSUE, 'ISRAEL');
  const listedNoPage = await byName(noPage, LIST_ISSUE, 'ISRAEL');
  const norpac = await byName(w.committees.norpac, SHORT_ISSUE, 'FIXTURE');
  await insertEntityTopicLink(db, {
    entity: queued,
    issueId: LIST_ISSUE,
    basis: null,
    term: null,
    status: 'queued',
    reviewedOn: null,
  });
  await insertEntityTopicLink(db, {
    entity: rejected,
    issueId: LIST_ISSUE,
    status: 'rejected',
    term: 'ISRAEL',
    reviewedOn: REVIEWED_ON,
  });
  const withdrawnLink = await byName(withdrawn, LIST_ISSUE, 'ISRAEL');
  await withdrawPlacement(db, withdrawnLink);
  return {
    committees: { noPage, queued, rejected, withdrawn },
    links: { udp, aipac, jstreet, listedNoPage, norpac, withdrawn: withdrawnLink },
  };
}

/** An active hold on a placement, as a report places it. */
export async function holdPlacement(db: Db, link: EntityTopicLinkRow): Promise<void> {
  await insertRecordHold(db, {
    targetType: 'entity_topic_link',
    targetKey: link.sourceKey,
    targetId: link.id,
    issueId: link.issueId,
  });
}

/** An active override that withdraws a placement. */
export async function withdrawPlacement(db: Db, link: EntityTopicLinkRow): Promise<void> {
  await insertRecordOverride(db, {
    targetType: 'entity_topic_link',
    targetKey: link.sourceKey,
    targetId: link.id,
    issueId: link.issueId,
    value: { target_type: 'entity_topic_link', action: 'withdraw' },
  });
}
