import type { Db } from '@citizenrun/db';
import type {
  DonorEntityRow,
  FinanceFilerLinkRow,
  MoneyPersonCycleRow,
  NewMoneyPersonCycleRow,
  NewMoneyReceiptRow,
} from '@citizenrun/db/records';
import {
  insertCandidacy,
  insertDonorEntity,
  insertElection,
  insertEntityLink,
  insertFinanceFilerLink,
  insertMoneyComparison,
  insertMoneyFiler,
  insertMoneyFiling,
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertMoneyScope,
  insertOffice,
  insertOfficeholder,
  insertPerson,
} from '@citizenrun/db/testing';
import type { EntityRef, PersonRef } from '@citizenrun/db/testing';
import { entityLinkKey, financeLinkKey, moneyRowKey } from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import { resetRecordContextCache } from '../../records/context.ts';

// Test fixtures: the rows behind the money worked examples, inserted with the funding factories.
// Officials' and committees' names are as the worked examples print them; no individual donor is
// named anywhere. Every FEC committee id (C990000nn), candidate id (H9ZZ000nn, S9ZZ000nn), file
// number (99000nn), report name, coverage date and total below is a fixture value, not a real one.

/** The period every worked example is in, and the date the spending files are loaded through. */
export const WORKED_CYCLE = 2026;
export const SPENDING_THROUGH = '2026-10-14';
export const FLAG_CACHE_ADVANCE_MS = 30_000;

/** A committee or organisation the fixtures name. */
export type FixtureCommittee = { fecId: string; name: string; type: string };

export const AIPAC_PAC: FixtureCommittee = { fecId: 'C99000001', name: 'AIPAC PAC', type: 'Q' };
export const NORPAC: FixtureCommittee = { fecId: 'C99000002', name: 'NORPAC', type: 'Q' };
export const UDP: FixtureCommittee = {
  fecId: 'C99000003',
  name: 'United Democracy Project',
  type: 'O',
};
export const JSTREETPAC: FixtureCommittee = { fecId: 'C99000004', name: 'JStreetPAC', type: 'Q' };

/** Rule M's earmarked bar, so a committee has a page (L-39). */
const MAJOR = {
  isMajor: true,
  majorChannel: 'earmarked',
  majorCycle: WORKED_CYCLE,
  majorAmountCents: 100_000_000,
} as const;
const SHA = 'a'.repeat(64);

/** Turns `funding_on` on as a test does: the row, the record context cache, and the flag helper's 30 seconds. */
export async function turnFundingOn(app: {
  deps: { db: Db; clock: { advance(ms: number): void } };
}): Promise<void> {
  await app.deps.db.execute(sql`update app_flags set enabled = true where key = 'funding_on'`);
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_ADVANCE_MS);
}

/** Turns `funding_on` off as a test does: the row, the record context cache, and the flag helper's 30 seconds. */
export async function turnFundingOff(app: {
  deps: { db: Db; clock: { advance(ms: number): void } };
}): Promise<void> {
  await app.deps.db.execute(sql`update app_flags set enabled = false where key = 'funding_on'`);
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_ADVANCE_MS);
}

/** The federal money scope: 2024 and 2026, 2026 current, spending loaded through SPENDING_THROUGH in 2026. */
export async function insertFederalScope(
  db: Db,
  spendingThrough: string | null = SPENDING_THROUGH,
) {
  return insertMoneyScope(db, {
    cycles: [2024, WORKED_CYCLE],
    currentCycle: WORKED_CYCLE,
    periods: [
      { cycle: 2024, summary_through: '2024-12-31', spending_through: '2024-12-31' },
      { cycle: WORKED_CYCLE, summary_through: '2026-09-30', spending_through: spendingThrough },
    ],
  });
}

function refOf(row: DonorEntityRow): EntityRef {
  return { id: row.id, sourceKey: row.sourceKey, fecCommitteeId: row.fecCommitteeId };
}

/** A giving committee; with `page` it is a rule-M committee with a page. */
export async function insertGiver(
  db: Db,
  committee: FixtureCommittee,
  options: { page?: boolean; designation?: string } = {},
): Promise<DonorEntityRow> {
  return insertDonorEntity(db, {
    fecCommitteeId: committee.fecId,
    nameAsFiled: committee.name.toUpperCase(),
    displayName: committee.name,
    displayNameOn: '2026-10-01',
    fecCommitteeType: committee.type,
    fecDesignation: options.designation ?? 'U',
    ...(options.page === false ? {} : MAJOR),
  });
}

