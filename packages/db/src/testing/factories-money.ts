import { civicId, newId } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import type { Db, Tx } from '../client.ts';
import {
  labelChanges,
  recordHolds,
  recordNotices,
  recordOverrides,
  recordReports,
} from '../schema/disputes.ts';
import type {
  LabelChangeRow,
  NewLabelChangeRow,
  NewRecordHoldRow,
  NewRecordNoticeRow,
  NewRecordOverrideRow,
  NewRecordReportRow,
  RecordHoldRow,
  RecordNoticeRow,
  RecordOverrideRow,
  RecordReportRow,
} from '../schema/disputes.ts';
import {
  donorEntities,
  donorEntityNames,
  entityGroups,
  entityLinks,
  financeFilerLinks,
  moneyComparisons,
  moneyFilers,
  moneyFilings,
  moneyPersonCycles,
  moneyReceipts,
  moneyScopes,
  moneyReports,
  moneySeatCycles,
  moneyWinBenchmarks,
} from '../schema/money.ts';
import type {
  DonorEntityNameRow,
  DonorEntityRow,
  EntityGroupRow,
  EntityLinkRow,
  FinanceFilerLinkRow,
  MoneyComparisonRow,
  MoneyFilerRow,
  MoneyFilingRow,
  MoneyPersonCycleRow,
  MoneyReceiptRow,
  MoneyScopeRow,
  MoneyReportRow,
  MoneySeatCycleRow,
  MoneyWinBenchmarkRow,
  NewDonorEntityNameRow,
  NewDonorEntityRow,
  NewEntityGroupRow,
  NewEntityLinkRow,
  NewFinanceFilerLinkRow,
  NewMoneyComparisonRow,
  NewMoneyFilerRow,
  NewMoneyFilingRow,
  NewMoneyPersonCycleRow,
  NewMoneyReceiptRow,
  NewMoneyScopeRow,
  NewMoneyReportRow,
  NewMoneySeatCycleRow,
  NewMoneyWinBenchmarkRow,
} from '../schema/money.ts';
import { insertUser } from './factories/accounts.ts';
import { DAY_MS, defaultFactoryContext, shiftMs } from './factories/context.ts';
import type { FactoryContext } from './factories/context.ts';
import { insertPerson, makePerson } from './factories/people.ts';
import { idAt } from './ids.ts';
import { nextSequence } from './sequence.ts';

// The funding factories (TEST-harness-factories). Fixture committees are `C999999<nn>`, `nn` the
// two-digit factory sequence; fixture candidates `H9ZZ<5-digit sequence>`; names start `FIXTURE`.
// Civic rows take civicId(table, source_key).

/** The cycle every fixture money row is in. */
export const FIXTURE_MONEY_CYCLE = 2026;

/** The rule M thresholds a federal money scope carries, as the bundle loads them. */
export const FIXTURE_RULE_M = {
  direct_cents: 50000000,
  independent_cents: 100000000,
  earmarked_cents: 100000000,
  window: 'current_or_previous_cycle',
  kept_for: 'cycle_and_next',
  excluded: ['party', 'candidate', 'leadership_pac', 'platform'],
} as const;

/** The two digits of a fixture committee id; a sequence above 99 has none. */
function twoDigits(seq: number): string {
  if (!Number.isInteger(seq) || seq < 0 || seq > 99) {
    throw new RangeError(`a fixture committee id takes a sequence of 0 to 99, not ${String(seq)}`);
  }
  return String(seq).padStart(2, '0');
}

/** A fixture FEC committee id, `C999999<nn>`. */
export function fixtureCommitteeId(seq: number): string {
  return `C999999${twoDigits(seq)}`;
}

/** A fixture recipient committee id, `C999998<nn>`, apart from the givers' ids. */
function fixtureRecipientCommitteeId(seq: number): string {
  return `C999998${twoDigits(seq)}`;
}

/** A fixture FEC House candidate id, `H9ZZ<5-digit sequence>`. */
export function fixtureCandidateId(seq: number): string {
  return `H9ZZ${String(seq).padStart(5, '0')}`;
}

/** The UTC calendar date of `at`, as `YYYY-MM-DD`. */
function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** What a money factory needs of a committee or organisation it names. */
export type EntityRef = { id: string; sourceKey: string; fecCommitteeId: string | null };
/** What a money factory needs of a person it names. */
export type PersonRef = { id: string; sourceKey: string };

function entityRef(row: EntityRef): EntityRef {
  return { id: row.id, sourceKey: row.sourceKey, fecCommitteeId: row.fecCommitteeId };
}

function personRef(row: { id: string; sourceKey: string }): PersonRef {
  return { id: row.id, sourceKey: row.sourceKey };
}

/** The committee id of an entity a row names, which a committee row must have. */
function committeeIdOf(entity: EntityRef): string {
  if (entity.fecCommitteeId === null) {
    throw new Error('This money factory needs an FEC committee, not an organisation.');
  }
  return entity.fecCommitteeId;
}

