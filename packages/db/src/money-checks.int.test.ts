import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { newId } from '@citizenrun/shared';
import { recordOverrides } from './schema/disputes.ts';
import { moneyScopes } from './schema/money.ts';
import {
  getTestDb,
  insertDonorEntity,
  insertDonorEntityName,
  insertEntityGroup,
  insertEntityLink,
  insertFinanceFilerLink,
  insertMoneyComparison,
  insertMoneyFiler,
  insertMoneyFiling,
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertMoneyScope,
  insertPerson,
  insertRecordHold,
  insertRecordNotice,
  insertRecordOverride,
  insertRecordReport,
  makeMoneyScope,
  makeRecordOverride,
} from './testing/index.ts';
import type { EntityRef } from './testing/index.ts';

// The behaviour the funding tables' constraints promise, row by row, with fixture committees
// `C999999nn`, fixture candidates `H9ZZnnnnn` and the fixture state `ZZ` (a real state code only
// where a check names one).

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const NOT_NULL_VIOLATION = '23502';

/** A fixture recipient campaign committee, apart from the givers' `C999999nn`. */
const CAMPAIGN = 'C99999801';
/** A federal committee link of a campaign to its candidate, designation `P`. */
const CAMPAIGN_LINK = {
  filerKind: 'fec_committee',
  fecCommitteeId: CAMPAIGN,
  committeeName: 'FIXTURE CAMPAIGN COMMITTEE',
  fecCommitteeType: 'H',
  fecDesignation: 'P',
  linkKind: 'campaign',
} as const;
/** An earmarked row the conduit's own raw filings carry. */
const EARMARKED = {
  channel: 'earmarked_through',
  builtFrom: 'raw_filing',
  earmarkText: true,
  count: 602,
} as const;
/** A state finance link, every federal column empty. */
const STATE_LINK = {
  filerKind: 'state_filer',
  fecCandidateId: null,
  stateFilerId: 'FIXTURE-0001',
  committeeName: 'FIXTURE STATE CAMPAIGN',
  linkKind: 'campaign',
} as const;
/** A state money scope's required fields. */
const STATE_SCOPE = {
  windowRule: 'latest_campaign',
  ruleM: null,
  cycles: [2026],
  officialHosts: ['www.example.test'],
  stateSiteUrl: 'https://www.example.test/finance',
};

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

async function committee(): Promise<EntityRef> {
  const row = await insertDonorEntity(getTestDb());
  return { id: row.id, sourceKey: row.sourceKey, fecCommitteeId: row.fecCommitteeId };
}