/** A campaign committee and the finance link of a person to it in one period. */
export type CampaignFixture = {
  fecId: string;
  name: string;
  candidateId: string;
  group: string;
  designation?: 'P' | 'A';
};

/** The reviewed-by-source campaign link of a person to a committee in a period. */
export async function insertCampaignLink(
  db: Db,
  person: PersonRef,
  campaign: CampaignFixture,
  cycle: number = WORKED_CYCLE,
): Promise<FinanceFilerLinkRow> {
  return insertFinanceFilerLink(db, {
    person,
    cycle,
    filerKind: 'fec_committee',
    fecCandidateId: campaign.candidateId,
    fecCommitteeId: campaign.fecId,
    committeeName: campaign.name,
    fecCommitteeType: campaign.candidateId.startsWith('S') ? 'S' : 'H',
    fecDesignation: campaign.designation ?? 'P',
    linkKind: 'campaign',
    campaignGroup: campaign.group,
    sourceKey: financeLinkKey({ personKey: person.sourceKey, filerId: campaign.fecId, cycle }),
  });
}

/** The candidate-id link of a person in a period, through which spending naming the candidate is found. */
export async function insertCandidateLink(
  db: Db,
  person: PersonRef,
  candidateId: string,
  cycle: number = WORKED_CYCLE,
): Promise<FinanceFilerLinkRow> {
  return insertFinanceFilerLink(db, {
    person,
    cycle,
    fecCandidateId: candidateId,
    sourceKey: financeLinkKey({ personKey: person.sourceKey, filerId: candidateId, cycle }),
  });
}

/** A covered, reported person-cycle with two elections and totals that print no type breakdown. */
export async function insertCoveredCycle(
  db: Db,
  person: PersonRef,
  overrides: Partial<NewMoneyPersonCycleRow> = {},
): Promise<MoneyPersonCycleRow> {
  return insertMoneyPersonCycle(db, {
    person,
    coverage: 'covered',
    campaignReportFiled: true,
    electionsInCycle: 2,
    totalReceiptsCents: 400_000_000,
    committeeMoneyCents: 10_000_000,
    typeBreakdown: [{ fec_kind: 'pac_corporation', cents: 10_000_000 }],
    individualItemisedCents: 250_000_000,
    individualUnitemisedCents: 40_000_000,
    through: '2026-09-30',
    ...overrides,
  });
}

/** A filing a fixture row cites. */
export async function insertFiling(
  db: Db,
  fileNumber: number,
  filer: string,
  coverageThrough = '2026-09-30',
): Promise<void> {
  await insertMoneyFiling(db, {
    fileNumber,
    filerCommitteeId: filer,
    form: 'F3X',
    reportCode: 'Q3',
    reportName: 'Fixture report',
    // The period's first day: the odd year before the coverage end's year.
    coverageFrom: `${String(Number(coverageThrough.slice(0, 4)) - 1)}-01-01`,
    coverageThrough,
  });
}

/** A committee's own contribution to a campaign; with `cents` 0 and `voids` the void nets it to nothing. */
export async function insertDirect(
  db: Db,
  giver: DonorEntityRow,
  recipient: string,
  cents: number,
  options: {
    cycle?: number;
    files?: number[];
    voidsCents?: number;
    count?: number;
    recipientKind?: 'campaign' | 'leadership_pac' | 'jfc';
    overrides?: Partial<NewMoneyReceiptRow>;
  } = {},
) {
  const cycle = options.cycle ?? WORKED_CYCLE;
  const voids = options.voidsCents ?? 0;
  return insertMoneyReceipt(db, {
    entity: refOf(giver),
    cycle,
    channel: 'direct',
    recipientCommitteeId: recipient,
    recipientKind: options.recipientKind ?? 'campaign',
    amountNetCents: cents,
    grossCents: cents + voids,
    voidsCents: voids,
    count: options.count ?? 2,
    builtFrom: 'raw_filing',
    sourceFiles: options.files ?? [9_900_001],
    filerStatus: 'reconciled',
    through: '2026-09-30',
    sourceKey: moneyRowKey({
      form: 'federal_contribution',
      cycle,
      recipientCommitteeId: recipient,
      committeeId: giver.fecCommitteeId ?? '',
      channel: 'direct',
      jfcCommitteeId: null,
    }),
    ...options.overrides,
  });
}

