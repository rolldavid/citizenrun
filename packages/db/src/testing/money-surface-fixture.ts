import { entityLinkKey, financeLinkKey, moneyRowKey } from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { insertElection, insertOffice } from './factories/civic.ts';
import { insertCandidacy, insertOfficeholder, insertPerson } from './factories/people.ts';
import {
  FIXTURE_MONEY_CYCLE,
  insertDonorEntity,
  insertEntityLink,
  insertFinanceFilerLink,
  insertLabelChange,
  insertMoneyComparison,
  insertMoneyFiler,
  insertMoneyFiling,
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertMoneyScope,
  insertRecordHold,
  insertRecordOverride,
  insertRecordReport,
} from './factories-money.ts';
import type { EntityRef, PersonRef } from './factories-money.ts';

// The fixture of the money boundary suites (TEST-money-no-ranking, TEST-money-surfaces,
// TEST-money-privacy): one federal office in ZZ whose officeholder and filed candidate each have a
// covered Funding period, a rule-M committee named with a marker no other fixture holds, rows of a
// marker amount in three channels, and one held row, one overridden row and one label change. Every
// id, name, file number and amount is a fixture value; no individual is named.

/** The marker name of the fixture's rule-M committee, as filed and as displayed. */
export const MONEY_MARKER_NAME = 'Zqxmoney Fixture Committee';
/** The marker amount of the fixture's direct, earmarked and `ie_oppose` rows. */
export const MONEY_MARKER_CENTS = 987_654_321;

const CYCLE = FIXTURE_MONEY_CYCLE;
const THROUGH = '2026-09-30';
const SPENDING_THROUGH = '2026-10-14';
const MARKER_ID = 'C99997000';
const HOLDER_CAMPAIGN = 'C99997001';
const CANDIDATE_CAMPAIGN = 'C99997002';
const HELD_GIVER = 'C99997003';
const OVERRIDDEN_GIVER = 'C99997004';
const HOLDER_CANDIDATE_ID = 'H9ZZ97001';
const CANDIDATE_CANDIDATE_ID = 'H9ZZ97002';
const FILES = { direct: 9_970_001, earmarked: 9_970_002, spending: 9_970_003, other: 9_970_004 };
const MAJOR_CENTS = 100_000_000;
const HELD_ROW_CENTS = 2_468_013;
const OVERRIDDEN_ROW_CENTS = 1_357_913;

/** What a calling test names of the fixture. */
export type MoneySurfaceFixture = {
  officeId: string;
  officeSlug: string;
  personIds: string[];
  personSlugs: string[];
  fecId: string;
  /** The key and amount of the row an open report holds. */
  heldRowKey: string;
  heldRowCents: number;
  /** The key and amount of the row an active override withdraws. */
  overriddenRowKey: string;
  overriddenRowCents: number;
};

function refOf(row: { id: string; sourceKey: string; fecCommitteeId: string | null }): EntityRef {
  return { id: row.id, sourceKey: row.sourceKey, fecCommitteeId: row.fecCommitteeId };
}

function directKey(recipient: string, giver: string): string {
  return moneyRowKey({
    form: 'federal_contribution',
    cycle: CYCLE,
    recipientCommitteeId: recipient,
    committeeId: giver,
    channel: 'direct',
    jfcCommitteeId: null,
  });
}

