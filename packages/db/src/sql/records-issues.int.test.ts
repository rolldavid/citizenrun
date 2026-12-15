import { ISSUE_IDS, newId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  getTestDb,
  insertIssueFamily,
  insertJurisdiction,
  insertMeasure,
  insertMeasureLabel,
  insertMeasureSponsor,
  insertMeasureVersion,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRecordBody,
  insertRecordHold,
  insertRecordOverride,
  insertUser,
  setUserIssues,
} from '../testing/index.ts';
import type { FamilyRef, RecordRef } from '../testing/index.ts';
import {
  executiveByIssue,
  lensIssues,
  officeRelevance,
  sponsoredByIssue,
  viewerIssuePicks,
} from './records-issues.ts';

// The issue lens reads on made-up rows named "Fixture": sponsored measures by issue (labels
// filtered, holds and withdrawals applied by measure key), executive actions by issue through
// their measure's labels, their own labels and rule labels, the office relevance of current seats,
// the issue names and the viewer's picks.

const HOUSING = ISSUE_IDS[0];
const POLICING = 'policing-justice';
const CHECKED_AT = '2026-12-01T12:00:00.000Z';
const SOURCE = 'https://fixture.example.gov/actions/';
const LISTED_ON = '2026-06-01';

type Method = 'two_pass' | 'tag_only' | 'title_only';
type Status = 'tagged' | 'audited' | 'withdrawn';
type Measure = RecordRef & { slug: string };

async function family(db: Db, issueId: string): Promise<FamilyRef> {
  const row = await insertIssueFamily(db, { issueId, issueTopicName: `Fixture topic ${issueId}` });
  return { id: row.id, sourceKey: row.sourceKey, issueId: row.issueId };
}

/** One label of `method` and `status` on a new version of the measure, on the family's issue. */
async function label(
  db: Db,
  measure: Measure,
  fam: FamilyRef,
  o: { method?: Method; status?: Status; versionCode?: string; versionDate?: string | null } = {},
): Promise<void> {
  const version = await insertMeasureVersion(db, {
    measure,
    versionCode: o.versionCode ?? 'ih',
    versionDate: o.versionDate ?? null,
    ...(o.method === 'title_only' ? { textBasis: 'title', textSha256: null, textChars: null } : {}),
  });
  const versionRef = { id: version.id, sourceKey: version.sourceKey, measureId: measure.id };
  const method = o.method ?? 'two_pass';
  const status = o.status ?? 'tagged';
  const audited = status === 'audited' ? { auditedOn: '2026-06-01' } : {};
  if (method === 'two_pass') {
    await insertMeasureLabel(db, { version: versionRef, family: fam, status, ...audited });
    return;
  }
  await insertMeasureLabel(db, {
    version: versionRef,
    family: fam,
    sourceKey: `${version.sourceKey}|${fam.issueId}|`,
    familyId: null,
    yesMeans: null,
    clean: null,
    binding: null,
    method,
    status,
    ...(method === 'title_only' ? { quoteSource: 'title', model: null, rubricVersion: null } : {}),
  });
}

async function measureOf(db: Db, bodyId: string): Promise<Measure> {
  const row = await insertMeasure(db, { bodyId });
  return { id: row.id, sourceKey: row.sourceKey, slug: row.slug };
}

async function sponsor(
  db: Db,
  measure: Measure,
  person: RecordRef,
  role: 'primary' | 'co' = 'primary',
): Promise<void> {
  await insertMeasureSponsor(db, { measure, person, role });
}

type ActionInput = {
  key: string;
  kind: string;
  scope: string;
  officeId: string;
  personId: string | null;
  date: string;
  measure?: Measure | null;
};

async function insertAction(db: Db, a: ActionInput): Promise<string> {
  const id = newId();
  await db.execute(
    sql`insert into executive_actions (
          id, source_key, kind, scope, office_id, person_id, holder_basis, holder_conflict,
          measure_key, measure_id, identifier, title, action_date, action_text, number,
          agreement_model, source_url, document_url, checked_at)
        values (
          ${id}::uuid, ${a.key}, ${a.kind}, ${a.scope}, ${a.officeId}::uuid,
          ${a.personId}::uuid, ${a.personId === null ? null : 'term_dates'}, false,
          ${a.measure?.sourceKey ?? null}, ${a.measure?.id ?? null}::uuid, null,
          ${`Fixture act ${a.key}`}, ${a.date}::date, 'Fixture words', null,
          ${a.kind === 'agreement_287g' ? 'task_force' : null}, ${SOURCE}, null,
          ${CHECKED_AT}::timestamptz)`,
  );
  return id;
}