/** Individuals' contributions earmarked through a conduit; `count` null when unreadable, `small` for a small group. */
export async function insertEarmarked(
  db: Db,
  conduit: DonorEntityRow,
  recipient: string,
  cents: number | null,
  count: number | null,
  options: {
    cycle?: number;
    files?: number[];
    small?: boolean;
    recipientKind?: 'campaign' | 'leadership_pac' | 'jfc';
  } = {},
) {
  const cycle = options.cycle ?? WORKED_CYCLE;
  const small = options.small === true;
  return insertMoneyReceipt(db, {
    entity: refOf(conduit),
    cycle,
    channel: 'earmarked_through',
    recipientCommitteeId: recipient,
    recipientKind: options.recipientKind ?? 'campaign',
    amountNetCents: small ? null : cents,
    grossCents: small ? null : cents,
    voidsCents: small ? null : 0,
    refundsCents: small ? null : 0,
    count: small ? null : count,
    countKind: !small && count !== null ? 'contributions' : 'none',
    smallGroup: small,
    builtFrom: 'raw_filing',
    earmarkText: true,
    sourceFiles: small ? null : (options.files ?? [9_900_002]),
    filerStatus: 'reconciled',
    through: '2026-09-30',
    sourceKey: moneyRowKey({
      form: 'federal_contribution',
      cycle,
      recipientCommitteeId: recipient,
      committeeId: conduit.fecCommitteeId ?? '',
      channel: 'earmarked_through',
      jfcCommitteeId: null,
    }),
  });
}

/** Independent spending naming a candidate in the 2026 primary. */
export async function insertSpending(
  db: Db,
  spender: DonorEntityRow,
  candidateId: string,
  channel: 'ie_support' | 'ie_oppose',
  cents: number,
  options: { cycle?: number; files?: number[]; election?: 'primary' | 'general' } = {},
) {
  const cycle = options.cycle ?? WORKED_CYCLE;
  const election = options.election ?? 'primary';
  return insertMoneyReceipt(db, {
    entity: refOf(spender),
    cycle,
    channel,
    recipientCommitteeId: null,
    recipientKind: null,
    candidateId,
    election,
    electionYear: cycle,
    amountNetCents: cents,
    grossCents: cents,
    count: null,
    countKind: 'none',
    builtFrom: 'ie_file',
    sourceFiles: options.files ?? [9_900_006],
    filerStatus: 'partial',
    through: '2026-10-14',
    sourceKey: moneyRowKey({
      form: 'federal_spending',
      cycle,
      candidateId,
      committeeId: spender.fecCommitteeId ?? '',
      channel,
      election,
    }),
  });
}

/** A person with a seat or a candidacy on a fixture office. */
export async function insertOfficial(
  db: Db,
  name: string,
  slug: string,
  options: { officeTypeId?: string; officeId?: string } = {},
) {
  const [first = 'Fixture', ...rest] = name.split(' ');
  const person = await insertPerson(db, {
    name,
    slug,
    firstName: first,
    lastName: rest.join(' ') || 'Person',
  });
  const officeId =
    options.officeId ??
    (await insertOffice(db, { officeTypeId: options.officeTypeId ?? 'us-house' })).id;
  return { person, ref: { id: person.id, sourceKey: person.sourceKey }, officeId };
}

/** A person with a covered 2026 period and one campaign committee, holding a new House seat. */
export async function insertFundedPerson(
  db: Db,
  input: {
    name: string;
    slug: string;
    campaign: CampaignFixture;
    officeTypeId?: string;
    officeId?: string;
    holder?: boolean;
    cycle?: Partial<NewMoneyPersonCycleRow>;
  },
) {
  const official = await insertOfficial(db, input.name, input.slug, {
    ...(input.officeTypeId === undefined ? {} : { officeTypeId: input.officeTypeId }),
    ...(input.officeId === undefined ? {} : { officeId: input.officeId }),
  });
  if (input.holder !== false) {
    await insertOfficeholder(db, { personId: official.person.id, officeId: official.officeId });
  }
  const link = await insertCampaignLink(db, official.ref, input.campaign);
  const cycle = await insertCoveredCycle(db, official.ref, input.cycle ?? {});
  return { ...official, link, cycle };
}

