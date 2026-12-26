import { randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { newId } from '@citizenrun/shared';
import { runMigrations } from './migrator.ts';
import { recordOverrides } from './schema/disputes.ts';
import {
  donorCategories,
  moneyCategoryBreakdowns,
  moneyScopes,
  moneySpendingLines,
  moneySpendingPayees,
} from './schema/money.ts';
import type { NewMoneySpendingLineRow, NewMoneySpendingPayeeRow } from './schema/money.ts';
import {
  connectHarnessClient,
  databaseUrlFor,
  dropDatabase,
  harnessSettings,
} from './testing/settings.ts';
import {
  getTestDb,
  insertDonorCategory,
  insertMoneyCategoryBreakdown,
  makeDonorCategory,
  makeMoneyCategoryBreakdown,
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

  it('the database accepts scope NY-NYC and refuses NY- and ny-nyc', async () => {
    const db = getTestDb();
    const person = await insertPerson(db);
    const donor = (scope: string, sourceKey = `state:${scope}:fixture-donor`) =>
      insertDonorEntity(db, {
        kind: 'organisation',
        entityType: 'state_donor',
        scope,
        sourceKey,
        nameAsFiled: 'FIXTURE DONOR ASSN',
      });
    const scopeRow = (scope: string) => insertMoneyScope(db, { ...STATE_SCOPE, scope });
    const link = (scope: string) =>
      insertFinanceFilerLink(db, {
        person,
        ...STATE_LINK,
        scope,
        cycle: 2025,
        sourceKey: `${person.sourceKey}|${scope}:FIXTURE-0001|2025`,
      });
    const receipt = (scope: string, entity: EntityRef) =>
      insertMoneyReceipt(db, {
        entity,
        scope,
        cycle: 2025,
        channel: 'state_direct',
        committeeId: null,
        recipientCommitteeId: null,
        stateFilerId: 'FIXTURE-0001',
        recipientKind: 'campaign',
        count: 2,
        countKind: 'contributions',
        builtFrom: 'state_file',
        sourceFiles: null,
        sourceUrl: 'https://fixture.example/report/1',
        sourceKey: `${scope}:2025:FIXTURE-0001:${entity.sourceKey}:state_direct`,
      });
    const personCycle = (scope: string) =>
      insertMoneyPersonCycle(db, {
        person,
        scope,
        cycle: 2025,
        windowFrom: '2024-01-01',
        windowTo: '2025-12-31',
      });

    // Each of the five tables takes the local scope, and its state donor's key names it whole.
    const local = await donor('NY-NYC');
    expect(local.sourceKey).toBe('state:NY-NYC:fixture-donor');
    const localRef: EntityRef = { id: local.id, sourceKey: local.sourceKey, fecCommitteeId: null };
    await scopeRow('NY-NYC');
    await link('NY-NYC');
    await receipt('NY-NYC', localRef);
    await personCycle('NY-NYC');

    for (const wrong of ['NY-', 'ny-nyc', 'NY-A', 'NY-ABCDEFGHI']) {
      await expectCheck(donor(wrong), 'donor_entities_scope_check');
      await expectCheck(scopeRow(wrong), 'money_scopes_scope_check');
      await expectCheck(link(wrong), 'finance_filer_links_scope_check');
      await expectCheck(receipt(wrong, localRef), 'money_receipts_scope_check');
      await expectCheck(personCycle(wrong), 'money_person_cycles_scope_check');
    }
    // The key form check reads the hyphen of a local scope literally.
    await expectCheck(
      donor('NY-NYC', 'state:NY-NYCX:fixture-donor-two'),
      'donor_entities_key_form_check',
    );
    await expectCheck(
      donor('NY-NYC', 'state:NY:fixture-donor-two'),
      'donor_entities_key_form_check',
    );
    // A local row is never matched by name: that mark stays Louisiana's alone.
    await expectCheck(
      insertMoneyReceipt(db, {
        entity: localRef,
        scope: 'NY-NYC',
        cycle: 2025,
        channel: 'state_direct',
        committeeId: null,
        recipientCommitteeId: null,
        stateFilerId: 'FIXTURE-0002',
        recipientKind: 'campaign',
        count: 2,
        countKind: 'contributions',
        builtFrom: 'state_file',
        sourceFiles: null,
        matchedByName: true,
        sourceUrl: 'https://fixture.example/report/2',
        sourceKey: `NY-NYC:2025:FIXTURE-0002:${local.sourceKey}:state_direct`,
      }),
      'money_receipts_matched_by_name_check',
    );

    // A state row and a federal row are unchanged.
    const state = await donor('ZZ');
    await scopeRow('ZZ');
    await insertMoneyScope(db);
    await link('ZZ');
    await receipt('ZZ', { id: state.id, sourceKey: state.sourceKey, fecCommitteeId: null });
    await personCycle('ZZ');
    await insertMoneyPersonCycle(db, { person });
    expect(
      await countOf(
        sql`select count(*)::int as n from money_scopes where scope in ('NY-NYC', 'ZZ', 'federal')`,
      ),
    ).toBe(3);
    expect(
      await countOf(
        sql`select count(*)::int as n from money_person_cycles where person_id = ${person.id}::uuid`,
      ),
    ).toBe(3);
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

  it('the totals check: a state figure needs its result, and a federal row has none', async () => {
    const db = getTestDb();
    const state = {
      scope: 'ZZ',
      cycle: 2025,
      windowFirstCycle: 2025,
      windowFrom: '2024-01-01',
      windowTo: '2025-12-31',
      totalReceiptsCents: 1_000_000,
    } as const;
    const summaryUrl = 'https://www.example.test/finance/report/1';
    // The database refuses no_second_source with a figure, and a federal row with agrees.
    await expectCheck(
      insertMoneyPersonCycle(db, {
        ...state,
        totalsAgreement: 'no_second_source',
        secondSourceCents: 1_000_000,
      }),
      'money_person_cycles_agreement_check',
    );
    await expectCheck(
      insertMoneyPersonCycle(db, {
        totalsAgreement: 'agrees',
        secondSourceCents: 1_000_000,
        secondSourceUrl: summaryUrl,
      }),
      'money_person_cycles_agreement_check',
    );
    await expectCheck(
      insertMoneyPersonCycle(db, { totalsAgreement: 'no_second_source' }),
      'money_person_cycles_agreement_check',
    );
    for (const refused of [
      { totalsAgreement: 'conflict', secondSourceCents: null, secondSourceUrl: summaryUrl },
      { totalsAgreement: 'conflict', secondSourceCents: 1_010_000, secondSourceUrl: null },
      {
        totalsAgreement: 'agrees',
        secondSourceCents: 1_000_000,
        secondSourceUrl: 'http://www.example.test/finance/report/1',
      },
      { totalsAgreement: 'adjusted', secondSourceCents: 1_000_000, secondSourceUrl: summaryUrl },
      { totalsAgreement: null, secondSourceCents: 1_000_000, secondSourceUrl: null },
    ]) {
      await expectCheck(
        insertMoneyPersonCycle(db, { ...state, ...refused }),
        'money_person_cycles_agreement_check',
      );
    }
    const conflict = await insertMoneyPersonCycle(db, {
      ...state,
      totalsAgreement: 'conflict',
      secondSourceCents: 1_010_000,
      secondSourceUrl: summaryUrl,
    });
    expect(conflict.totalsAgreement).toBe('conflict');
    expect(conflict.secondSourceCents).toBe(1_010_000);
    const none = await insertMoneyPersonCycle(db, {
      ...state,
      totalsAgreement: 'no_second_source',
    });
    expect(none.secondSourceCents).toBeNull();
    // Every row from before the totals check passes with all three null.
    const federal = await insertMoneyPersonCycle(db);
    expect([federal.totalsAgreement, federal.secondSourceCents, federal.secondSourceUrl]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('gift figures: five donors, all five figures or none', async () => {
    const db = getTestDb();
    const gifts = {
      giftDonorCount: 5,
      giftCount: 5,
      giftCents: 250_000,
      giftMedianCents: 25_000,
      giftThrough: '2026-06-30',
    } as const;
    for (const refused of [
      { giftDonorCount: 4 },
      { giftDonorCount: 1, giftCount: 500 },
      { giftDonorCount: 6 },
      { giftCents: 0 },
      { giftMedianCents: 0 },
      { giftDonorCount: null },
      { giftCount: null },
      { giftCents: null },
      { giftMedianCents: null },
      { giftThrough: null },
    ]) {
      await expectCheck(
        insertMoneyPersonCycle(db, { ...gifts, ...refused }),
        'money_person_cycles_gifts_check',
      );
    }
    expect(await insertMoneyPersonCycle(db, gifts)).toMatchObject(gifts);
    expect((await insertMoneyPersonCycle(db)).giftDonorCount).toBeNull();
  });

  it('small donor money, itemisation thresholds and the missing report', async () => {
    const db = getTestDb();
    const state = {
      scope: 'ZZ',
      cycle: 2025,
      windowFirstCycle: 2025,
      windowFrom: '2024-01-01',
      windowTo: '2025-12-31',
    } as const;
    await expectCheck(
      insertMoneyPersonCycle(db, { smallDonorCents: 1 }),
      'money_person_cycles_small_donor_check',
    );
    await expectCheck(
      insertMoneyPersonCycle(db, { ...state, smallDonorCents: -1 }),
      'money_person_cycles_small_donor_check',
    );
    await expectCheck(
      insertMoneyPersonCycle(db, { itemisationThresholdCents: -1 }),
      'money_person_cycles_itemisation_check',
    );
    await insertMoneyPersonCycle(db, {
      ...state,
      smallDonorCents: 0,
      itemisationThresholdCents: 0,
    });
    const url = 'https://www.example.test/law/1';
    const missing = { ...state, coverage: 'no_report', noReportUrl: url } as const;
    for (const refused of [
      { ...missing },
      { ...missing, noReportReason: 'unknown' },
      { ...missing, noReportReason: 'office_exempt', noReportUrl: null },
      { ...missing, noReportReason: 'office_exempt', noReportUrl: 'http://www.example.test/law/1' },
      { ...missing, noReportReason: 'office_exempt', noReportThresholdCents: 0 },
      { ...missing, noReportReason: 'declared_under' },
      { ...missing, noReportReason: 'none_on_file' },
      { ...missing, noReportReason: 'office_exempt', coverage: 'covered' },
      { ...state, coverage: 'covered', noReportUrl: url },
      { ...state, coverage: 'covered', noReportThresholdCents: 50_000 },
    ]) {
      await expectCheck(insertMoneyPersonCycle(db, refused), 'money_person_cycles_no_report_check');
    }
    for (const noReportReason of ['office_exempt', 'none_listed']) {
      await insertMoneyPersonCycle(db, { ...missing, noReportReason });
    }
    for (const noReportReason of ['declared_under', 'none_on_file']) {
      await insertMoneyPersonCycle(db, {
        ...missing,
        noReportReason,
        noReportThresholdCents: 50_000,
      });
    }
    await expectCheck(
      insertMoneyScope(db, { itemisationRuleUrl: 'http://www.example.test/law/2' }),
      'money_scopes_itemisation_rule_url_check',
    );
    expect(
      (await insertMoneyScope(db, { itemisationRuleUrl: 'https://www.example.test/law/2' }))
        .itemisationRuleUrl,
    ).toBe('https://www.example.test/law/2');
  });

  it('auto_link: a state or local filer with no review date, never a federal link', async () => {
    const db = getTestDb();
    const auto = { ...STATE_LINK, method: 'auto_link', reviewedOn: null } as const;
    await insertFinanceFilerLink(db, { ...auto, scope: 'ZZ' });
    await insertFinanceFilerLink(db, { ...auto, scope: 'ZZ-TOWN' });
    await expectCheck(
      insertFinanceFilerLink(db, { ...auto, scope: 'ZZ', reviewedOn: '2026-01-01' }),
      'finance_filer_links_auto_link_check',
    );
    await expectCheck(
      insertFinanceFilerLink(db, { ...CAMPAIGN_LINK, method: 'auto_link', reviewedOn: null }),
      'finance_filer_links_auto_link_check',
    );
  });

  it('own spending lines: the purpose, basis, filer and source checks hold', async () => {
    const db = getTestDb();
    const line = (overrides: Partial<NewMoneySpendingLineRow>): NewMoneySpendingLineRow => ({
      id: newId(),
      sourceKey: `fec:2026:${CAMPAIGN}:spend:advertising:${newId()}`,
      scope: 'federal',
      cycle: 2026,
      filerKind: 'fec_committee',
      fecCommitteeId: CAMPAIGN,
      stateFilerId: null,
      purpose: 'advertising',
      basis: 'filed_code',
      amountCents: 1_500_000,
      count: 2,
      filerItemisedCents: 1_500_000,
      secondSourceCents: 2_000_000,
      secondSourceUrl: `https://www.fec.gov/data/committee/${CAMPAIGN}/?cycle=2026`,
      totalsAgreement: 'agrees',
      builtFrom: 'bulk_oppexp',
      through: '2026-09-30',
      sourceUrl: `https://www.fec.gov/data/disbursements/?committee_id=${CAMPAIGN}&two_year_transaction_period=2026`,
      sourceFiles: [90000001],
      checkedAt: new Date('2026-11-16T12:00:00.000Z'),
      individualPayeesCents: null,
      individualPayeesFew: false,
      ...overrides,
    });
    const state: Partial<NewMoneySpendingLineRow> = {
      scope: 'ZZ',
      cycle: 2025,
      filerKind: 'state_filer',
      fecCommitteeId: null,
      stateFilerId: 'FIXTURE-0001',
      builtFrom: 'state_file',
      sourceFiles: null,
      sourceUrl: 'https://www.example.test/finance/report/1',
      secondSourceCents: null,
      secondSourceUrl: null,
      totalsAgreement: 'no_second_source',
    };
    const insertLine = (overrides: Partial<NewMoneySpendingLineRow>) =>
      db.insert(moneySpendingLines).values(line(overrides)).returning();

    // The database refuses a line with basis none and a purpose, and a state line with file numbers.
    await expectCheck(insertLine({ basis: 'none' }), 'money_spending_lines_basis_check');
    await expectCheck(
      insertLine({ ...state, sourceFiles: [90000001] }),
      'money_spending_lines_built_from_check',
    );
    for (const [refused, constraint] of [
      [{ purpose: 'not_categorised', basis: 'filed_code' }, 'money_spending_lines_basis_check'],
      [{ purpose: 'staff' }, 'money_spending_lines_purpose_check'],
      [{ stateFilerId: 'FIXTURE-0001' }, 'money_spending_lines_filer_check'],
      [{ fecCommitteeId: 'C1234' }, 'money_spending_lines_filer_check'],
      [{ cycle: 2025 }, 'money_spending_lines_cycle_check'],
      [{ count: -1 }, 'money_spending_lines_count_check'],
      [{ totalsAgreement: 'no_second_source' }, 'money_spending_lines_agreement_check'],
      [{ secondSourceUrl: 'http://www.fec.gov/x' }, 'money_spending_lines_agreement_check'],
      [{ builtFrom: 'state_file' }, 'money_spending_lines_built_from_check'],
      [{ sourceFiles: null }, 'money_spending_lines_built_from_check'],
      [{ sourceUrl: 'http://www.fec.gov/x' }, 'money_spending_lines_source_url_check'],
      [
        { individualPayeesCents: 40_000, individualPayeesFew: true },
        'money_spending_lines_individuals_check',
      ],
      [{ individualPayeesCents: -1 }, 'money_spending_lines_individuals_check'],
    ] as const) {
      await expectCheck(insertLine(refused), constraint);
    }
    // A state-shaped row, so the scope check is the only one it fails.
    await expectCheck(insertLine({ ...state, scope: 'zz' }), 'money_spending_lines_scope_check');
    const [federal] = await insertLine({ individualPayeesCents: 40_000 });
    expect(federal?.individualPayeesFew).toBe(false);
    const [local] = await insertLine({
      ...state,
      scope: 'ZZ-KING',
      purpose: 'not_categorised',
      basis: 'none',
      individualPayeesFew: true,
    });
    expect(local?.scope).toBe('ZZ-KING');
    const key = federal?.sourceKey ?? '';
    expect(await refusal(insertLine({ sourceKey: key }))).toMatchObject({
      code: UNIQUE_VIOLATION,
    });

    const payee = (overrides: Partial<NewMoneySpendingPayeeRow>): NewMoneySpendingPayeeRow => ({
      id: newId(),
      sourceKey: `${key}:payee:${newId().replaceAll('-', '').slice(0, 16)}`,
      lineSourceKey: key,
      scope: 'federal',
      cycle: 2026,
      purpose: 'advertising',
      payeeName: 'FIXTURE MEDIA LLC',
      payeeEntity: 'ORG',
      amountCents: 1_000_000,
      count: 1,
      latestDate: '2026-09-15',
      sourceUrl: `https://docquery.fec.gov/cgi-bin/forms/${CAMPAIGN}/90000001/`,
      checkedAt: new Date('2026-11-16T12:00:00.000Z'),
      ...overrides,
    });
    const insertPayee = (overrides: Partial<NewMoneySpendingPayeeRow>) =>
      db.insert(moneySpendingPayees).values(payee(overrides)).returning();
    for (const [refused, constraint] of [
      [{ count: 0 }, 'money_spending_payees_count_check'],
      [{ amountCents: -1 }, 'money_spending_payees_count_check'],
      [{ payeeName: '' }, 'money_spending_payees_name_check'],
      [{ payeeName: 'F'.repeat(201) }, 'money_spending_payees_name_check'],
      [{ sourceUrl: 'http://docquery.fec.gov/x' }, 'money_spending_payees_source_url_check'],
    ] as const) {
      await expectCheck(insertPayee(refused), constraint);
    }
    const [stored] = await insertPayee({});
    expect(stored?.payeeName).toBe('FIXTURE MEDIA LLC');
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

/** The folder suffix of the migration that adds the two category tables. */
const CATEGORY_MIGRATION = '_add_money_category_breakdowns';
const categoryScratchDatabases: string[] = [];
const categoryScratchFolders: string[] = [];

afterAll(async () => {
  const { databaseUrl } = harnessSettings();
  const admin = await connectHarnessClient(databaseUrl, 'os-test-money-checks');
  try {
    for (const name of categoryScratchDatabases) {
      await dropDatabase(admin, name);
    }
  } finally {
    await admin.end();
  }
  for (const folder of categoryScratchFolders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

/** A federal money scope as the code before the migration writes it: no category_split. */
const PREVIOUS_CODE_SCOPE = `insert into money_scopes
  (id, source_key, scope, topic_lines_live, cycles, current_cycle, periods, window_rule, rule_m, checked_at)
  values ($1, 'federal', 'federal', false, '{2026}', 2026, '[]'::jsonb, 'fec_period', '{}'::jsonb, now())`;

describe('the donor category tables', () => {
  async function person(): Promise<{ id: string; sourceKey: string }> {
    const row = await insertPerson(getTestDb());
    return { id: row.id, sourceKey: row.sourceKey };
  }

  it('a category, a person breakdown, a committee breakdown and a withheld one insert', async () => {
    const db = getTestDb();
    await insertDonorCategory(db, { code: 'naics-11', sort: 10 });
    await insertDonorCategory(db, { code: 'ig-labor', kind: 'interest_group', sort: 20 });
    await insertDonorCategory(db, { code: 'st-retired', kind: 'status', sort: 30 });
    const p = await person();
    await insertMoneyCategoryBreakdown(db, { person: p });
    await insertMoneyCategoryBreakdown(db, { person: p, givers: 'committees' });
    await insertMoneyCategoryBreakdown(db, { entity: await committee(), givers: 'committees' });
    await insertMoneyCategoryBreakdown(db, {
      person: p,
      cycle: 2024,
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    });
    await insertMoneyCategoryBreakdown(db, {
      person: p,
      scope: 'ZZ',
      cycle: 2025,
      smallerIncludesNotClassified: true,
      notClassifiedCents: null,
      agreement: 'conflict',
      secondSourceCents: 2_000,
    });
    expect(await countOf(sql`select count(*)::int as n from money_category_breakdowns`)).toBe(5);
    expect(await countOf(sql`select count(*)::int as n from donor_categories`)).toBe(3);
  });

  it('a scope stores its category split, and a scope without one reads null', async () => {
    const db = getTestDb();
    const split = [
      {
        cycle: 2026,
        givers: 'individuals',
        rule_bp: 6_000,
        model_bp: 0,
        review_bp: 0,
        filed_code_bp: 0,
        not_classified_bp: 4_000,
      },
    ];
    await insertMoneyScope(db);
    await insertMoneyScope(db, {
      ...STATE_SCOPE,
      scope: 'ZZ',
      sourceKey: 'ZZ',
      categorySplit: split,
    });
    const rows = await db.execute<{ scope: string; category_split: unknown }>(
      sql`select scope, category_split from money_scopes order by scope collate "C"`,
      'objects',
    );
    expect(rows).toEqual([
      { scope: 'ZZ', category_split: split },
      { scope: 'federal', category_split: null },
    ]);
  });

  it('category checks', async () => {
    const db = getTestDb();
    for (const code of ['naics-1', 'NAICS-11', 'naics-11-333', 'ig-', 'other']) {
      await expectCheck(
        db.insert(donorCategories).values(makeDonorCategory({ code })),
        'donor_categories_code_check',
      );
    }
    await expectCheck(
      db.insert(donorCategories).values(makeDonorCategory({ kind: 'sector' })),
      'donor_categories_kind_check',
    );
    await expectCheck(
      db.insert(donorCategories).values(makeDonorCategory({ basisUrl: 'http://www.census.gov/' })),
      'donor_categories_basis_url_check',
    );
    await insertDonorCategory(db, { code: 'naics-21', sort: 500 });
    expect(
      await refusal(
        db.insert(donorCategories).values(makeDonorCategory({ code: 'naics-22', sort: 500 })),
      ),
    ).toMatchObject({ code: UNIQUE_VIOLATION, constraint: 'donor_categories_sort_key' });
  });

  it('each breakdown check rejects its violating row', async () => {
    const db = getTestDb();
    const p = await person();
    const entity = await committee();
    const insert = (overrides: Parameters<typeof makeMoneyCategoryBreakdown>[0]) =>
      db.insert(moneyCategoryBreakdowns).values(makeMoneyCategoryBreakdown(overrides));
    // subject
    await expectCheck(
      insert({ person: p, entityId: entity.id }),
      'money_category_breakdowns_subject_check',
    );
    await expectCheck(
      insert({ entity, personId: p.id, subjectKind: 'committee' }),
      'money_category_breakdowns_subject_check',
    );
    await expectCheck(
      insert({ person: p, subjectKind: 'office' }),
      'money_category_breakdowns_subject_check',
    );
    // withheld
    const withheld = {
      person: p,
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    } as const;
    await expectCheck(
      insert({ ...withheld, givers: 'committees' }),
      'money_category_breakdowns_withheld_check',
    );
    await expectCheck(
      insert({ ...withheld, lines: [{ code: 'naics-11', cents: 1 }] }),
      'money_category_breakdowns_withheld_check',
    );
    await expectCheck(
      insert({ ...withheld, baseCents: 10 }),
      'money_category_breakdowns_withheld_check',
    );
    await expectCheck(
      insert({ ...withheld, withheld: 'hidden' }),
      'money_category_breakdowns_withheld_check',
    );
    await expectCheck(
      insert({ person: p, baseCents: null }),
      'money_category_breakdowns_withheld_check',
    );
    await expectCheck(
      insert({ person: p, baseCents: -1 }),
      'money_category_breakdowns_withheld_check',
    );
    // amounts
    await expectCheck(
      insert({ person: p, smallerCents: -1 }),
      'money_category_breakdowns_amounts_check',
    );
    await expectCheck(
      insert({ person: p, notClassifiedCents: -1 }),
      'money_category_breakdowns_amounts_check',
    );
    // smaller
    await expectCheck(
      insert({ person: p, smallerIncludesNotClassified: true }),
      'money_category_breakdowns_smaller_check',
    );
    await expectCheck(
      insert({
        person: p,
        smallerIncludesNotClassified: true,
        smallerCents: null,
        notClassifiedCents: null,
      }),
      'money_category_breakdowns_smaller_check',
    );
    // agreement
    await expectCheck(
      insert({ person: p, agreement: 'agrees' }),
      'money_category_breakdowns_agreement_check',
    );
    await expectCheck(
      insert({ person: p, secondSourceCents: 1_250 }),
      'money_category_breakdowns_agreement_check',
    );
    await expectCheck(
      insert({ person: p, agreement: 'unknown', secondSourceCents: 1 }),
      'money_category_breakdowns_agreement_check',
    );
    // lines length and shape
    await expectCheck(
      insert({
        person: p,
        lines: Array.from({ length: 65 }, () => ({ code: 'naics-11', cents: 0 })),
      }),
      'money_category_breakdowns_lines_check',
    );
    await expectCheck(
      insert({ person: p, lines: { code: 'naics-11' } }),
      'money_category_breakdowns_lines_check',
    );
    // URL, scope, givers, cycle
    await expectCheck(
      insert({ person: p, sourceUrl: 'http://www.fec.gov/' }),
      'money_category_breakdowns_source_url_check',
    );
    await expectCheck(
      insert({ person: p, scope: 'zz', sourceKey: 'cat|fixture|scope' }),
      'money_category_breakdowns_scope_check',
    );
    await expectCheck(
      insert({ person: p, givers: 'parties', sourceKey: 'cat|fixture|givers' }),
      'money_category_breakdowns_givers_check',
    );
    await expectCheck(
      insert({ person: p, cycle: 2102, sourceKey: 'cat|fixture|cycle' }),
      'money_category_breakdowns_cycle_check',
    );
    // A fact column has no default (12a 1.1).
    expect(
      await refusal(
        db.execute(
          sql`insert into money_category_breakdowns
                (id, source_key, scope, cycle, subject_kind, person_id, givers, base_cents, lines,
                 agreement, scheme_version, source_url, checked_at)
              values (${newId()}::uuid, 'cat|fixture|default', 'federal', 2026, 'person',
                      ${p.id}::uuid, 'individuals', 0, '[]'::jsonb, 'no_second_source', 'fixture-1',
                      'https://www.fec.gov/', now())`,
        ),
      ),
    ).toMatchObject({ code: NOT_NULL_VIOLATION, column: 'smaller_includes_not_classified' });
    // One row per source_key.
    await insertMoneyCategoryBreakdown(db, { person: p });
    expect(await refusal(insert({ person: p, id: newId() }))).toMatchObject({
      code: UNIQUE_VIOLATION,
      constraint: 'money_category_breakdowns_source_key_key',
    });
  });

  it(
    'applies on a database at the previous head while the previous code still writes',
    { timeout: 60_000 },
    async () => {
      const source = harnessSettings().migrationsDir;
      const names = readdirSync(source).filter((name) => /^[0-9]{14}_/.test(name));
      const ours = names.filter((name) => name.endsWith(CATEGORY_MIGRATION));
      expect(ours).toHaveLength(1);
      const folder = mkdtempSync(join(tmpdir(), 'os-mcat-'));
      categoryScratchFolders.push(folder);
      cpSync(source, folder, { recursive: true });
      const own = join(folder, ours[0] ?? '');
      const held = mkdtempSync(join(tmpdir(), 'os-mcat-held-'));
      categoryScratchFolders.push(held);
      cpSync(own, held, { recursive: true });
      rmSync(own, { recursive: true, force: true });
      // The previous head: every migration that sorts before this one.
      for (const name of names.filter((other) => other > (ours[0] ?? ''))) {
        rmSync(join(folder, name), { recursive: true, force: true });
      }

      const name = `os_t_mcat_${randomBytes(3).toString('hex')}`;
      const { databaseUrl } = harnessSettings();
      const admin = await connectHarnessClient(databaseUrl, 'os-test-money-checks');
      try {
        await admin.query(`create database ${admin.escapeIdentifier(name)} template template0`);
      } finally {
        await admin.end();
      }
      categoryScratchDatabases.push(name);
      const url = databaseUrlFor(databaseUrl, name);
      await runMigrations(url, { migrationsFolder: folder });
      const client = await connectHarnessClient(url, 'os-test-money-checks');
      try {
        const tables = `select table_name from information_schema.tables
                        where table_name in ('donor_categories', 'money_category_breakdowns')
                        order by 1`;
        expect((await client.query(tables)).rowCount).toBe(0);
        await client.query(PREVIOUS_CODE_SCOPE, [newId()]);

        cpSync(held, own, { recursive: true });
        await expect(runMigrations(url, { migrationsFolder: folder })).resolves.toMatchObject({
          applied: 1,
        });
        const created = await client.query<{ table_name: string }>(tables);
        expect(created.rows.map((row) => row.table_name)).toEqual([
          'donor_categories',
          'money_category_breakdowns',
        ]);
        // The previous code's row reads null, and its insert, naming no category_split, still succeeds.
        const before = await client.query<{ category_split: unknown }>(
          `select category_split from money_scopes`,
        );
        expect(before.rows).toEqual([{ category_split: null }]);
        await client.query(`delete from money_scopes`);
        await client.query(PREVIOUS_CODE_SCOPE, [newId()]);
        const constraints = await client.query<{ name: string }>(
          `select conname as name from pg_constraint
           where conrelid in ('donor_categories'::regclass, 'money_category_breakdowns'::regclass)
           order by conname`,
        );
        expect(constraints.rows.map((row) => row.name)).toEqual(
          [
            'donor_categories_pkey',
            'donor_categories_code_check',
            'donor_categories_kind_check',
            'donor_categories_basis_url_check',
            'donor_categories_sort_key',
            'money_category_breakdowns_pkey',
            'money_category_breakdowns_source_key_key',
            'money_category_breakdowns_person_id_fkey',
            'money_category_breakdowns_entity_id_fkey',
            'money_category_breakdowns_scope_check',
            'money_category_breakdowns_subject_check',
            'money_category_breakdowns_givers_check',
            'money_category_breakdowns_withheld_check',
            'money_category_breakdowns_amounts_check',
            'money_category_breakdowns_smaller_check',
            'money_category_breakdowns_agreement_check',
            'money_category_breakdowns_lines_check',
            'money_category_breakdowns_source_url_check',
            'money_category_breakdowns_cycle_check',
          ].sort(),
        );
        const indexes = await client.query<{ indexname: string; indexdef: string }>(
          `select indexname, indexdef from pg_indexes
           where indexname in ('money_category_breakdowns_person', 'money_category_breakdowns_entity')
           order by indexname`,
        );
        expect(indexes.rows.map((row) => row.indexname)).toEqual([
          'money_category_breakdowns_entity',
          'money_category_breakdowns_person',
        ]);
        expect(indexes.rows[0]?.indexdef).toContain('WHERE (entity_id IS NOT NULL)');
        expect(indexes.rows[1]?.indexdef).toContain('WHERE (person_id IS NOT NULL)');
      } finally {
        await client.end();
      }
    },
  );
});