/** An executive action label: two passes (with the family), one pass, or a rule. */
async function insertActionLabel(
  db: Db,
  a: {
    actionId: string;
    actionKey: string;
    issueId: string;
    method: 'two_pass' | 'tag_only' | 'rule';
    familyId?: string;
  },
): Promise<void> {
  const familyId = a.method === 'two_pass' ? (a.familyId ?? null) : null;
  const quote = a.method === 'rule' ? null : `Fixture order quote ${a.actionKey}`;
  await db.execute(
    sql`insert into executive_action_labels (
          id, source_key, executive_action_id, issue_id, family_id, quote, quote_source, method,
          rule_basis, rubric_version, model, checked_at)
        values (
          ${newId()}::uuid, ${`${a.actionKey}|${a.issueId}|${familyId ?? ''}`},
          ${a.actionId}::uuid, ${a.issueId}, ${familyId}::uuid, ${quote},
          ${a.method === 'rule' ? null : 'text'}, ${a.method},
          ${a.method === 'rule' ? 'fixture-rule-1' : null},
          ${a.method === 'two_pass' ? '2026.1' : null},
          ${a.method === 'rule' ? null : 'fixture-model'}, ${CHECKED_AT}::timestamptz)`,
  );
}

async function holdMeasure(db: Db, measure: Measure): Promise<void> {
  await insertRecordHold(db, {
    targetType: 'measure_label',
    targetKey: measure.sourceKey,
    targetId: measure.id,
    measureId: measure.id,
  });
}

async function withdrawMeasure(db: Db, measure: Measure): Promise<void> {
  await insertRecordOverride(db, {
    targetType: 'measure_label',
    targetKey: measure.sourceKey,
    targetId: measure.id,
    measureId: measure.id,
    value: { target_type: 'measure_label', action: 'withdraw' },
  });
}