/** Every row behind the worked examples, and the people, committees and keys a test names. */
export async function insertWorkedExamples(db: Db) {
  await insertFederalScope(db);
  const aipac = await insertGiver(db, AIPAC_PAC);
  const norpac = await insertGiver(db, NORPAC);
  const udp = await insertGiver(db, UDP, { page: true });
  const jstreet = await insertGiver(db, JSTREETPAC);
  const aipacOrg = await insertDonorEntity(db, {
    kind: 'organisation',
    sourceKey: 'org:aipac',
    nameAsFiled: 'AIPAC',
  });
  for (const [fileNumber, filer, through] of [
    [9_900_001, AIPAC_PAC.fecId, '2026-09-30'],
    [9_900_002, AIPAC_PAC.fecId, '2026-09-30'],
    [9_900_003, NORPAC.fecId, '2026-09-30'],
    [9_900_004, AIPAC_PAC.fecId, '2026-09-30'],
    [9_900_005, AIPAC_PAC.fecId, '2024-12-31'],
    [9_900_006, UDP.fecId, '2026-09-30'],
    [9_900_007, JSTREETPAC.fecId, '2026-09-30'],
    [9_900_008, JSTREETPAC.fecId, '2026-09-30'],
    [9_900_009, AIPAC_PAC.fecId, '2026-09-30'],
  ] as const) {
    await insertFiling(db, fileNumber, filer, through);
  }
  for (const giver of [aipac, norpac, jstreet]) {
    await insertMoneyFiler(db, {
      entity: refOf(giver),
      line23Status: 'reconciled',
      itemisedFrom: 'raw',
      itemisedThrough: '2026-10-14',
      rawFilings: [],
      line23SummaryCents: 900_000_000,
      line23ItemisedCents: 900_000_000,
      line23SummaryThrough: '2026-09-30',
    });
  }
  await insertMoneyFiler(db, {
    entity: refOf(udp),
    line23Status: 'not_yet_due',
    spendStatus: 'partial',
    ieSummaryCents: 5_360_392_700,
    ieSummaryThrough: '2026-09-30',
    ieNoticeCents: 63_868_500,
    iePeriodicThrough: '2026-10-14',
    // Fewer than five itemised individual contributors: the database holds no such count.
    receiptsCents: 6_000_000_000,
    receiptsOrgsCents: 6_000_000_000,
  });

  // Josh Gottheimer: AIPAC PAC's own $10,000, $807,114 in 602 contributions earmarked through it,
  // and $28,240 earmarked through NORPAC with no count.
  const joshForJersey = {
    fecId: 'C99000011',
    name: 'Josh for Jersey',
    candidateId: 'H9ZZ00003',
    group: 'house',
  };
  const gottheimer = await insertFundedPerson(db, {
    name: 'Josh Gottheimer',
    slug: 'josh-gottheimer',
    campaign: joshForJersey,
    cycle: {
      totalReceiptsCents: 500_000_000,
      committeeMoneyCents: 50_000_000,
      typeBreakdown: [
        { fec_kind: 'pac_corporation', cents: 30_000_000 },
        { fec_kind: 'pac_trade', cents: 20_000_000 },
      ],
    },
  });
  const gottheimerDirect = await insertDirect(db, aipac, joshForJersey.fecId, 1_000_000);
  const gottheimerEarmarked = await insertEarmarked(
    db,
    aipac,
    joshForJersey.fecId,
    80_711_400,
    602,
  );
  const gottheimerNorpac = await insertEarmarked(db, norpac, joshForJersey.fecId, 2_824_000, null, {
    files: [9_900_003],
  });
  await insertMoneyComparison(db, {
    entity: refOf(aipac),
    campaignGroup: 'house',
    campaignsCount: 282,
    medianCents: 3_357_700,
  });

  // Susan Collins: AIPAC PAC's own $10,000 and $3,382,575 in 2,123 contributions earmarked
  // through it, beside the 2026 Senate median.
  const collinsForSenator = {
    fecId: 'C99000012',
    name: 'Collins for Senator',
    candidateId: 'S9ZZ00004',
    group: 'senate_2026',
  };
  const collins = await insertFundedPerson(db, {
    name: 'Susan Collins',
    slug: 'susan-collins',
    campaign: collinsForSenator,
    officeTypeId: 'us-senate',
    cycle: { seatClass: 2, seatUpInCycle: true, nextElectionYear: 2026 },
  });
  const collinsDirect = await insertDirect(db, aipac, collinsForSenator.fecId, 1_000_000, {
    files: [9_900_004],
  });
  const collinsEarmarked = await insertEarmarked(
    db,
    aipac,
    collinsForSenator.fecId,
    338_257_500,
    2_123,
    { files: [9_900_004] },
  );
  await insertMoneyComparison(db, {
    entity: refOf(aipac),
    campaignGroup: 'senate_2026',
    campaignsCount: 34,
    medianCents: 23_844_800,
  });

  // Jacky Rosen: the window holds 2023-24 and 2025-26; 2023-24 carries $1,812,565 in 1,449
  // contributions earmarked through AIPAC PAC.
  const rosenForNevada = {
    fecId: 'C99000013',
    name: 'Rosen for Nevada',
    candidateId: 'S9ZZ00005',
    group: 'senate_later',
  };
  const rosen = await insertFundedPerson(db, {
    name: 'Jacky Rosen',
    slug: 'jacky-rosen',
    campaign: rosenForNevada,
    officeTypeId: 'us-senate',
    cycle: { seatClass: 1, seatUpInCycle: false, nextElectionYear: 2030, windowFirstCycle: 2024 },
  });
  await insertCampaignLink(db, rosen.ref, { ...rosenForNevada, group: 'senate_2024' }, 2024);
  const rosen2024 = await insertCoveredCycle(db, rosen.ref, {
    cycle: 2024,
    windowFirstCycle: 2024,
    seatClass: 1,
    seatUpInCycle: true,
    nextElectionYear: 2024,
    through: '2024-12-31',
  });
  const rosenEarmarked = await insertEarmarked(
    db,
    aipac,
    rosenForNevada.fecId,
    181_256_500,
    1_449,
    {
      cycle: 2024,
      files: [9_900_005],
    },
  );

  // Thomas Massie and Ed Gallrein in the same 2026 primary: United Democracy Project spent
  // $3,576,966 opposing Massie and $579,316 supporting Gallrein.
  const ky4 = await insertOffice(db, { officeTypeId: 'us-house' });
  const primary = await insertElection(db, { officeId: ky4.id, kind: 'primary' });
  const massie = await insertFundedPerson(db, {
    name: 'Thomas Massie',
    slug: 'thomas-massie',
    officeId: ky4.id,
    campaign: {
      fecId: 'C99000017',
      name: 'FIXTURE MASSIE CAMPAIGN',
      candidateId: 'H9ZZ00001',
      group: 'house',
    },
    cycle: { role: 'both', electionId: primary.id, officeId: ky4.id },
  });
  await insertCandidacy(db, { personId: massie.person.id, electionId: primary.id });
  await insertCandidateLink(db, massie.ref, 'H9ZZ00001');
  const gallrein = await insertFundedPerson(db, {
    name: 'Ed Gallrein',
    slug: 'ed-gallrein',
    officeId: ky4.id,
    holder: false,
    campaign: {
      fecId: 'C99000018',
      name: 'FIXTURE GALLREIN CAMPAIGN',
      candidateId: 'H9ZZ00002',
      group: 'house',
    },
    cycle: { role: 'candidate', electionId: primary.id, officeId: ky4.id },
  });
  await insertCandidacy(db, { personId: gallrein.person.id, electionId: primary.id });
  await insertCandidateLink(db, gallrein.ref, 'H9ZZ00002');
  const massieOppose = await insertSpending(db, udp, 'H9ZZ00001', 'ie_oppose', 357_696_600);
  const gallreinSupport = await insertSpending(db, udp, 'H9ZZ00002', 'ie_support', 57_931_600);
  for (const channel of ['ie_oppose', 'ie_support'] as const) {
    await insertMoneyComparison(db, {
      entity: refOf(udp),
      channel,
      campaignGroup: 'all',
      campaignsCount: null,
      officeholdersHouse: 7,
      officeholdersSenate: 0,
      spenderTotalCents: 5_360_392_700,
      spenderCandidateCount: 12,
      spenderThrough: '2026-10-14',
    });
  }
  const udpFunder = await insertEntityLink(db, {
    from: refOf(udp),
    to: refOf(aipacOrg),
    linkType: 'funded_by',
    cycle: WORKED_CYCLE,
    amountCents: 3_000_000_000,
    shareBp: 2_660,
    sourceUrl: 'https://www.fec.gov/data/committee/C99000003/',
    sourceKey: entityLinkKey({
      fromEntityKey: udp.sourceKey,
      linkType: 'funded_by',
      toKey: aipacOrg.sourceKey,
      cycle: WORKED_CYCLE,
    }),
  });
  const udpOwnWords = await insertEntityLink(db, {
    from: refOf(udp),
    to: refOf(aipacOrg),
    linkType: 'own_words',
    quote: 'the AIPAC-backed super PAC',
    quoteUrl: 'https://aipac.example.test/statement',
    quoteReadOn: '2026-10-01',
    savedCopySha256: SHA,
    sourceUrl: 'https://aipac.example.test/statement',
    sourceKey: entityLinkKey({
      fromEntityKey: udp.sourceKey,
      linkType: 'own_words',
      toKey: aipacOrg.sourceKey,
      cycle: null,
    }),
  });

  // Aisha Wahab, a candidate: $32,379 in 80 contributions earmarked through JStreetPAC, beside its
  // House median of $16,463.
  const wahab = await insertFundedPerson(db, {
    name: 'Aisha Wahab',
    slug: 'aisha-wahab',
    holder: false,
    campaign: {
      fecId: 'C99000014',
      name: 'Dr. Aisha Wahab for Congress',
      candidateId: 'H9ZZ00006',
      group: 'house',
    },
    cycle: { role: 'candidate' },
  });
  const wahabEarmarked = await insertEarmarked(db, jstreet, 'C99000014', 3_237_900, 80, {
    files: [9_900_007],
  });
  await insertMoneyComparison(db, {
    entity: refOf(jstreet),
    campaignGroup: 'house',
    campaignsCount: 134,
    medianCents: 1_646_300,
  });

  // Bernie Sanders: $396 in six contributions earmarked through JStreetPAC, under $1,000.
  const sanders = await insertFundedPerson(db, {
    name: 'Bernie Sanders',
    slug: 'bernie-sanders',
    officeTypeId: 'us-senate',
    campaign: {
      fecId: 'C99000015',
      name: 'Friends of Bernie Sanders',
      candidateId: 'S9ZZ00007',
      group: 'senate_later',
    },
  });
  const sandersEarmarked = await insertEarmarked(db, jstreet, 'C99000015', 39_600, 6, {
    files: [9_900_008],
  });

  // A member whose 2024 checks AIPAC PAC voided: nothing net in 2025-26.
  const voided = await insertFundedPerson(db, {
    name: 'Fixture Member',
    slug: 'fixture-member',
    campaign: {
      fecId: 'C99000016',
      name: 'Fixture Member Committee',
      candidateId: 'H9ZZ00008',
      group: 'house',
    },
  });
  const voidedDirect = await insertDirect(db, aipac, 'C99000016', 0, {
    voidsCents: 500_000,
    files: [9_900_009],
  });

  return {
    committees: { aipac, norpac, udp, jstreet, aipacOrg },
    people: { gottheimer, collins, rosen, massie, gallrein, wahab, sanders, voided },
    offices: { ky4, primary },
    cycles: { rosen2024 },
    links: { udpFunder, udpOwnWords },
    rows: {
      gottheimerDirect,
      gottheimerEarmarked,
      gottheimerNorpac,
      collinsDirect,
      collinsEarmarked,
      rosenEarmarked,
      massieOppose,
      gallreinSupport,
      wahabEarmarked,
      sandersEarmarked,
      voidedDirect,
    },
  };
}

export type WorkedExamples = Awaited<ReturnType<typeof insertWorkedExamples>>;