async function insertFundedPerson(
  db: Db,
  input: { name: string; slug: string; campaign: string; candidateId: string; role: string },
): Promise<PersonRef> {
  const [first = 'Fixture', ...rest] = input.name.split(' ');
  const person = await insertPerson(db, {
    name: input.name,
    slug: input.slug,
    firstName: first,
    lastName: rest.join(' '),
  });
  const ref = { id: person.id, sourceKey: person.sourceKey };
  // The `P` link to the campaign committee, and the candidate id spending names.
  await insertFinanceFilerLink(db, {
    person: ref,
    cycle: CYCLE,
    filerKind: 'fec_committee',
    fecCandidateId: input.candidateId,
    fecCommitteeId: input.campaign,
    committeeName: `${input.name.toUpperCase()} FOR CONGRESS`,
    fecCommitteeType: 'H',
    fecDesignation: 'P',
    linkKind: 'campaign',
    campaignGroup: 'house',
    sourceKey: financeLinkKey({ personKey: ref.sourceKey, filerId: input.campaign, cycle: CYCLE }),
  });
  await insertFinanceFilerLink(db, {
    person: ref,
    cycle: CYCLE,
    fecCandidateId: input.candidateId,
    sourceKey: financeLinkKey({
      personKey: ref.sourceKey,
      filerId: input.candidateId,
      cycle: CYCLE,
    }),
  });
  await insertMoneyPersonCycle(db, {
    person: ref,
    role: input.role,
    coverage: 'covered',
    campaignReportFiled: true,
    electionsInCycle: 2,
    totalReceiptsCents: 400_000_000,
    committeeMoneyCents: 10_000_000,
    typeBreakdown: [{ fec_kind: 'pac_corporation', cents: 10_000_000 }],
    individualItemisedCents: 250_000_000,
    individualUnitemisedCents: 40_000_000,
    through: THROUGH,
  });
  return ref;
}

/**
 * Inserts the fixture with the funding factories and turns `funding_on` on. The calling test
 * empties its own record context cache and advances its clock by 30,000 ms, so the flag helper
 * reads the switch again. Outside a test run `reported` names who reported and with what words.
 */