describe('sponsoredByIssue', () => {
  it('counts and lists the primary sponsor’s shown labels, newest three by introduction', async () => {
    const db = getTestDb();
    const body = await insertRecordBody(db, { stage: 'listed', listedOn: LISTED_ON });
    const other = await insertRecordBody(db, { stage: 'listed', listedOn: LISTED_ON });
    const personRow = await insertPerson(db, { name: 'Fixture Sponsor' });
    const person = { id: personRow.id, sourceKey: personRow.sourceKey };
    const housing = await family(db, HOUSING);
    const policing = await family(db, POLICING);

    // Four housing measures, introduced on four dates, the newest three listed.
    const dated: Measure[] = [];
    for (const [index, date] of [
      '2025-01-10',
      '2025-03-10',
      '2025-02-10',
      '2025-04-10',
    ].entries()) {
      const m = await measureOf(db, body.id);
      await label(db, m, housing, {
        method: index === 0 ? 'tag_only' : 'two_pass',
        versionDate: date,
      });
      await sponsor(db, m, person);
      dated.push(m);
    }
    // Left out: a co-sponsorship, a title-only label, a withdrawn label, a held measure, a
    // withdrawn measure, a measure of another body.
    const co = await measureOf(db, body.id);
    await label(db, co, housing);
    await sponsor(db, co, person, 'co');
    const titleOnly = await measureOf(db, body.id);
    await label(db, titleOnly, housing, { method: 'title_only' });
    await sponsor(db, titleOnly, person);
    const withdrawnLabel = await measureOf(db, body.id);
    await label(db, withdrawnLabel, housing, { status: 'withdrawn' });
    await sponsor(db, withdrawnLabel, person);
    const held = await measureOf(db, body.id);
    await label(db, held, housing);
    await sponsor(db, held, person);
    await holdMeasure(db, held);
    const overridden = await measureOf(db, body.id);
    await label(db, overridden, housing);
    await sponsor(db, overridden, person);
    await withdrawMeasure(db, overridden);
    const elsewhere = await measureOf(db, other.id);
    await label(db, elsewhere, housing);
    await sponsor(db, elsewhere, person);
    // A measure on two issues counts once on each, its audited label shown.
    const both = await measureOf(db, body.id);
    await label(db, both, policing, { versionCode: 'ih', versionDate: '2024-05-01' });
    await label(db, both, policing, {
      versionCode: 'eh',
      versionDate: '2024-06-01',
      status: 'audited',
    });
    const bothHousing = await family(db, HOUSING);
    await label(db, both, bothHousing, { versionCode: 'rh', versionDate: '2024-07-01' });
    await sponsor(db, both, person);

    const result = await sponsoredByIssue(db, person.id, [HOUSING, POLICING], [body.sourceKey]);
    const housingLine = result.get(HOUSING);
    expect(housingLine?.count).toBe(5);
    expect(housingLine?.latest.map((row) => [row.measureKey, row.introducedOn])).toEqual([
      [dated[3]?.sourceKey, '2025-04-10'],
      [dated[1]?.sourceKey, '2025-03-10'],
      [dated[2]?.sourceKey, '2025-02-10'],
    ]);
    expect(housingLine?.latest[0]).toMatchObject({
      slug: dated[3]?.slug,
      method: 'two_pass',
      status: 'tagged',
    });
    const policingLine = result.get(POLICING);
    expect(policingLine?.count).toBe(1);
    expect(policingLine?.latest).toEqual([
      expect.objectContaining({
        measureKey: both.sourceKey,
        status: 'audited',
        introducedOn: '2024-05-01',
      }),
    ]);
  });

  it('a tag-only label is listed with its method; no body or no issue reads nothing', async () => {
    const db = getTestDb();
    const body = await insertRecordBody(db, { stage: 'listed', listedOn: LISTED_ON });
    const personRow = await insertPerson(db, { name: 'Fixture Sponsor' });
    const person = { id: personRow.id, sourceKey: personRow.sourceKey };
    const housing = await family(db, HOUSING);
    const m = await measureOf(db, body.id);
    await label(db, m, housing, { method: 'tag_only' });
    await sponsor(db, m, person);
    const result = await sponsoredByIssue(db, person.id, [HOUSING], [body.sourceKey]);
    expect(result.get(HOUSING)).toEqual({
      count: 1,
      latest: [expect.objectContaining({ method: 'tag_only', introducedOn: null })],
    });
    expect((await sponsoredByIssue(db, person.id, [], [body.sourceKey])).size).toBe(0);
    expect((await sponsoredByIssue(db, person.id, [HOUSING], [])).size).toBe(0);
  });
});

