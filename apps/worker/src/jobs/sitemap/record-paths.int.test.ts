import type { Db } from '@citizenrun/db';
import { bodyOfficesSql } from '@citizenrun/db/records';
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
  insertJurisdiction,
  insertMoneySurfaceFixture,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRecordBody,
  insertRecordBodyMember,
  insertRollCall,
  setRecordScopeRule,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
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

type Placed = { id: string; state: string };

const TYPES = ['city-council', 'county-commission', 'mayor', 'state-house', 'us-house'] as const;

/**
 * Three towns of two states, each with a holder and a candidate for every type, and bodies of every
 * tier over them: some of two office types, one retired, one whose state is not its town's.
 */
async function insertSeatWorld(db: Db): Promise<void> {
  const towns: Placed[] = [];
  for (const state of ['CO', 'CO', 'VT']) {
    towns.push({ id: (await insertJurisdiction(db, { state })).id, state });
  }
  for (const [index, town] of towns.entries()) {
    const people = [];
    for (const officeTypeId of TYPES) {
      const office = await insertOffice(db, {
        officeTypeId,
        jurisdictionId: town.id,
        state: town.state,
        // The last town's mayor sits in an office no longer kept.
        retiredAt: index === 2 && officeTypeId === 'mayor' ? new Date() : null,
      });
      const holder = await insertPerson(db);
      await insertOfficeholder(db, { officeId: office.id, personId: holder.id });
      const past = await insertPerson(db);
      await insertOfficeholder(db, {
        officeId: office.id,
        personId: past.id,
        until: '2026-01-01',
      });
      const candidate = await insertPerson(db);
      const election = await insertElection(db, { officeId: office.id });
      await insertCandidacy(db, { personId: candidate.id, electionId: election.id });
      people.push({ office, holder });
    }
    // The council member of each town holds its state house seat as well.
    const council = people[0]?.holder.id ?? '';
    const chamber = people[3]?.office.id ?? '';
    await insertOfficeholder(db, { officeId: chamber, personId: council });
  }
  const listed = { stage: 'listed', listedOn: '2026-06-01' };
  const local = (town: Placed | undefined, client: string, state = town?.state ?? '') => ({
    ...listed,
    tier: 'local',
    scope: state,
    state,
    jurisdictionId: town?.id ?? '',
    legistarClient: client,
    sourceKey: `legistar:${client}`,
  });
  await insertRecordBody(db, { ...listed, congress: 'us-house', sort: 900 });
  await insertRecordBody(db, {
    ...listed,
    scope: 'CO',
    state: 'CO',
    sourceKey: 'co-house',
    officeTypeIds: ['state-house', 'mayor'],
    sort: 500,
  });
  await insertRecordBody(db, {
    ...listed,
    scope: 'VT',
    state: 'VT',
    sourceKey: 'vt-house',
    sort: 510,
  });
  await insertRecordBody(db, {
    ...local(towns[0], 'first'),
    officeTypeIds: ['city-council', 'county-commission'],
    sort: 10,
  });
  await insertRecordBody(db, {
    ...local(towns[0], 'first-again'),
    officeTypeIds: ['mayor', 'mayor', 'city-council'],
    sort: 20,
  });
  await insertRecordBody(db, {
    ...local(towns[1], 'retired'),
    officeTypeIds: ['city-council'],
    retiredAt: new Date(),
  });
  await insertRecordBody(db, {
    ...local(towns[1], 'other-state', 'VT'),
    officeTypeIds: ['county-commission'],
  });
  await insertRecordBody(db, {
    ...local(towns[2], 'third'),
    officeTypeIds: ['city-council', 'mayor'],
    sort: 600,
  });
}