describe('the funding tables', () => {
  it('a valid row of every money table inserts', async () => {
    const db = getTestDb();
    const group = await insertEntityGroup(db);
    const giver = await insertDonorEntity(db, { groupId: group.id });
    const entity = {
      id: giver.id,
      sourceKey: giver.sourceKey,
      fecCommitteeId: giver.fecCommitteeId,
    };
    await insertDonorEntityName(db, { entityId: giver.id, spelling: giver.nameAsFiled });
    const organisation = await insertDonorEntity(db, { kind: 'organisation' });
    await insertEntityLink(db, {
      from: entity,
      to: { id: organisation.id, sourceKey: organisation.sourceKey, fecCommitteeId: null },
    });
    await insertMoneyScope(db);
    const filing = await insertMoneyFiling(db, {
      filerCommitteeId: giver.fecCommitteeId ?? '',
      form: 'F3X',
      reportCode: 'Q3',
      reportName: 'OCTOBER QUARTERLY',
      coverageFrom: '2026-07-01',
      coverageThrough: '2026-09-30',
    });
    await insertMoneyFiler(db, {
      entity,
      line23Status: 'complete',
      itemisedFrom: 'bulk',
      fileNumbers: [filing.fileNumber],
    });
    const person = await insertPerson(db);
    await insertFinanceFilerLink(db, { person, ...CAMPAIGN_LINK, campaignGroup: 'house' });
    await insertMoneyReceipt(db, {
      entity,
      recipientCommitteeId: CAMPAIGN,
      sourceFiles: [filing.fileNumber],
    });
    await insertMoneyReceipt(db, {
      entity,
      ...EARMARKED,
      recipientCommitteeId: CAMPAIGN,
      amountNetCents: 4_500_000,
      grossCents: 4_600_000,
      voidsCents: 100_000,
      sourceFiles: [filing.fileNumber],
    });
    await insertMoneyPersonCycle(db, {
      person,
      coverage: 'covered',
      linkedCommittees: [{ committee_id: CAMPAIGN, designation: 'P', link_kind: 'campaign' }],
      campaignReportFiled: true,
    });
    await insertMoneyComparison(db, { entity, campaignsCount: 12, medianCents: 2_500_000 });

    const counts = await getTestDb().execute<Record<string, number>>(
      sql`select
      (select count(*)::int from entity_groups) as entity_groups,
      (select count(*)::int from donor_entities) as donor_entities,
      (select count(*)::int from donor_entity_names) as donor_entity_names,
      (select count(*)::int from entity_links) as entity_links,
      (select count(*)::int from money_scopes) as money_scopes,
      (select count(*)::int from money_filers) as money_filers,
      (select count(*)::int from money_filings) as money_filings,
      (select count(*)::int from finance_filer_links) as finance_filer_links,
      (select count(*)::int from money_receipts) as money_receipts,
      (select count(*)::int from money_person_cycles) as money_person_cycles,
      (select count(*)::int from money_comparisons) as money_comparisons`,
      'objects',
    );
    expect(counts[0]).toEqual({
      entity_groups: 1,
      donor_entities: 2,
      donor_entity_names: 1,
      entity_links: 1,
      money_scopes: 1,
      money_filers: 1,
      money_filings: 1,
      finance_filer_links: 1,
      money_receipts: 2,
      money_person_cycles: 1,
      money_comparisons: 1,
    });
  });

  it('an earmarked row with four contributions is refused', async () => {
    const entity = await committee();
    await expectCheck(
      insertMoneyReceipt(getTestDb(), { entity, ...EARMARKED, count: 4 }),
      'money_receipts_individuals_count_check',
    );
    await insertMoneyReceipt(getTestDb(), { entity, ...EARMARKED, count: 5 });
  });

  it('a small group carries no amount', async () => {
    const entity = await committee();
    const smallGroup = {
      entity,
      ...EARMARKED,
      smallGroup: true,
      count: null,
      countKind: 'none',
      sourceFiles: null,
    } as const;
    await expectCheck(
      insertMoneyReceipt(getTestDb(), {
        ...smallGroup,
        amountNetCents: 100_000,
        grossCents: 100_000,
        voidsCents: 0,
        refundsCents: 0,
      }),
      'money_receipts_small_group_check',
    );
    await expectCheck(
      insertMoneyReceipt(getTestDb(), {
        ...smallGroup,
        amountNetCents: null,
        grossCents: null,
        voidsCents: null,
        refundsCents: null,
        sourceFiles: [90000001],
      }),
      'money_receipts_small_group_check',
    );
    await insertMoneyReceipt(getTestDb(), {
      ...smallGroup,
      amountNetCents: null,
      grossCents: null,
      voidsCents: null,
      refundsCents: null,
    });
  });

  it('net equals gross minus voids minus refunds', async () => {
    const entity = await committee();
    await expectCheck(
      insertMoneyReceipt(getTestDb(), {
        entity,
        amountNetCents: 99_000,
        grossCents: 100_000,
        voidsCents: 0,
      }),
      'money_receipts_net_check',
    );
    await insertMoneyReceipt(getTestDb(), {
      entity,
      amountNetCents: 99_000,
      grossCents: 100_000,
      voidsCents: 1_000,
    });
  });

  it('a refund needs its source', async () => {
    const entity = await committee();
    const refunded = { entity, amountNetCents: 90_000, grossCents: 100_000, refundsCents: 10_000 };
    await expectCheck(
      insertMoneyReceipt(getTestDb(), { ...refunded, refundSource: null }),
      'money_receipts_refund_source_check',
    );
    await expectCheck(
      insertMoneyReceipt(getTestDb(), {
        entity,
        amountNetCents: 100_000,
        grossCents: 100_000,
        refundsCents: 0,
        refundSource: 'recipient_22z',
      }),
      'money_receipts_refund_source_check',
    );
    await insertMoneyReceipt(getTestDb(), { ...refunded, refundSource: 'recipient_22z' });
  });

  it('earmarked rows come only from raw filings', async () => {
    const entity = await committee();
    await expectCheck(
      insertMoneyReceipt(getTestDb(), { entity, ...EARMARKED, builtFrom: 'bulk_pas2' }),
      'money_receipts_source_rules_check',
    );
    await expectCheck(
      insertMoneyReceipt(getTestDb(), { entity, ...EARMARKED, earmarkText: false }),
      'money_receipts_source_rules_check',
    );
  });

  it('a direct row never matched the earmark test', async () => {
    const entity = await committee();
    await expectCheck(
      insertMoneyReceipt(getTestDb(), { entity, earmarkText: true }),
      'money_receipts_source_rules_check',
    );
  });

  it('one row per recipient, committee, cycle and channel', async () => {
    const entity = await committee();
    const first = await insertMoneyReceipt(getTestDb(), { entity, recipientCommitteeId: CAMPAIGN });
    expect(
      await refusal(
        insertMoneyReceipt(getTestDb(), {
          entity,
          recipientCommitteeId: CAMPAIGN,
          sourceKey: `${first.sourceKey}:again`,
        }),
      ),
    ).toMatchObject({ code: UNIQUE_VIOLATION, constraint: 'money_receipts_row_key' });
  });

  it('no U designation and no party committee link', async () => {
    const person = await insertPerson(getTestDb());
    await expectCheck(
      insertFinanceFilerLink(getTestDb(), { person, ...CAMPAIGN_LINK, fecDesignation: 'U' }),
      'finance_filer_links_designation_check',
    );
    await expectCheck(
      insertFinanceFilerLink(getTestDb(), { person, ...CAMPAIGN_LINK, fecCommitteeType: 'Y' }),
      'finance_filer_links_no_party_check',
    );
    await insertFinanceFilerLink(getTestDb(), { person, ...CAMPAIGN_LINK });
  });

  it('a reviewed method needs reviewed_on', async () => {
    const person = await insertPerson(getTestDb());
    await expectCheck(
      insertFinanceFilerLink(getTestDb(), { person, method: 'candidate_master_match' }),
      'finance_filer_links_reviewed_check',
    );
    await insertFinanceFilerLink(getTestDb(), {
      person,
      method: 'candidate_master_match',
      reviewedOn: '2026-11-16',
    });
  });

  it('no median under ten campaigns', async () => {
    const entity = await committee();
    await expectCheck(
      insertMoneyComparison(getTestDb(), { entity, campaignsCount: 9, medianCents: 2_500_000 }),
      'money_comparisons_median_check',
    );
    await insertMoneyComparison(getTestDb(), {
      entity,
      campaignsCount: 10,
      medianCents: 2_500_000,
    });
  });

  it('checks that a null could pass', async () => {
    const entity = await committee();
    await expectCheck(
      insertMoneyFiler(getTestDb(), {
        entity,
        line23Status: 'reconciled',
        itemisedFrom: null,
        rawFilings: [],
      }),
      'money_filers_status_source_check',
    );
    await expectCheck(
      insertDonorEntity(getTestDb(), {
        isMajor: true,
        majorChannel: null,
        majorCycle: 2026,
        majorAmountCents: 50_000_000,
      }),
      'donor_entities_major_check',
    );
  });

  it('scope host rules', async () => {
    const db = getTestDb();
    for (const wrong of [
      { officialHosts: ['www.fec.gov'] },
      { totalsAsFiled: true },
      { stateSiteUrl: 'https://www.example.test/finance' },
    ]) {
      await expectCheck(insertMoneyScope(db, wrong), 'money_scopes_state_fields_check');
    }
    await expectCheck(
      insertMoneyScope(db, { ...STATE_SCOPE, scope: 'ZZ', officialHosts: null }),
      'money_scopes_state_fields_check',
    );
    await expectCheck(
      insertMoneyScope(db, { ...STATE_SCOPE, scope: 'ZZ', stateSiteUrl: null }),
      'money_scopes_state_fields_check',
    );
    await insertMoneyScope(db, { ...STATE_SCOPE, scope: 'ZZ' });
    await insertMoneyScope(db, { ...STATE_SCOPE, scope: 'LA', totalsAsFiled: true });
    expect(await countOf(sql`select count(*)::int as n from money_scopes`)).toBe(2);
  });

  it('name_match and matched_by_name', async () => {
    const person = await insertPerson(getTestDb());
    await expectCheck(
      insertFinanceFilerLink(getTestDb(), {
        person,
        ...STATE_LINK,
        scope: 'ZZ',
        method: 'name_match',
      }),
      'finance_filer_links_name_match_check',
    );
    await insertFinanceFilerLink(getTestDb(), {
      person,
      ...STATE_LINK,
      scope: 'LA',
      method: 'name_match',
    });
    const entity = await committee();
    await expectCheck(
      insertMoneyReceipt(getTestDb(), { entity, matchedByName: true }),
      'money_receipts_matched_by_name_check',
    );
    await expectCheck(
      insertMoneyReceipt(getTestDb(), { entity, electionYear: 2026 }),
      'money_receipts_election_year_check',
    );
  });

  it('filing amendments and coverage', async () => {
    const db = getTestDb();
    await expectCheck(
      insertMoneyFiling(db, { fileNumber: 91000001, amends: 91000001 }),
      'money_filings_amends_check',
    );
    await expectCheck(
      insertMoneyFiling(db, { coverageFrom: '2026-06-30', coverageThrough: '2026-01-01' }),
      'money_filings_coverage_check',
    );
    await expectCheck(
      insertMoneyFiling(db, { reportCode: 'Q2', reportName: null }),
      'money_filings_report_name_check',
    );
    const first = await insertMoneyFiling(db, {
      coverageFrom: '2026-01-01',
      coverageThrough: '2026-06-30',
    });
    await insertMoneyFiling(db, {
      amends: first.fileNumber,
      reportCode: 'Q2',
      reportName: 'JULY QUARTERLY',
    });
  });

  it('registrant columns go together', async () => {
    const db = getTestDb();
    for (const wrong of [
      { ldaRegistrantName: 'FIXTURE REGISTRANT' },
      { ldaIssueCodes: ['TAX'] },
      { ldaRegistrantIds: ['400000001'] },
    ]) {
      await expectCheck(insertDonorEntity(db, wrong), 'donor_entities_lda_check');
    }
    await insertDonorEntity(db, {
      ldaRegistrantIds: ['400000001'],
      ldaRegistrantName: 'FIXTURE REGISTRANT',
    });
    await insertDonorEntity(db, {
      ldaRegistrantIds: ['400000002'],
      ldaRegistrantName: 'FIXTURE REGISTRANT TWO',
      ldaIssueCodes: ['TAX', 'BUD'],
    });
  });

  it('a campaign faces one to four elections in a period', async () => {
    const db = getTestDb();
    for (const electionsInCycle of [0, 5]) {
      await expectCheck(
        insertMoneyPersonCycle(db, { electionsInCycle }),
        'money_person_cycles_elections_check',
      );
    }
    const row = await insertMoneyPersonCycle(db, { electionsInCycle: null });
    expect(row.electionsInCycle).toBeNull();
  });

  it('independent spending comes from the spending files', async () => {
    const entity = await committee();
    const spending = {
      entity,
      channel: 'ie_support',
      recipientCommitteeId: null,
      recipientKind: null,
      candidateId: 'H9ZZ00001',
      electionYear: 2026,
    } as const;
    await insertMoneyReceipt(getTestDb(), {
      ...spending,
      election: 'general',
      builtFrom: 'bulk_pas2',
      sourceKey: `fec:2026:H9ZZ00001:${entity.fecCommitteeId ?? ''}:ie_support:general`,
    });
    await expectCheck(
      insertMoneyReceipt(getTestDb(), {
        ...spending,
        election: 'primary',
        builtFrom: 'bulk_oth',
        sourceKey: `fec:2026:H9ZZ00001:${entity.fecCommitteeId ?? ''}:ie_support:primary`,
      }),
      'money_receipts_source_rules_check',
    );
  });

  it('the database accepts a state_direct row with source_files null and refuses one with an empty array', async () => {
    const db = getTestDb();
    const donor = await insertDonorEntity(db, {
      kind: 'organisation',
      entityType: 'state_donor',
      scope: 'ZZ',
      sourceKey: 'state:ZZ:fixture-donor-association',
      nameAsFiled: 'FIXTURE DONOR ASSN',
    });
    const entity: EntityRef = { id: donor.id, sourceKey: donor.sourceKey, fecCommitteeId: null };
    const stateRow = (channel: 'state_direct' | 'state_ie', sourceFiles: number[] | null) =>
      insertMoneyReceipt(db, {
        entity,
        scope: 'ZZ',
        cycle: 2025,
        channel,
        committeeId: null,
        recipientCommitteeId: null,
        stateFilerId: 'FIXTURE-0001',
        recipientKind: channel === 'state_direct' ? 'campaign' : null,
        electionYear: channel === 'state_ie' ? 2025 : null,
        position: channel === 'state_ie' ? 'support' : null,
        count: channel === 'state_direct' ? 2 : null,
        countKind: channel === 'state_direct' ? 'contributions' : 'none',
        builtFrom: 'state_file',
        sourceFiles,
        sourceUrl: 'https://fixture.example/report/1',
        sourceKey: `ZZ:2025:FIXTURE-0001:${donor.sourceKey}:${channel}${channel === 'state_ie' ? ':support' : ''}`,
      });
    await expectCheck(stateRow('state_direct', []), 'money_receipts_small_group_check');
    await expectCheck(stateRow('state_direct', [90000001]), 'money_receipts_small_group_check');
    await expectCheck(stateRow('state_ie', [90000001]), 'money_receipts_small_group_check');
    const direct = await stateRow('state_direct', null);
    expect(direct.sourceFiles).toBeNull();
    const ie = await stateRow('state_ie', null);
    expect(ie.sourceFiles).toBeNull();
    expect(
      await countOf(sql`select count(*)::int as n from money_receipts where source_files is null`),
    ).toBe(2);
  });

  it('the database refuses a direct row with source_files null', async () => {
    const entity = await committee();
    await expectCheck(
      insertMoneyReceipt(getTestDb(), { entity, sourceFiles: null }),
      'money_receipts_small_group_check',
    );
    await expectCheck(
      insertMoneyReceipt(getTestDb(), { entity, sourceFiles: [] }),
      'money_receipts_small_group_check',
    );
    await insertMoneyReceipt(getTestDb(), { entity, sourceFiles: [90000001] });
  });

  it('a small-group earmarked row with an amount is still refused', async () => {
    const entity = await committee();
    await expectCheck(
      insertMoneyReceipt(getTestDb(), {
        entity,
        ...EARMARKED,
        smallGroup: true,
        count: null,
        countKind: 'none',
        sourceFiles: null,
        amountNetCents: 100_000,
        grossCents: 100_000,
        voidsCents: 0,
        refundsCents: 0,
      }),
      'money_receipts_small_group_check',
    );
  });

  it('a money scope needs its periods', async () => {
    expect(
      await refusal(
        getTestDb()
          .insert(moneyScopes)
          .values({ ...makeMoneyScope(), periods: sql`null` }),
      ),
    ).toMatchObject({ code: NOT_NULL_VIOLATION, column: 'periods' });
  });
});