describe('executiveByIssue', () => {
  async function executive(db: Db) {
    const nation = await insertJurisdiction(db, { state: 'US' });
    const nc = await insertJurisdiction(db, { state: 'NC' });
    const chief = await insertOffice(db, {
      jurisdictionId: nation.id,
      officeTypeId: 'us-president',
      title: 'Fixture Chief Executive',
    });
    const governor = await insertOffice(db, {
      jurisdictionId: nc.id,
      officeTypeId: 'governor',
      title: 'Fixture Governor',
    });
    const person = await insertPerson(db, { name: 'Fixture Executive' });
    const body = await insertRecordBody(db, {
      congress: 'us-house',
      stage: 'listed',
      listedOn: LISTED_ON,
    });
    return { chief, governor, person, body };
  }

  it('ties actions through measure labels, document labels and rule labels', async () => {
    const db = getTestDb();
    const { chief, governor, person, body } = await executive(db);
    const housing = await family(db, HOUSING);

    const signed = await measureOf(db, body.id);
    await label(db, signed, housing, { status: 'audited' });
    await insertAction(db, {
      key: 'exec:US:bill_signed:fixture-1',
      kind: 'bill_signed',
      scope: 'US',
      officeId: chief.id,
      personId: person.id,
      date: '2025-03-01',
      measure: signed,
    });
    const orderId = await insertAction(db, {
      key: 'exec:US:executive_order:91001',
      kind: 'executive_order',
      scope: 'US',
      officeId: chief.id,
      personId: person.id,
      date: '2025-02-01',
    });
    await insertActionLabel(db, {
      actionId: orderId,
      actionKey: 'exec:US:executive_order:91001',
      issueId: HOUSING,
      method: 'two_pass',
      familyId: housing.id,
    });
    const agreementId = await insertAction(db, {
      key: 'exec:US:agreement_287g:fixture-1',
      kind: 'agreement_287g',
      scope: 'US',
      officeId: chief.id,
      personId: person.id,
      date: '2025-01-01',
    });
    await insertActionLabel(db, {
      actionId: agreementId,
      actionKey: 'exec:US:agreement_287g:fixture-1',
      issueId: POLICING,
      method: 'rule',
    });
    // Out: an act of a scope not shown, a held measure's act, another holder's act.
    const ncId = await insertAction(db, {
      key: 'exec:NC:executive_order:fixture-1',
      kind: 'executive_order',
      scope: 'NC',
      officeId: governor.id,
      personId: person.id,
      date: '2025-04-01',
    });
    await insertActionLabel(db, {
      actionId: ncId,
      actionKey: 'exec:NC:executive_order:fixture-1',
      issueId: HOUSING,
      method: 'tag_only',
    });
    const held = await measureOf(db, body.id);
    await label(db, held, housing);
    await holdMeasure(db, held);
    await insertAction(db, {
      key: 'exec:US:bill_vetoed:fixture-2',
      kind: 'bill_vetoed',
      scope: 'US',
      officeId: chief.id,
      personId: person.id,
      date: '2025-05-01',
      measure: held,
    });
    const someone = await insertPerson(db, { name: 'Fixture Other' });
    const othersId = await insertAction(db, {
      key: 'exec:US:executive_order:91009',
      kind: 'executive_order',
      scope: 'US',
      officeId: chief.id,
      personId: someone.id,
      date: '2025-06-01',
    });
    await insertActionLabel(db, {
      actionId: othersId,
      actionKey: 'exec:US:executive_order:91009',
      issueId: HOUSING,
      method: 'tag_only',
    });

    const result = await executiveByIssue(db, person.id, [HOUSING, POLICING], ['US']);
    const housingLine = result.get(HOUSING);
    expect(housingLine?.count).toBe(2);
    expect(
      housingLine?.latest.map((row) => [row.action.sourceKey, row.via, row.quote !== null]),
    ).toEqual([
      ['exec:US:bill_signed:fixture-1', 'measure_label', true],
      ['exec:US:executive_order:91001', 'document_label', true],
    ]);
    expect(housingLine?.latest[0]?.action).toMatchObject({
      officeTitle: 'Fixture Chief Executive',
      personName: 'Fixture Executive',
      measure: { key: signed.sourceKey, slug: signed.slug },
      actionDate: '2025-03-01',
    });
    expect(housingLine?.latest[1]?.quote).toBe('Fixture order quote exec:US:executive_order:91001');
    expect(result.get(POLICING)).toEqual({
      count: 1,
      latest: [
        expect.objectContaining({
          via: 'rule',
          quote: null,
          action: expect.objectContaining({ kind: 'agreement_287g' }),
        }),
      ],
    });
    // With NC shown, its order joins the housing line, newest first.
    const withNc = await executiveByIssue(db, person.id, [HOUSING], ['US', 'NC']);
    expect(withNc.get(HOUSING)?.latest.map((row) => row.action.sourceKey)).toEqual([
      'exec:NC:executive_order:fixture-1',
      'exec:US:bill_signed:fixture-1',
      'exec:US:executive_order:91001',
    ]);
    expect((await executiveByIssue(db, person.id, [HOUSING], [])).size).toBe(0);
  });

  it('an act tied two ways counts once, by its own label; the newest three are listed', async () => {
    const db = getTestDb();
    const { chief, person, body } = await executive(db);
    const housing = await family(db, HOUSING);
    const signed = await measureOf(db, body.id);
    await label(db, signed, housing);
    const signedId = await insertAction(db, {
      key: 'exec:US:bill_signed:fixture-9',
      kind: 'bill_signed',
      scope: 'US',
      officeId: chief.id,
      personId: person.id,
      date: '2025-01-09',
      measure: signed,
    });
    await insertActionLabel(db, {
      actionId: signedId,
      actionKey: 'exec:US:bill_signed:fixture-9',
      issueId: HOUSING,
      method: 'tag_only',
    });
    for (const n of [1, 2, 3, 4]) {
      const key = `exec:US:executive_order:9200${String(n)}`;
      const id = await insertAction(db, {
        key,
        kind: 'executive_order',
        scope: 'US',
        officeId: chief.id,
        personId: person.id,
        date: `2025-02-0${String(n)}`,
      });
      await insertActionLabel(db, {
        actionId: id,
        actionKey: key,
        issueId: HOUSING,
        method: 'tag_only',
      });
    }
    const line = (await executiveByIssue(db, person.id, [HOUSING], ['US'])).get(HOUSING);
    expect(line?.count).toBe(5);
    expect(line?.latest.map((row) => row.action.sourceKey)).toEqual([
      'exec:US:executive_order:92004',
      'exec:US:executive_order:92003',
      'exec:US:executive_order:92002',
    ]);
    const all = await executiveByIssue(db, person.id, [HOUSING], ['US']);
    expect(all.get(HOUSING)?.latest.some((row) => row.via === 'measure_label')).toBe(false);
  });
});