export async function insertMoneySurfaceFixture(
  db: Db,
  reported: { reporterId?: string; note?: string } = {},
): Promise<MoneySurfaceFixture> {
  await insertMoneyScope(db, {
    cycles: [2024, CYCLE],
    currentCycle: CYCLE,
    periods: [
      { cycle: 2024, summary_through: '2024-12-31', spending_through: '2024-12-31' },
      { cycle: CYCLE, summary_through: THROUGH, spending_through: SPENDING_THROUGH },
    ],
  });
  const office = await insertOffice(db, { officeTypeId: 'us-house' });
  const election = await insertElection(db, { officeId: office.id });
  const holder = await insertFundedPerson(db, {
    name: 'Fixture Moneyholder',
    slug: 'fixture-moneyholder',
    campaign: HOLDER_CAMPAIGN,
    candidateId: HOLDER_CANDIDATE_ID,
    role: 'officeholder',
  });
  await insertOfficeholder(db, { personId: holder.id, officeId: office.id });
  const candidate = await insertFundedPerson(db, {
    name: 'Fixture Moneyrunner',
    slug: 'fixture-moneyrunner',
    campaign: CANDIDATE_CAMPAIGN,
    candidateId: CANDIDATE_CANDIDATE_ID,
    role: 'candidate',
  });
  await insertCandidacy(db, { personId: candidate.id, electionId: election.id });

  const marker = await insertDonorEntity(db, {
    fecCommitteeId: MARKER_ID,
    nameAsFiled: MONEY_MARKER_NAME,
    displayName: MONEY_MARKER_NAME,
    displayNameOn: '2026-10-01',
    fecCommitteeType: 'Q',
    isMajor: true,
    majorChannel: 'earmarked',
    majorCycle: CYCLE,
    majorAmountCents: MAJOR_CENTS,
  });
  const heldGiver = await insertDonorEntity(db, { fecCommitteeId: HELD_GIVER });
  const overriddenGiver = await insertDonorEntity(db, { fecCommitteeId: OVERRIDDEN_GIVER });
  const organisation = await insertDonorEntity(db, { kind: 'organisation' });
  for (const [fileNumber, filer] of [
    [FILES.direct, MARKER_ID],
    [FILES.earmarked, MARKER_ID],
    [FILES.spending, MARKER_ID],
    [FILES.other, HELD_GIVER],
  ] as const) {
    await insertMoneyFiling(db, {
      fileNumber,
      filerCommitteeId: filer,
      form: 'F3X',
      reportCode: 'Q3',
      reportName: 'Fixture report',
      coverageFrom: '2025-01-01',
      coverageThrough: THROUGH,
    });
  }
  for (const giver of [marker, heldGiver, overriddenGiver]) {
    await insertMoneyFiler(db, {
      entity: refOf(giver),
      line23Status: 'reconciled',
      itemisedFrom: 'raw',
      itemisedThrough: SPENDING_THROUGH,
      rawFilings: [],
      line23SummaryCents: 2_000_000_000,
      line23ItemisedCents: 2_000_000_000,
      line23SummaryThrough: THROUGH,
      ...(giver.id === marker.id
        ? { spendStatus: 'partial', ieSummaryCents: MAJOR_CENTS, ieSummaryThrough: THROUGH }
        : {}),
    });
  }
  await insertMoneyComparison(db, {
    entity: refOf(marker),
    campaignGroup: 'house',
    campaignsCount: 12,
    medianCents: 3_000_000,
  });

  // The marker committee's own contribution, the individuals' contributions earmarked through it,
  // and its spending against the officeholder, each of the marker amount.
  await insertMoneyReceipt(db, {
    entity: refOf(marker),
    channel: 'direct',
    recipientCommitteeId: HOLDER_CAMPAIGN,
    amountNetCents: MONEY_MARKER_CENTS,
    grossCents: MONEY_MARKER_CENTS,
    count: 2,
    builtFrom: 'raw_filing',
    sourceFiles: [FILES.direct],
    filerStatus: 'reconciled',
    through: THROUGH,
    sourceKey: directKey(HOLDER_CAMPAIGN, MARKER_ID),
  });
  await insertMoneyReceipt(db, {
    entity: refOf(marker),
    channel: 'earmarked_through',
    recipientCommitteeId: HOLDER_CAMPAIGN,
    amountNetCents: MONEY_MARKER_CENTS,
    grossCents: MONEY_MARKER_CENTS,
    count: 10,
    countKind: 'contributions',
    builtFrom: 'raw_filing',
    earmarkText: true,
    sourceFiles: [FILES.earmarked],
    filerStatus: 'reconciled',
    through: THROUGH,
    sourceKey: moneyRowKey({
      form: 'federal_contribution',
      cycle: CYCLE,
      recipientCommitteeId: HOLDER_CAMPAIGN,
      committeeId: MARKER_ID,
      channel: 'earmarked_through',
      jfcCommitteeId: null,
    }),
  });
  await insertMoneyReceipt(db, {
    entity: refOf(marker),
    channel: 'ie_oppose',
    recipientCommitteeId: null,
    recipientKind: null,
    candidateId: HOLDER_CANDIDATE_ID,
    election: 'primary',
    electionYear: CYCLE,
    amountNetCents: MONEY_MARKER_CENTS,
    grossCents: MONEY_MARKER_CENTS,
    count: null,
    countKind: 'none',
    builtFrom: 'ie_file',
    sourceFiles: [FILES.spending],
    filerStatus: 'partial',
    through: SPENDING_THROUGH,
    sourceKey: moneyRowKey({
      form: 'federal_spending',
      cycle: CYCLE,
      candidateId: HOLDER_CANDIDATE_ID,
      committeeId: MARKER_ID,
      channel: 'ie_oppose',
      election: 'primary',
    }),
  });

  // A held row and a withdrawn row on the officeholder's campaign.
  const heldRowKey = directKey(HOLDER_CAMPAIGN, HELD_GIVER);
  const heldRow = await insertMoneyReceipt(db, {
    entity: refOf(heldGiver),
    channel: 'direct',
    recipientCommitteeId: HOLDER_CAMPAIGN,
    amountNetCents: HELD_ROW_CENTS,
    grossCents: HELD_ROW_CENTS,
    count: 1,
    builtFrom: 'raw_filing',
    sourceFiles: [FILES.other],
    filerStatus: 'reconciled',
    through: THROUGH,
    sourceKey: heldRowKey,
  });
  const overriddenRowKey = directKey(HOLDER_CAMPAIGN, OVERRIDDEN_GIVER);
  const overriddenRow = await insertMoneyReceipt(db, {
    entity: refOf(overriddenGiver),
    channel: 'direct',
    recipientCommitteeId: HOLDER_CAMPAIGN,
    amountNetCents: OVERRIDDEN_ROW_CENTS,
    grossCents: OVERRIDDEN_ROW_CENTS,
    count: 1,
    builtFrom: 'raw_filing',
    sourceFiles: [FILES.other],
    filerStatus: 'reconciled',
    through: THROUGH,
    sourceKey: overriddenRowKey,
  });
  // The marker committee's own words, quoting its marker name.
  await insertEntityLink(db, {
    from: refOf(marker),
    to: refOf(organisation),
    linkType: 'own_words',
    quote: `${MONEY_MARKER_NAME} backs fixture causes`,
    quoteUrl: 'https://fixture.example.test/statement',
    quoteReadOn: '2026-10-01',
    savedCopySha256: 'b'.repeat(64),
    sourceUrl: 'https://fixture.example.test/statement',
    sourceKey: entityLinkKey({
      fromEntityKey: marker.sourceKey,
      linkType: 'own_words',
      toKey: organisation.sourceKey,
      cycle: null,
    }),
  });

  const report = await insertRecordReport(db, {
    ...reported,
    targetType: 'money_row',
    targetKey: heldRowKey,
    targetId: heldRow.id,
    personId: holder.id,
    sourceUrl: `https://www.fec.gov/data/committee/${HELD_GIVER}/?cycle=${String(CYCLE)}`,
  });
  await insertRecordHold(db, {
    reportId: report.id,
    targetType: 'money_row',
    targetKey: heldRowKey,
    targetId: heldRow.id,
    personId: holder.id,
    placedBy: 'report',
  });
  await insertRecordOverride(db, {
    targetType: 'money_row',
    targetKey: overriddenRowKey,
    targetId: overriddenRow.id,
    personId: holder.id,
  });
  await insertLabelChange(db, { entity: refOf(marker) });

  await db.execute(sql`update app_flags set enabled = true where key = 'funding_on'`);
  return {
    officeId: office.id,
    officeSlug: office.slug,
    personIds: [holder.id, candidate.id],
    personSlugs: ['fixture-moneyholder', 'fixture-moneyrunner'],
    fecId: MARKER_ID,
    heldRowKey,
    heldRowCents: HELD_ROW_CENTS,
    overriddenRowKey,
    overriddenRowCents: OVERRIDDEN_ROW_CENTS,
  };
}

// Children before parents: holds, overrides, label changes and notices name reports and
// committees; receipts, filers, comparisons, links, state lobbying rows and category breakdowns
// name committees.
const CLEAR_ORDER = [
  'money_seat_cycles',
  'money_reports',
  'money_spending_payees',
  'money_spending_lines',
  'money_win_benchmarks',
  'money_category_breakdowns',
  'donor_categories',
  'state_lobbying_rows',
  'record_holds',
  'record_overrides',
  'label_changes',
  'record_notices',
  'record_reports',
  'staging.money_records_rows',
  'money_receipts',
  'money_comparisons',
  'money_filers',
  'money_filings',
  'money_person_cycles',
  'finance_filer_links',
  'money_scopes',
  'entity_links',
  'donor_entity_names',
  'donor_entities',
  'entity_groups',
] as const;

/** Deletes every row of the feature's tables, children first. */
export async function clearMoneyTables(db: Db): Promise<void> {
  for (const table of CLEAR_ORDER) {
    const [schema, name] = table.includes('.') ? table.split('.') : ['public', table];
    await db.execute(
      sql`delete from ${sql.identifier(schema ?? '')}.${sql.identifier(name ?? '')}`,
    );
  }
}