/** A fixture person key with the split-hold suffix, and a Funding "none" key of the same person. */
const SPLIT_KEY = 'fixture:zz-person-1|*';
const FUNDING_NONE_KEY = 'fixture:zz-person-1|federal|2026|direct';
/** A contact pointer into a private run file, as the notice log stores it. */
const CONTACT_REF = '20261116T120000Z/1';

describe('the dispute tables', () => {
  it('one active hold per measure', async () => {
    const db = getTestDb();
    const measureId = newId();
    await insertRecordHold(db, {
      targetType: 'measure_label',
      targetId: measureId,
      measureId,
      targetKey: 'fixture:measure-1',
    });
    expect(
      await refusal(
        insertRecordHold(db, {
          targetType: 'measure_label',
          targetId: measureId,
          measureId,
          targetKey: 'fixture:measure-1-again',
        }),
      ),
    ).toMatchObject({ code: UNIQUE_VIOLATION, constraint: 'record_holds_one_measure' });
    // A released hold no longer counts.
    await db.execute(
      sql`update record_holds set status = 'released', released_at = now(), release_reason = 'admin'
          where measure_id = ${measureId}`,
    );
    await insertRecordHold(db, {
      targetType: 'measure_label',
      targetId: measureId,
      measureId,
      targetKey: 'fixture:measure-1-again',
    });
    expect(
      await countOf(
        sql`select count(*)::int as n from record_holds
            where measure_id = ${measureId} and status = 'active'`,
      ),
    ).toBe(1);
  });

  it('checks that a null could pass', async () => {
    const db = getTestDb();
    await expectCheck(
      insertRecordReport(db, { resolution: 'not_supported' }),
      'record_reports_check_shape_check',
    );
    await expectCheck(
      insertRecordOverride(db, {
        status: 'retired',
        retiredAt: new Date(),
        retireReason: 'carried_by_bundle',
        retiredByBundleId: null,
      }),
      'record_overrides_bundle_check',
    );
  });

  it('fixed only on a money row or a vote whose source differs', async () => {
    const db = getTestDb();
    const checkedAt = new Date();
    const measureId = newId();
    await expectCheck(
      insertRecordReport(db, {
        targetType: 'measure_label',
        targetId: measureId,
        measureId,
        targetKey: 'fixture:measure-2',
        sourceCheck: 'source_differs',
        sourceCheckedAt: checkedAt,
        resolution: 'fixed',
      }),
      'record_reports_check_shape_check',
    );
    await expectCheck(
      insertRecordReport(db, { sourceCheck: 'supported', sourceCheckedAt: checkedAt }),
      'record_reports_check_shape_check',
    );
    const upheld = await insertRecordReport(db, {
      sourceCheck: 'source_differs',
      sourceOfficialValue: { amount_net_cents: 250000 },
      sourceCheckedAt: checkedAt,
      resolution: 'fixed',
      status: 'upheld',
      decidedAt: checkedAt,
      decidedBy: null,
    });
    expect(upheld).toMatchObject({ status: 'upheld', resolution: 'fixed', decidedBy: null });
  });

  it('reasons and funding none targets', async () => {
    const db = getTestDb();
    await expectCheck(insertRecordReport(db, { reason: 'motive' }), 'record_reports_reason_check');
    await expectCheck(
      insertRecordReport(db, {
        targetType: 'funding_none',
        targetId: null,
        personId: null,
        targetKey: FUNDING_NONE_KEY,
      }),
      'record_reports_target_check',
    );
    await expectCheck(
      insertRecordReport(db, {
        targetType: 'funding_none',
        targetId: newId(),
        personId: newId(),
        targetKey: FUNDING_NONE_KEY,
      }),
      'record_reports_target_check',
    );
    await insertRecordReport(db, {
      targetType: 'funding_none',
      targetId: null,
      personId: newId(),
      targetKey: FUNDING_NONE_KEY,
    });
  });

  it('split and funding none holds', async () => {
    const db = getTestDb();
    const personId = newId();
    await insertRecordHold(db, {
      targetType: 'claim',
      targetId: null,
      personId,
      targetKey: SPLIT_KEY,
      placedBy: 'split',
    });
    await insertRecordHold(db, {
      targetType: 'funding_none',
      targetId: null,
      personId,
      targetKey: FUNDING_NONE_KEY,
    });
    await expectCheck(
      insertRecordHold(db, {
        targetType: 'claim',
        targetId: null,
        personId,
        targetKey: 'fixture:zz-person-1|fixture-claim-1',
      }),
      'record_holds_target_check',
    );
    await expectCheck(
      insertRecordHold(db, { placedBy: 'pipeline', targetKey: 'fixture:row-placed' }),
      'record_holds_placed_by_check',
    );
    await expectCheck(
      insertRecordHold(db, {
        status: 'released',
        releasedAt: new Date(),
        releaseReason: 'report_rejected',
        targetKey: 'fixture:row-released',
      }),
      'record_holds_release_reason_check',
    );
    expect(await countOf(sql`select count(*)::int as n from record_holds`)).toBe(2);
  });

  it('override actions and retire reasons', async () => {
    const db = getTestDb();
    await expectCheck(
      insertRecordOverride(db, { action: 'hide' }),
      'record_overrides_action_check',
    );
    expect(
      await refusal(
        db.insert(recordOverrides).values({ ...makeRecordOverride(), value: sql`null` }),
      ),
    ).toMatchObject({ code: NOT_NULL_VIOLATION, column: 'value' });
    await expectCheck(
      insertRecordOverride(db, {
        status: 'retired',
        retiredAt: new Date(),
        retireReason: 'bundle_carried',
      }),
      'record_overrides_retired_check',
    );
    const withdrawn = await insertRecordOverride(db, {
      status: 'retired',
      retiredAt: new Date(),
      retireReason: 'withdrawn',
    });
    expect(withdrawn.status).toBe('retired');
  });

  it('notice shapes', async () => {
    const db = getTestDb();
    await insertRecordNotice(db, { delivery: 'email', contactRef: CONTACT_REF });
    await insertRecordNotice(db, { delivery: 'web_form', contactRef: CONTACT_REF });
    await expectCheck(
      insertRecordNotice(db, {
        delivery: 'email',
        contactRef: CONTACT_REF,
        sentAt: new Date(),
        failure: 'bounced',
      }),
      'record_notices_sent_check',
    );
    await expectCheck(
      insertRecordNotice(db, {
        delivery: 'web_form',
        contactRef: CONTACT_REF,
        failure: 'send_failed',
      }),
      'record_notices_sent_check',
    );
    await expectCheck(
      insertRecordNotice(db, { delivery: 'email', contactRef: `${newId()}/1` }),
      'record_notices_contact_ref_check',
    );
    expect(await countOf(sql`select count(*)::int as n from record_notices`)).toBe(2);
  });
});
