import type { Db } from '@citizenrun/db';
import {
  FIXTURE_RECORD_ISSUE_ID,
  MONEY_MARKER_CENTS,
  captureStatements,
  getTestDb,
  insertCandidacy,
  insertElection,
  insertIssueFamily,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureVersion,
  insertMemberVote,
  insertMoneySurfaceFixture,
  insertOffice,
  insertPerson,
  insertRecordBody,
  insertRecordBodyMember,
  insertRollCall,
  setRecordScopeRule,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { recordSitemapPaths } from './record-paths.ts';

// The sitemap's record-page reader (CTL-109, D-949) on the money surface fixture, with a House
// body that seats the fixture's officeholder and its filed candidate for the record cases.

const METHOD_PAGES = ['/how-we-count', '/corrections'];

let fixture: MoneySurfaceFixture;

beforeEach(async () => {
  fixture = await insertMoneySurfaceFixture(getTestDb());
});

async function listed(): Promise<string[]> {
  const paths: string[] = [];
  for await (const path of recordSitemapPaths(getTestDb(), new Date())) {
    paths.push(path);
  }
  return paths;
}

function holderSlug(): string {
  return fixture.personSlugs[0] ?? '';
}

function candidateSlug(): string {
  return fixture.personSlugs[1] ?? '';
}

type RecordRows = { shownSlug: string; offSlug: string; unlabelledSlug: string };

/**
 * A listed House body (the fixture's office is a House seat): one labelled measure the holder voted
 * on, one measure with no label, and a measure of a state body stored `off`.
 */
async function insertRecordRows(db: Db): Promise<RecordRows> {
  const body = await insertRecordBody(db, {
    congress: 'us-house',
    stage: 'listed',
    listedOn: '2026-06-01',
  });
  const bodyRef = { id: body.id, sourceKey: body.sourceKey };
  const [holder] = await db.execute<{ id: string; source_key: string }>(
    sql`select id, source_key from people where id = ${fixture.personIds[0] ?? ''}::uuid`,
    'objects',
  );
  const family = await insertIssueFamily(db, {
    issueId: FIXTURE_RECORD_ISSUE_ID,
    sourceKey: `${FIXTURE_RECORD_ISSUE_ID}.sitemap-family`,
  });

  const shown = await insertMeasure(db, { bodyId: body.id });
  const version = await insertMeasureVersion(db, {
    measure: { id: shown.id, sourceKey: shown.sourceKey },
  });
  const versionRef = { id: version.id, sourceKey: version.sourceKey, measureId: shown.id };
  await insertMeasureLabel(db, {
    version: versionRef,
    family: { id: family.id, sourceKey: family.sourceKey, issueId: family.issueId },
  });
  const rollCall = await insertRollCall(db, {
    body: bodyRef,
    measure: { id: shown.id, sourceKey: shown.sourceKey },
    version: versionRef,
    voteDate: '2025-03-10',
  });
  await insertMemberVote(db, {
    rollCall: { id: rollCall.id, measureVersionId: null },
    person: { id: holder?.id ?? '', sourceKey: holder?.source_key ?? '' },
    option: 'yes',
  });

  const unlabelled = await insertMeasure(db, { bodyId: body.id });
  const offBody = await insertRecordBody(db);
  const off = await insertMeasure(db, { bodyId: offBody.id });
  return { shownSlug: shown.slug, offSlug: off.slug, unlabelledSlug: unlabelled.slug };
}

async function turnRecordsOn(db: Db): Promise<void> {
  await db.execute(sql`update app_flags set enabled = true where key = 'records_on'`);
}

describe('recordSitemapPaths', () => {
  it("a shown person's funding page, a shown committee page and the method pages are listed", async () => {
    expect(await listed()).toEqual([
      `/c/${holderSlug()}/funding`,
      `/c/${candidateSlug()}/funding`,
      `/committees/${fixture.fecId}`,
      ...METHOD_PAGES,
    ]);
  });

  it('a held or switched-off person is not listed', async () => {
    const db = getTestDb();
    const holder = fixture.personIds[0] ?? '';
    // Every finance link of the officeholder held.
    await db.execute(
      sql`insert into record_holds (id, target_type, target_id, person_id, target_key, status, placed_by)
          select gen_random_uuid(), 'finance_link', l.id, l.person_id, l.source_key, 'active', 'admin'
          from finance_filer_links l where l.person_id = ${holder}::uuid`,
    );
    expect(await listed()).toEqual([
      `/c/${candidateSlug()}/funding`,
      `/committees/${fixture.fecId}`,
      ...METHOD_PAGES,
    ]);
    await db.execute(
      sql`update app_flags set enabled = false where key in ('funding_on', 'records_on')`,
    );
    expect(await listed()).toEqual([]);
  });

  it('a person or committee whose subject is gone is not listed', async () => {
    const db = getTestDb();
    await db.execute(
      sql`update people set retired_at = now() where id = ${fixture.personIds[1] ?? ''}::uuid`,
    );
    await db.execute(
      sql`update donor_entities set retired_at = now() where fec_committee_id = ${fixture.fecId}`,
    );
    expect(await listed()).toEqual([`/c/${holderSlug()}/funding`, ...METHOD_PAGES]);
  });

  it('nothing is listed while the federal money scope holds no period', async () => {
    await getTestDb().execute(sql`update app_flags set enabled = false where key = 'records_on'`);
    await getTestDb().execute(sql`delete from money_scopes`);
    expect(await listed()).toEqual([]);
  });

  it('the records parts list each shown record and measure page', async () => {
    const db = getTestDb();
    await db.execute(
      sql`update app_flags set enabled = false where key in ('funding_on', 'records_on')`,
    );
    const rows = await insertRecordRows(db);
    // records_on off: no record part, and no method page with both switches off.
    expect(await listed()).toEqual([]);
    await turnRecordsOn(db);
    const holderFirst = holderSlug() < candidateSlug();
    const people = holderFirst ? [holderSlug(), candidateSlug()] : [candidateSlug(), holderSlug()];
    const measures = [rows.shownSlug, rows.unlabelledSlug].sort();
    expect(await listed()).toEqual([
      // The officeholder's seat and the filed candidate's race are both in the House.
      ...people.map((slug) => `/c/${slug}/record`),
      // Only the topic the officeholder has a listed row on.
      `/c/${holderSlug()}/record/${FIXTURE_RECORD_ISSUE_ID}`,
      // Every measure of the shown body; none of the body stored off.
      ...measures.map((slug) => `/measures/${slug}`),
      ...METHOD_PAGES,
    ]);
    const paths = await listed();
    expect(paths).not.toContain(`/measures/${rows.offSlug}`);
    // A vote worked out from the result is under no topic, so it opens no topic page.
    const topic = `/c/${holderSlug()}/record/${FIXTURE_RECORD_ISSUE_ID}`;
    await db.execute(sql`update roll_calls set vote_basis = 'tally_derived'`);
    expect(await listed()).toEqual(paths.filter((path) => path !== topic));
  });

  it('a person with an earlier office alone has a page, and a topic for votes of that service', async () => {
    const db = getTestDb();
    const rows = await insertRecordRows(db);
    const former = await insertPerson(db);
    const [found] = await db.execute<{ body_id: string; roll_call_id: string }>(
      sql`select rc.body_id, rc.id as roll_call_id
          from roll_calls rc join measures m on m.id = rc.measure_id
          where m.slug = ${rows.shownSlug}`,
      'objects',
    );
    const person = { id: former.id, sourceKey: former.sourceKey };
    await insertMemberVote(db, {
      rollCall: { id: found?.roll_call_id ?? '', measureVersionId: null },
      person,
      option: 'yes',
    });
    await turnRecordsOn(db);
    const page = `/c/${former.slug}/record`;
    const topic = `${page}/${FIXTURE_RECORD_ISSUE_ID}`;
    const own = async () => (await listed()).filter((path) => path.startsWith(page));
    // Votes on file and no membership: no page.
    expect(await own()).toEqual([]);
    await insertRecordBodyMember(db, {
      body: { id: found?.body_id ?? '', sourceKey: 'us-house' },
      person,
      firstDay: '2025-01-03',
      lastDay: '2025-12-31',
      isCurrent: false,
    });
    expect(await own()).toEqual([page, topic]);
    // The vote falls outside the days served.
    await db.execute(
      sql`update record_body_members set first_day = '2025-06-01' where person_id = ${former.id}::uuid`,
    );
    expect(await own()).toEqual([page]);
    await setRecordScopeRule(db, 'US', { lists: 'off' });
    expect(await own()).toEqual([]);
  });

  it('none for a scope whose lists is off', async () => {
    const db = getTestDb();
    const rows = await insertRecordRows(db);
    await turnRecordsOn(db);
    expect(await listed()).toContain(`/measures/${rows.shownSlug}`);
    await setRecordScopeRule(db, 'US', { lists: 'off' });
    const paths = await listed();
    expect(
      paths.filter((path) => path.includes('/record') || path.startsWith('/measures/')),
    ).toEqual([]);
    // The funding paths and the method pages stay.
    expect(paths).toContain(`/c/${holderSlug()}/funding`);
    expect(paths).toEqual(expect.arrayContaining(METHOD_PAGES));
  });

  it('a merged, roster-only or retired person has no record page; a withdrawn candidate none', async () => {
    const db = getTestDb();
    await insertRecordRows(db);
    await turnRecordsOn(db);
    await db.execute(
      sql`update candidacies set status = 'withdrawn' where person_id = ${fixture.personIds[1] ?? ''}::uuid`,
    );
    await db.execute(
      sql`update people set roster_only = true where id = ${fixture.personIds[0] ?? ''}::uuid`,
    );
    expect((await listed()).filter((path) => path.includes('/record'))).toEqual([]);
  });

  it("a candidate's page follows the race stood in now, not a committee for a later year", async () => {
    const db = getTestDb();
    await insertRecordRows(db);
    await turnRecordsOn(db);
    const page = `/c/${candidateSlug()}/record`;
    expect(await listed()).toContain(page);
    // No body covers a mayor's office.
    const mayor = await insertOffice(db, { officeTypeId: 'mayor' });
    const later = await insertElection(db, { officeId: mayor.id, electionDate: '2040-11-06' });
    await insertCandidacy(db, {
      personId: fixture.personIds[1] ?? '',
      electionId: later.id,
      status: 'committee_registered',
    });
    expect(await listed()).toContain(page);
  });

  it('a measure takes its newest roll call body when it has none of its own', async () => {
    const db = getTestDb();
    const rows = await insertRecordRows(db);
    await turnRecordsOn(db);
    await db.execute(sql`update measures set body_id = null where slug = ${rows.shownSlug}`);
    expect(await listed()).toContain(`/measures/${rows.shownSlug}`);
    await db.execute(sql`update record_bodies set stage = 'off' where source_key = 'us-house'`);
    expect(await listed()).not.toContain(`/measures/${rows.shownSlug}`);
  });

  it('the statement reads no amount', async () => {
    await insertRecordRows(getTestDb());
    await turnRecordsOn(getTestDb());
    const { result, statements } = await captureStatements(listed);
    expect(result.length).toBeGreaterThan(5);
    const marked = statements.filter((text) => text.includes('/* sitemap-record-paths */'));
    expect(marked).toHaveLength(1);
    expect(statements.filter((text) => !text.startsWith('/* sitemap-record-paths */'))).toEqual([]);
    const text = marked[0] ?? '';
    expect(text).not.toMatch(/amount|_cents|count\b|name/i);
    expect(text).not.toMatch(/money_receipts|money_comparisons|money_filers/);
    // Paths only: no label, quote, tally, option or claim is read.
    expect(text).not.toMatch(/\bquote\b|yes_means|yes_count|no_count|\boption\b|position_claims/);
    expect(result.join('\n')).not.toContain(String(MONEY_MARKER_CENTS));
  });
});