describe('the bodies of every officeholder and candidate', () => {
  it('are those the shared office rule gives, compared office by office', async () => {
    const db = getTestDb();
    await insertSeatWorld(db);
    await turnRecordsOn(db);
    const byRule = async (): Promise<string[]> => {
      const rows = await db.execute<{ slug: string }>(
        sql`with held as (
              select oh.person_id, oh.office_id, true as seated
              from officeholders oh join offices o on o.id = oh.office_id and o.retired_at is null
              where oh.until is null
              union all
              select c.person_id, e.office_id, false
              from candidacies c join elections e on e.id = c.election_id
            ),
            first_body as (
              select distinct on (h.person_id) h.person_id, b.scope
              from held h
              join offices o on o.id = h.office_id
              join record_bodies b on ${bodyOfficesSql('o', 'b')}
              order by h.person_id, h.seated desc, b.sort, b.source_key
            )
            select p.slug
            from first_body f
            join people p on p.id = f.person_id
            join record_scope_rules r on r.scope = f.scope and r.lists = 'on'`,
        'objects',
      );
      return rows.map((row) => `/c/${row.slug}/record`).sort();
    };
    const pages = async () => (await listed()).filter((path) => path.endsWith('/record')).sort();
    const all = await byRule();
    // Of the fixture: its holder and its candidate. Of the first town: all five types, twice. Of the
    // second: mayor, state and federal seat, and the council member by the state seat. Of the third:
    // council, state and federal seat, and its candidate for mayor.
    expect(all).toHaveLength(2 + 10 + 7 + 7);
    expect(await pages()).toEqual(all);
    // A person of two bodies goes by the first of them, so a state switched off takes those alone.
    for (const scope of ['CO', 'VT']) {
      await setRecordScopeRule(db, scope, { lists: 'off' });
      const some = await byRule();
      expect(some.length).toBeLessThan(all.length);
      expect(await pages()).toEqual(some);
      await setRecordScopeRule(db, scope, { lists: 'on' });
    }
  });

  it('are found by equal columns, never by comparing each person with each body', async () => {
    const db = getTestDb();
    await insertSeatWorld(db);
    await turnRecordsOn(db);
    // A nested loop left in the plan with nested loops made dear is a join the server has no other
    // way to run. The bodies are few here; in use they are thousands, and the officeholders more.
    const plan = await planOfPaths(db, sql`set local enable_nestloop = off`);
    const loops = nodesOf(plan).filter((node) => node['Node Type'] === 'Nested Loop');
    const has = (names: string[], any: string[]) => names.some((name) => any.includes(name));
    expect(
      loops
        .map(reads)
        .filter((names) => has(names, ['offices', 'seated', 'standing']))
        .filter((names) => has(names, ['record_bodies', 'body_offices'])),
    ).toEqual([]);
  });

  it('meet the votes on a topic, never each roll call of their body', async () => {
    const db = getTestDb();
    await insertRecordRows(db);
    await turnRecordsOn(db);
    // A seat and a roll call are joined where a vote joins them. By the body alone each person of a
    // body would be paired with every roll call it ever held. Hash joins off and on, because the
    // order of the joins is the server's to choose.
    for (const setting of [sql`select 1`, sql`set local enable_hashjoin = off`]) {
      const joined = nodesOf(await planOfPaths(db, setting))
        .map(reads)
        .filter((names) => names.includes('topic_roll_calls') || names.includes('roll_calls'))
        .filter((names) => names.includes('seats') && !names.includes('measures'));
      expect(joined.length).toBeGreaterThan(0);
      for (const names of joined) {
        expect(names).toContain('member_votes');
      }
    }
  });
});

/** The plan of the one statement, made after `setting` in the same transaction. */
async function planOfPaths(db: Db, setting: SQL): Promise<PlanNode> {
  const plans: { Plan: PlanNode }[] = [];
  await db.transaction(async (tx) => {
    await tx.execute(setting);
    const explaining = {
      execute: async (query: SQL): Promise<never[]> => {
        const rows = await tx.execute<{ 'QUERY PLAN': { Plan: PlanNode }[] }>(
          sql`explain (format json) ${query}`,
          'objects',
        );
        plans.push(...rows.flatMap((row) => row['QUERY PLAN']));
        return [];
      },
    } as unknown as Db;
    for await (const path of recordSitemapPaths(explaining, new Date())) {
      expect(path).toBeUndefined();
    }
  });
  const [plan] = plans;
  if (plan === undefined || plans.length !== 1) {
    throw new Error('the paths are not one statement');
  }
  return plan.Plan;
}

type PlanNode = {
  'Node Type': string;
  'Relation Name'?: string;
  'CTE Name'?: string;
  'Subplan Name'?: string;
  Plans?: PlanNode[];
};

// What a plan node reads by itself, without the CTEs and subplans written under it.
function reads(node: PlanNode): string[] {
  const own = [node['Relation Name'], node['CTE Name']].filter((name) => name !== undefined);
  const below = (node.Plans ?? []).filter((child) => child['Subplan Name'] === undefined);
  return [...own, ...below.flatMap(reads)];
}

/** The node and every node under it. */
function nodesOf(node: PlanNode): PlanNode[] {
  return [node, ...(node.Plans ?? []).flatMap(nodesOf)];
}