describe('officeRelevance, lensIssues and viewerIssuePicks', () => {
  it('reads the relevance of current seats only', async () => {
    const db = getTestDb();
    const zz = await insertJurisdiction(db, { state: 'ZZ' });
    const current = await insertOffice(db, { jurisdictionId: zz.id, officeTypeId: 'us-house' });
    const ended = await insertOffice(db, { jurisdictionId: zz.id, officeTypeId: 'us-house' });
    const person = await insertPerson(db, { name: 'Fixture Holder' });
    await insertOfficeholder(db, { personId: person.id, officeId: current.id });
    await insertOfficeholder(db, {
      personId: person.id,
      officeId: ended.id,
      since: '2019-01-03',
      until: '2021-01-03',
    });
    for (const [officeId, issueId, relevance] of [
      [current.id, HOUSING, 2],
      [current.id, POLICING, 3],
      [ended.id, HOUSING, 1],
    ] as const) {
      await db.execute(
        sql`insert into office_issues (office_id, issue_id, relevance)
            values (${officeId}::uuid, ${issueId}, ${relevance})
            on conflict (office_id, issue_id) do update set relevance = excluded.relevance`,
      );
    }
    expect(await officeRelevance(db, person.id, [HOUSING, POLICING])).toEqual(
      [
        { officeId: current.id, issueId: HOUSING, relevance: 2 },
        { officeId: current.id, issueId: POLICING, relevance: 3 },
      ].sort((a, b) => a.issueId.localeCompare(b.issueId)),
    );
    expect(await officeRelevance(db, person.id, [])).toEqual([]);
  });

  it('names each issue by its first family, else by the list, in sort order', async () => {
    const db = getTestDb();
    await insertIssueFamily(db, { issueId: POLICING, issueTopicName: 'Fixture policing topic' });
    const issues = await lensIssues(db);
    expect(issues.map((issue) => issue.id).sort()).toEqual([...ISSUE_IDS].sort());
    const sorts = issues.map((issue) => issue.sort);
    expect(sorts).toEqual([...sorts].sort((a, b) => a - b));
    expect(issues.find((issue) => issue.id === POLICING)?.topicName).toBe('Fixture policing topic');
    const [named] = await db.execute<{ name: string }>(
      sql`select name from issues where id = ${HOUSING}`,
      'objects',
    );
    expect(issues.find((issue) => issue.id === HOUSING)?.topicName).toBe(named?.name);
  });

  it("reads the viewer's picks; none logged out", async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    await setUserIssues(db, user.id, [{ issueId: POLICING, starred: true }, { issueId: HOUSING }]);
    expect(
      (await viewerIssuePicks(db, user.id)).sort((a, b) => a.issueId.localeCompare(b.issueId)),
    ).toEqual(
      [
        { issueId: POLICING, starred: true },
        { issueId: HOUSING, starred: false },
      ].sort((a, b) => a.issueId.localeCompare(b.issueId)),
    );
    expect(await viewerIssuePicks(db, null)).toEqual([]);
  });
});