function firstRow<T>(rows: T[], table: string): T {
  const [row] = rows;
  if (row === undefined) {
    throw new Error(`The ${table} insert returned no row.`);
  }
  return row;
}

/** A group `group:fixture-group-<seq>` named `FIXTURE GROUP <seq>`, reviewed today. */
export function makeEntityGroup(
  overrides: Partial<NewEntityGroupRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewEntityGroupRow {
  const seq = nextSequence();
  const sourceKey = overrides.sourceKey ?? `group:fixture-group-${String(seq)}`;
  return {
    name: `FIXTURE GROUP ${String(seq)}`,
    reviewedOn: utcDate(ctx.now),
    retiredAt: null,
    ...overrides,
    id: overrides.id ?? civicId('entity_groups', sourceKey),
    sourceKey,
  };
}

/** Writes makeEntityGroup(overrides) and returns the stored row. */
export async function insertEntityGroup(
  db: Db | Tx,
  overrides: Partial<NewEntityGroupRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<EntityGroupRow> {
  return firstRow(
    await db.insert(entityGroups).values(makeEntityGroup(overrides, ctx)).returning(),
    'entity_groups',
  );
}

/** The overrides of the DonorEntity factory: any column, and `kind: 'organisation'`. */
export type DonorEntityOverrides = Partial<NewDonorEntityRow> & { kind?: 'organisation' };

/**
 * An unauthorised PAC `C999999<nn>` keyed `fec:<id>` and named `FIXTURE COMMITTEE <seq>`, with
 * every flag false and every other fact null. `kind: 'organisation'` gives an organisation
 * `org:fixture-org-<seq>` with no FEC field and no flag.
 */
export function makeDonorEntity(overrides: DonorEntityOverrides = {}): NewDonorEntityRow {
  const { kind, ...columns } = overrides;
  const seq = nextSequence();
  const facts = {
    nameAsFiled: `FIXTURE COMMITTEE ${String(seq)}`,
    displayName: null,
    displayNameOn: null,
    fecOrgType: null,
    connectedOrgName: null,
    connectedOrgSource: null,
    connectedOrgRelationship: null,
    conduitBasis: null,
    platformBasis: null,
    majorChannel: null,
    majorCycle: null,
    majorAmountCents: null,
    groupId: null,
    ldaRegistrantIds: null,
    ldaRegistrantName: null,
    ldaIssueCodes: null,
    reviewedOn: null,
    fieldMeta: {},
    retiredAt: null,
  };
  if (kind === 'organisation') {
    const sourceKey = columns.sourceKey ?? `org:fixture-org-${String(seq)}`;
    return {
      ...facts,
      entityType: 'organisation',
      scope: 'federal',
      fecCommitteeId: null,
      fecCommitteeType: null,
      fecDesignation: null,
      isLobbyistRegistrant: null,
      isConduit: null,
      isPlatform: null,
      isMajor: null,
      ...columns,
      id: columns.id ?? civicId('donor_entities', sourceKey),
      sourceKey,
    };
  }
  const fecCommitteeId = columns.fecCommitteeId ?? fixtureCommitteeId(seq);
  const sourceKey = columns.sourceKey ?? `fec:${fecCommitteeId}`;
  return {
    ...facts,
    entityType: 'fec_committee',
    scope: 'federal',
    fecCommitteeType: 'Q',
    fecDesignation: 'U',
    isLobbyistRegistrant: false,
    isConduit: false,
    isPlatform: false,
    isMajor: false,
    ...columns,
    fecCommitteeId,
    id: columns.id ?? civicId('donor_entities', sourceKey),
    sourceKey,
  };
}

/** Writes makeDonorEntity(overrides) and returns the stored row. */
export async function insertDonorEntity(
  db: Db | Tx,
  overrides: DonorEntityOverrides = {},
): Promise<DonorEntityRow> {
  return firstRow(
    await db.insert(donorEntities).values(makeDonorEntity(overrides)).returning(),
    'donor_entities',
  );
}

/**
 * A filed spelling of an entity, source `fec_master`. Without an `entityId` the row names the
 * civic id of a fixture committee key; insertDonorEntityName then creates the entity, and the
 * spelling is its `name_as_filed`.
 */
export function makeDonorEntityName(
  overrides: Partial<NewDonorEntityNameRow> = {},
): NewDonorEntityNameRow {
  const seq = nextSequence();
  return {
    entityId: civicId('donor_entities', `fec:${fixtureCommitteeId(seq)}`),
    spelling: `FIXTURE COMMITTEE ${String(seq)}`,
    source: 'fec_master',
    ...overrides,
  };
}

/** Writes makeDonorEntityName, creating its entity when none is given; returns the stored row. */
export async function insertDonorEntityName(
  db: Db | Tx,
  overrides: Partial<NewDonorEntityNameRow> = {},
): Promise<DonorEntityNameRow> {
  return db.transaction(async (tx) => {
    let { entityId, spelling } = overrides;
    if (entityId === undefined) {
      const entity = await insertDonorEntity(tx);
      entityId = entity.id;
      spelling ??= entity.nameAsFiled;
    }
    return firstRow(
      await tx
        .insert(donorEntityNames)
        .values(
          makeDonorEntityName({
            ...overrides,
            entityId,
            ...(spelling === undefined ? {} : { spelling }),
          }),
        )
        .returning(),
      'donor_entity_names',
    );
  });
}

/** The overrides of the EntityLink factory: any column, and the two entities it joins. */
export type EntityLinkOverrides = Partial<NewEntityLinkRow> & { from?: EntityRef; to?: EntityRef };

/**
 * A `connected_org` link from one fixture committee to another, with no cycle, amount, share or
 * quote, its source the giver's FEC page, reviewed today. Without `from` and `to` the row names
 * two committees made with makeDonorEntity and not written.
 */
export function makeEntityLink(
  overrides: EntityLinkOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewEntityLinkRow {
  const { from: fromGiven, to: toGiven, ...columns } = overrides;
  const from = fromGiven ?? entityRef(makeEntityRefRow());
  const to = toGiven ?? entityRef(makeEntityRefRow());
  const linkType = columns.linkType ?? 'connected_org';
  const sourceKey = columns.sourceKey ?? `${from.sourceKey}|${linkType}|${to.sourceKey}|`;
  return {
    linkType,
    fromEntityId: from.id,
    toEntityId: to.id,
    toCommitteeId: null,
    toName: null,
    cycle: null,
    amountCents: null,
    shareBp: null,
    quote: null,
    quoteUrl: null,
    quoteReadOn: null,
    savedCopySha256: null,
    sourceUrl: `https://www.fec.gov/data/committee/${committeeIdOf(from)}/`,
    reviewedOn: utcDate(ctx.now),
    ...columns,
    id: columns.id ?? civicId('entity_links', sourceKey),
    sourceKey,
  };
}

function makeEntityRefRow(): EntityRef {
  const row = makeDonorEntity();
  return { id: row.id, sourceKey: row.sourceKey, fecCommitteeId: row.fecCommitteeId ?? null };
}

/** Writes makeEntityLink, creating the two committees when not given; returns the stored row. */
export async function insertEntityLink(
  db: Db | Tx,
  overrides: EntityLinkOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<EntityLinkRow> {
  return db.transaction(async (tx) => {
    const from = overrides.from ?? entityRef(await insertDonorEntity(tx));
    const to = overrides.to ?? entityRef(await insertDonorEntity(tx));
    return firstRow(
      await tx
        .insert(entityLinks)
        .values(makeEntityLink({ ...overrides, from, to }, ctx))
        .returning(),
      'entity_links',
    );
  });
}

/**
 * The `federal` scope: periods 2024 and 2026 with 2026 current and no through-date loaded, rule M
 * as loaded, topic lines off, checked now. The table holds one row per scope.
 */
export function makeMoneyScope(
  overrides: Partial<NewMoneyScopeRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewMoneyScopeRow {
  const scope = overrides.scope ?? 'federal';
  const sourceKey = overrides.sourceKey ?? scope;
  const cycles = overrides.cycles ?? [2024, FIXTURE_MONEY_CYCLE];
  return {
    topicLinesLive: false,
    topicsMatchedOn: null,
    currentCycle: FIXTURE_MONEY_CYCLE,
    through: null,
    periods: cycles.map((cycle) => ({ cycle, summary_through: null, spending_through: null })),
    windowRule: 'fec_period',
    ruleM: FIXTURE_RULE_M,
    officialHosts: null,
    totalsAsFiled: false,
    stateSiteUrl: null,
    checkedAt: ctx.now,
    ...overrides,
    cycles,
    scope,
    id: overrides.id ?? civicId('money_scopes', sourceKey),
    sourceKey,
  };
}

/** Writes makeMoneyScope(overrides) and returns the stored row. */
export async function insertMoneyScope(
  db: Db | Tx,
  overrides: Partial<NewMoneyScopeRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<MoneyScopeRow> {
  return firstRow(
    await db.insert(moneyScopes).values(makeMoneyScope(overrides, ctx)).returning(),
    'money_scopes',
  );
}

/** The overrides of the factories whose row names an entity: any column, and the entity. */
export type EntityRowOverrides<T> = Partial<T> & { entity?: EntityRef };

/**
 * A committee's 2026 period with no report (`no_report`), no amount, date or spending status, and
 * no file number. Without an `entity` the row names a committee made with makeDonorEntity.
 */
export function makeMoneyFiler(
  overrides: EntityRowOverrides<NewMoneyFilerRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewMoneyFilerRow {
  const { entity: given, ...columns } = overrides;
  const entity = given ?? makeEntityRefRow();
  const cycle = columns.cycle ?? FIXTURE_MONEY_CYCLE;
  const sourceKey = columns.sourceKey ?? `${entity.sourceKey}|${String(cycle)}`;
  return {
    entityId: entity.id,
    line23SummaryCents: null,
    line23SummaryThrough: null,
    line23ItemisedCents: null,
    itemisedFrom: null,
    itemisedThrough: null,
    line23Status: 'no_report',
    ieSummaryCents: null,
    ieSummaryThrough: null,
    ieItemisedCents: null,
    iePeriodicThrough: null,
    ieNoticeCents: null,
    ieCandidateCount: null,
    spendStatus: null,
    refundsReportedCents: null,
    receiptsCents: null,
    receiptsIndividualsCents: null,
    receiptsOrgsCents: null,
    receiptsIndividualContributors: null,
    toleranceBp: null,
    rawFilings: null,
    fileNumbers: [],
    checkedAt: ctx.now,
    ...columns,
    cycle,
    id: columns.id ?? civicId('money_filers', sourceKey),
    sourceKey,
  };
}

/** Writes makeMoneyFiler, creating its committee when none is given; returns the stored row. */
export async function insertMoneyFiler(
  db: Db | Tx,
  overrides: EntityRowOverrides<NewMoneyFilerRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<MoneyFilerRow> {
  return db.transaction(async (tx) => {
    const entity = overrides.entity ?? entityRef(await insertDonorEntity(tx));
    return firstRow(
      await tx
        .insert(moneyFilers)
        .values(makeMoneyFiler({ ...overrides, entity }, ctx))
        .returning(),
      'money_filers',
    );
  });
}

/** An F3X filing `90000000 + seq` by `C99999901`, with no report code, coverage or amendment. */
export function makeMoneyFiling(
  overrides: Partial<NewMoneyFilingRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewMoneyFilingRow {
  const seq = nextSequence();
  return {
    fileNumber: 90000000 + seq,
    filerCommitteeId: fixtureCommitteeId(1),
    form: 'F3X',
    reportCode: null,
    reportName: null,
    coverageFrom: null,
    coverageThrough: null,
    amends: null,
    checkedAt: ctx.now,
    ...overrides,
  };
}

/** Writes makeMoneyFiling(overrides) and returns the stored row. */
export async function insertMoneyFiling(
  db: Db | Tx,
  overrides: Partial<NewMoneyFilingRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<MoneyFilingRow> {
  return firstRow(
    await db.insert(moneyFilings).values(makeMoneyFiling(overrides, ctx)).returning(),
    'money_filings',
  );
}

/** The overrides of the factories whose row names a person: any column, and the person. */
export type PersonRowOverrides<T> = Partial<T> & { person?: PersonRef };

/**
 * A 2026 federal link from a person to the fixture candidate id `H9ZZ<seq>`, made from the
 * congress-legislators file and so needing no review. Without a `person` the row names a person
 * made with makePerson.
 */
export function makeFinanceFilerLink(
  overrides: PersonRowOverrides<NewFinanceFilerLinkRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewFinanceFilerLinkRow {
  const { person: given, ...columns } = overrides;
  const seq = nextSequence();
  const person = given ?? personOf(makePerson());
  const cycle = columns.cycle ?? FIXTURE_MONEY_CYCLE;
  const fecCandidateId =
    columns.fecCandidateId !== undefined ? columns.fecCandidateId : fixtureCandidateId(seq);
  const sourceKey =
    columns.sourceKey ?? `${person.sourceKey}|${fecCandidateId ?? ''}|${String(cycle)}`;
  return {
    personId: person.id,
    scope: 'federal',
    filerKind: 'fec_candidate',
    fecCommitteeId: null,
    stateFilerId: null,
    committeeName: null,
    fecCommitteeType: null,
    fecDesignation: null,
    linkKind: null,
    campaignGroup: null,
    method: 'congress_legislators',
    reviewedOn: null,
    checkedAt: ctx.now,
    ...columns,
    cycle,
    fecCandidateId,
    id: columns.id ?? civicId('finance_filer_links', sourceKey),
    sourceKey,
  };
}

function personOf(row: { id?: string; sourceKey: string }): PersonRef {
  return { id: row.id ?? civicId('people', row.sourceKey), sourceKey: row.sourceKey };
}

/** Writes makeFinanceFilerLink, creating its person when none is given; returns the stored row. */
export async function insertFinanceFilerLink(
  db: Db | Tx,
  overrides: PersonRowOverrides<NewFinanceFilerLinkRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<FinanceFilerLinkRow> {
  return db.transaction(async (tx) => {
    const person = overrides.person ?? personRef(await insertPerson(tx));
    return firstRow(
      await tx
        .insert(financeFilerLinks)
        .values(makeFinanceFilerLink({ ...overrides, person }, ctx))
        .returning(),
      'finance_filer_links',
    );
  });
}

/**
 * A 2026 `direct` contribution of $1,000 from a fixture committee to the fixture campaign
 * `C999998<nn>`: one contribution, nothing voided or refunded, built from the bulk file, the
 * giver's status `complete`, through today, citing file 90000001. Without an `entity` the row
 * names a committee made with makeDonorEntity.
 */
export function makeMoneyReceipt(
  overrides: EntityRowOverrides<NewMoneyReceiptRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewMoneyReceiptRow {
  const { entity: given, ...columns } = overrides;
  const seq = nextSequence();
  const entity = given ?? makeEntityRefRow();
  const committeeId =
    columns.committeeId !== undefined ? columns.committeeId : committeeIdOf(entity);
  const cycle = columns.cycle ?? FIXTURE_MONEY_CYCLE;
  const channel = columns.channel ?? 'direct';
  const recipient =
    columns.recipientCommitteeId !== undefined
      ? columns.recipientCommitteeId
      : fixtureRecipientCommitteeId(seq);
  const sourceKey =
    columns.sourceKey ?? `fec:${String(cycle)}:${recipient ?? ''}:${committeeId ?? ''}:${channel}`;
  return {
    scope: 'federal',
    election: null,
    electionYear: null,
    position: null,
    entityId: entity.id,
    candidateId: null,
    stateFilerId: null,
    recipientKind: 'campaign',
    viaCommitteeId: null,
    viaCommitteeName: null,
    jfcOwnCents: null,
    amountNetCents: 100000,
    grossCents: 100000,
    voidsCents: 0,
    refundsCents: 0,
    refundSource: null,
    voidsUnloadedCents: null,
    count: 1,
    countKind: 'contributions',
    smallGroup: false,
    builtFrom: 'bulk_pas2',
    earmarkText: false,
    noticeCents: null,
    noticesFrom: null,
    maxSingleCents: null,
    matchedByName: false,
    through: utcDate(ctx.now),
    sourceFiles: [90000001],
    sourceUrl: `https://www.fec.gov/data/committee/${committeeId ?? ''}/?cycle=${String(cycle)}`,
    filerStatus: 'complete',
    checkedAt: ctx.now,
    ...columns,
    cycle,
    channel,
    committeeId,
    recipientCommitteeId: recipient,
    id: columns.id ?? civicId('money_receipts', sourceKey),
    sourceKey,
  };
}

/** Writes makeMoneyReceipt, creating its committee when none is given; returns the stored row. */
export async function insertMoneyReceipt(
  db: Db | Tx,
  overrides: EntityRowOverrides<NewMoneyReceiptRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<MoneyReceiptRow> {
  return db.transaction(async (tx) => {
    const entity = overrides.entity ?? entityRef(await insertDonorEntity(tx));
    return firstRow(
      await tx
        .insert(moneyReceipts)
        .values(makeMoneyReceipt({ ...overrides, entity }, ctx))
        .returning(),
      'money_receipts',
    );
  });
}

/**
 * A person's 2026 federal period as an officeholder with no committee link, no candidate id and
 * every total null. Without a `person` the row names a person made with makePerson.
 */
export function makeMoneyPersonCycle(
  overrides: PersonRowOverrides<NewMoneyPersonCycleRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewMoneyPersonCycleRow {
  const { person: given, ...columns } = overrides;
  const person = given ?? personOf(makePerson());
  const scope = columns.scope ?? 'federal';
  const cycle = columns.cycle ?? FIXTURE_MONEY_CYCLE;
  const sourceKey = columns.sourceKey ?? `${person.sourceKey}|${scope}|${String(cycle)}`;
  return {
    personId: person.id,
    officeId: null,
    electionId: null,
    role: 'officeholder',
    seatClass: null,
    seatUpInCycle: null,
    nextElectionYear: null,
    windowFirstCycle: cycle,
    windowFrom: null,
    windowTo: null,
    linkedCommittees: [],
    candidateIds: [],
    candidateIdsChecked: false,
    campaignReportFiled: false,
    electionsInCycle: null,
    totalReceiptsCents: null,
    committeeMoneyCents: null,
    typeBreakdown: null,
    lobbyistPacCents: null,
    individualItemisedCents: null,
    individualUnitemisedCents: null,
    candidateContributionsCents: null,
    candidateLoansCents: null,
    form3lLobbyistCount: null,
    form3lLobbyistCents: null,
    coverage: 'no_committee_link',
    through: null,
    checkedAt: ctx.now,
    ...columns,
    scope,
    cycle,
    id: columns.id ?? civicId('money_person_cycles', sourceKey),
    sourceKey,
  };
}

/** Writes makeMoneyPersonCycle, creating its person when none is given; returns the stored row. */
export async function insertMoneyPersonCycle(
  db: Db | Tx,
  overrides: PersonRowOverrides<NewMoneyPersonCycleRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<MoneyPersonCycleRow> {
  return db.transaction(async (tx) => {
    const person = overrides.person ?? personRef(await insertPerson(tx));
    return firstRow(
      await tx
        .insert(moneyPersonCycles)
        .values(makeMoneyPersonCycle({ ...overrides, person }, ctx))
        .returning(),
      'money_person_cycles',
    );
  });
}

/**
 * A committee's 2026 `earmarked_through` comparison among House campaigns: no campaign yet, no
 * median, no reach or spender figure. Without an `entity` the row names a committee made with
 * makeDonorEntity.
 */
export function makeMoneyComparison(
  overrides: EntityRowOverrides<NewMoneyComparisonRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewMoneyComparisonRow {
  const { entity: given, ...columns } = overrides;
  const entity = given ?? makeEntityRefRow();
  const cycle = columns.cycle ?? FIXTURE_MONEY_CYCLE;
  const channel = columns.channel ?? 'earmarked_through';
  const campaignGroup = columns.campaignGroup ?? 'house';
  const sourceKey =
    columns.sourceKey ?? `${entity.sourceKey}|${String(cycle)}|${channel}|${campaignGroup}`;
  return {
    entityId: entity.id,
    campaignsCount: 0,
    medianCents: null,
    officeholdersHouse: null,
    officeholdersSenate: null,
    spenderTotalCents: null,
    spenderCandidateCount: null,
    spenderThrough: null,
    checkedAt: ctx.now,
    ...columns,
    cycle,
    channel,
    campaignGroup,
    id: columns.id ?? civicId('money_comparisons', sourceKey),
    sourceKey,
  };
}

/** Writes makeMoneyComparison, creating its committee when none is given; returns the stored row. */
export async function insertMoneyComparison(
  db: Db | Tx,
  overrides: EntityRowOverrides<NewMoneyComparisonRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<MoneyComparisonRow> {
  return db.transaction(async (tx) => {
    const entity = overrides.entity ?? entityRef(await insertDonorEntity(tx));
    return firstRow(
      await tx
        .insert(moneyComparisons)
        .values(makeMoneyComparison({ ...overrides, entity }, ctx))
        .returning(),
      'money_comparisons',
    );
  });
}

/**
 * A federal `us-house` win benchmark of the fixture state ZZ over 2026 and 2024: five winners and
 * a median of $300,000 (T-money_win_benchmarks, D-943). A national row takes `state: null` and
 * `groupLevel: 'national'`.
 */
export function makeMoneyWinBenchmark(
  overrides: Partial<NewMoneyWinBenchmarkRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewMoneyWinBenchmarkRow {
  const scope = overrides.scope ?? 'federal';
  const officeTypeId = overrides.officeTypeId ?? 'us-house';
  const state = overrides.state === undefined ? 'ZZ' : overrides.state;
  const cycles = overrides.cycles ?? [FIXTURE_MONEY_CYCLE, FIXTURE_MONEY_CYCLE - 2];
  const sourceKey =
    overrides.sourceKey ??
    `${scope}|${officeTypeId}|${state ?? 'US'}|${String(cycles[0] ?? FIXTURE_MONEY_CYCLE)}`;
  return {
    level: 'federal',
    sample: 5,
    medianReceiptsCents: 30_000_000,
    groupLevel: state === null ? 'national' : 'state',
    checkedAt: ctx.now,
    ...overrides,
    scope,
    officeTypeId,
    state,
    cycles,
    id: overrides.id ?? civicId('money_win_benchmarks', sourceKey),
    sourceKey,
  };
}

/** Writes makeMoneyWinBenchmark; returns the stored row. */
export async function insertMoneyWinBenchmark(
  db: Db | Tx,
  overrides: Partial<NewMoneyWinBenchmarkRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<MoneyWinBenchmarkRow> {
  return firstRow(
    await db.insert(moneyWinBenchmarks).values(makeMoneyWinBenchmark(overrides, ctx)).returning(),
    'money_win_benchmarks',
  );
}

/** The columns a fixture seat campaign names itself: the office, the day of the race and who it was. */
type SeatCycleOverrides = Partial<NewMoneySeatCycleRow> &
  Pick<NewMoneySeatCycleRow, 'officeId' | 'electionDate' | 'finish'>;

/** A federal campaign of a decided race of a seat, by the candidate id given (T-money_seat_cycles). */
export async function insertMoneySeatCycle(
  db: Db | Tx,
  overrides: SeatCycleOverrides,
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<MoneySeatCycleRow> {
  const scope = overrides.scope ?? 'federal';
  const federal = scope === 'federal';
  const fecCandidateId = federal ? (overrides.fecCandidateId ?? 'H9ZZ00091') : null;
  const stateFilerId = federal ? null : (overrides.stateFilerId ?? 'FIXTURE-SEAT-1');
  const { officeId, electionDate } = overrides;
  const sourceKey =
    overrides.sourceKey ??
    `${scope}|${officeId}|${electionDate}|${fecCandidateId ?? stateFilerId ?? ''}`;
  return firstRow(
    await db
      .insert(moneySeatCycles)
      .values({
        cycle: Number(electionDate.slice(0, 4)),
        personId: null,
        filerKind: federal ? 'fec_candidate' : 'state_filer',
        totalReceiptsCents: 100_000_000,
        totalSpentCents: 90_000_000,
        through: null,
        sourceUrl: 'https://www.fec.gov/data/candidate/H9ZZ00091/',
        checkedAt: ctx.now,
        ...overrides,
        scope,
        fecCandidateId,
        stateFilerId,
        id: overrides.id ?? civicId('money_seat_cycles', sourceKey),
        sourceKey,
      })
      .returning(),
    'money_seat_cycles',
  );
}

// The dispute factories. Rows the API and the worker write take idAt(createdAt) when a
// `createdAt` is given, else newId(); `label_changes`, loaded from bundles, takes its civic id.

/** The money row key every fixture dispute names, between fixture committees. */
export const FIXTURE_DISPUTE_TARGET_KEY = 'fec:2026:C99999801:C99999901:direct';

/** A user-written row's id: the given one, else one ordered by its creation time, else a new id. */
function disputeRowId(id: string | undefined, createdAt: Date | undefined): string {
  return id ?? (createdAt === undefined ? newId() : idAt(createdAt));
}

/**
 * An open in-app report of a wrong value on a money row, citing the fixture committee's FEC page,
 * due in 7 days, with the note `Fixture record report <marker>` and every check, resolution and
 * decision column null. Without a `reporterId` the row names a new id; insertRecordReport then
 * creates that user.
 */
export function makeRecordReport(
  overrides: Partial<NewRecordReportRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewRecordReportRow {
  return {
    reporterId: newId(),
    channel: 'app',
    removalRequestId: null,
    targetType: 'money_row',
    targetId: newId(),
    personId: null,
    issueId: null,
    measureId: null,
    targetKey: FIXTURE_DISPUTE_TARGET_KEY,
    sourceUrl: `https://www.fec.gov/data/committee/${fixtureCommitteeId(1)}/?cycle=${String(FIXTURE_MONEY_CYCLE)}`,
    sourceHost: 'www.fec.gov',
    reason: 'wrong_value',
    // The marker is there in a test run alone: whoever writes a note of their own needs none.
    note: overrides.note === undefined ? `Fixture record report ${marker()}` : overrides.note,
    status: 'open',
    dueAt: shiftMs(ctx.now, 7 * DAY_MS),
    electionWindow: false,
    exportedAt: null,
    sourceCheck: null,
    sourceOfficialValue: null,
    sourceCheckedAt: null,
    resolution: null,
    decidedAt: null,
    decidedBy: null,
    decisionNote: null,
    ...overrides,
    id: disputeRowId(overrides.id, overrides.createdAt),
  };
}

/** Writes makeRecordReport, creating its reporter when none is given; returns the stored row. */
export async function insertRecordReport(
  db: Db,
  overrides: Partial<NewRecordReportRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<RecordReportRow> {
  const reporterId =
    overrides.reporterId === undefined ? (await insertUser(db, {}, ctx)).id : overrides.reporterId;
  return firstRow(
    await db
      .insert(recordReports)
      .values(makeRecordReport({ ...overrides, reporterId }, ctx))
      .returning(),
    'record_reports',
  );
}

/** An active hold placed by an admin's hand on the fixture money row, with no report or user. */
export function makeRecordHold(overrides: Partial<NewRecordHoldRow> = {}): NewRecordHoldRow {
  return {
    reportId: null,
    targetType: 'money_row',
    targetId: newId(),
    personId: null,
    issueId: null,
    measureId: null,
    targetKey: FIXTURE_DISPUTE_TARGET_KEY,
    status: 'active',
    placedBy: 'admin',
    placedByUser: null,
    releasedAt: null,
    releasedBy: null,
    releaseReason: null,
    ...overrides,
    id: disputeRowId(overrides.id, overrides.createdAt),
  };
}

/** Writes makeRecordHold(overrides) and returns the stored row. */
export async function insertRecordHold(
  db: Db | Tx,
  overrides: Partial<NewRecordHoldRow> = {},
): Promise<RecordHoldRow> {
  return firstRow(
    await db.insert(recordHolds).values(makeRecordHold(overrides)).returning(),
    'record_holds',
  );
}

/** An active override that withdraws the fixture money row, with no report, source or user. */
export function makeRecordOverride(
  overrides: Partial<NewRecordOverrideRow> = {},
): NewRecordOverrideRow {
  return {
    reportId: null,
    targetType: 'money_row',
    targetId: newId(),
    personId: null,
    issueId: null,
    measureId: null,
    targetKey: FIXTURE_DISPUTE_TARGET_KEY,
    action: 'withdraw',
    value: { target_type: 'money_row', action: 'withdraw' },
    sourceUrl: null,
    status: 'active',
    createdBy: null,
    exportedAt: null,
    retiredAt: null,
    retireReason: null,
    retiredByBundleId: null,
    withdrawnBy: null,
    ...overrides,
    id: disputeRowId(overrides.id, overrides.createdAt),
  };
}

/** Writes makeRecordOverride(overrides) and returns the stored row. */
export async function insertRecordOverride(
  db: Db | Tx,
  overrides: Partial<NewRecordOverrideRow> = {},
): Promise<RecordOverrideRow> {
  return firstRow(
    await db.insert(recordOverrides).values(makeRecordOverride(overrides)).returning(),
    'record_overrides',
  );
}

/**
 * Today's owner-reviewed display name `Fixture Display <seq>` of a committee, keyed
 * `entity_display_name|<entity key>|<today>|1`. Without an `entity` the row names a committee
 * made with makeDonorEntity.
 */
export function makeLabelChange(
  overrides: EntityRowOverrides<NewLabelChangeRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewLabelChangeRow {
  const { entity: given, ...columns } = overrides;
  const entity = given ?? makeEntityRefRow();
  const seq = nextSequence();
  const changedOn = columns.changedOn ?? utcDate(ctx.now);
  const subjectType = columns.subjectType ?? 'entity_display_name';
  const sourceKey = columns.sourceKey ?? `${subjectType}|${entity.sourceKey}|${changedOn}|1`;
  return {
    bundleKind: 'money',
    subjectKey: entity.sourceKey,
    measureId: null,
    entityId: entity.id,
    issueId: null,
    oldValue: null,
    newValue: { display_name: `Fixture Display ${String(seq)}` },
    reason: 'owner_review',
    reportId: null,
    ...columns,
    subjectType,
    changedOn,
    id: columns.id ?? civicId('label_changes', sourceKey),
    sourceKey,
  };
}

/** Writes makeLabelChange, creating its committee when none is given; returns the stored row. */
export async function insertLabelChange(
  db: Db | Tx,
  overrides: EntityRowOverrides<NewLabelChangeRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<LabelChangeRow> {
  return db.transaction(async (tx) => {
    const entity = overrides.entity ?? entityRef(await insertDonorEntity(tx));
    return firstRow(
      await tx
        .insert(labelChanges)
        .values(makeLabelChange({ ...overrides, entity }, ctx))
        .returning(),
      'label_changes',
    );
  });
}

/**
 * A go-live notice row of a new run for a body's clerk, with no address found: delivery
 * `no_address`, nothing sent. The body id has no foreign key.
 */
export function makeRecordNotice(overrides: Partial<NewRecordNoticeRow> = {}): NewRecordNoticeRow {
  return {
    runId: newId(),
    kind: 'body_go_live',
    bodyId: newId(),
    entityId: null,
    issueId: null,
    personId: null,
    addressee: 'clerk',
    delivery: 'no_address',
    contactRef: null,
    sentAt: null,
    failure: null,
    sentBy: null,
    ...overrides,
    id: disputeRowId(overrides.id, overrides.createdAt),
  };
}

/** Writes makeRecordNotice(overrides) and returns the stored row. */
export async function insertRecordNotice(
  db: Db | Tx,
  overrides: Partial<NewRecordNoticeRow> = {},
): Promise<RecordNoticeRow> {
  return firstRow(
    await db.insert(recordNotices).values(makeRecordNotice(overrides)).returning(),
    'record_notices',
  );
}

/** One report of a federal campaign committee, by the days it covers (T-money_reports). */
export async function insertMoneyReport(
  db: Db | Tx,
  overrides: Partial<NewMoneyReportRow> &
    Pick<NewMoneyReportRow, 'coverageFrom' | 'coverageThrough' | 'receiptsCents'>,
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<MoneyReportRow> {
  const fecCommitteeId = overrides.fecCommitteeId ?? 'C00000901';
  const sourceKey = overrides.sourceKey ?? `federal|${fecCommitteeId}|${overrides.coverageThrough}`;
  return firstRow(
    await db
      .insert(moneyReports)
      .values({
        scope: 'federal',
        cycle: 2026,
        filerKind: 'fec_committee',
        sourceUrl: `https://docquery.fec.gov/cgi-bin/forms/${fecCommitteeId}/1/`,
        checkedAt: ctx.now,
        ...overrides,
        fecCommitteeId,
        id: overrides.id ?? civicId('money_reports', sourceKey),
        sourceKey,
      })
      .returning(),
    'money_reports',
  );
}
