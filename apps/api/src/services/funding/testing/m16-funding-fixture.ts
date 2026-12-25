import type { Db } from '@citizenrun/db';
import type { DonorEntityRow, NewMoneyPersonCycleRow } from '@citizenrun/db/records';
import {
  insertCandidacy,
  insertDonorEntity,
  insertElection,
  insertFinanceFilerLink,
  insertJurisdiction,
  insertMoneyFiler,
  insertMoneyFiling,
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertMoneyScope,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRecordBody,
} from '@citizenrun/db/testing';
import type { PersonRef } from '@citizenrun/db/testing';
import { SOURCE_CREDITS } from '@citizenrun/shared';
import { financeLinkKey, moneyRowKey } from '@citizenrun/shared/funding';
import type { SourceCredit } from '@citizenrun/shared/funding';
import { sql } from 'drizzle-orm';
import { insertFederalScope, insertFundedPerson } from './worked-examples.ts';

// Test fixtures: state money scopes, state rows, a Form 3L row, platform totals and lobbying
// registrants, inserted with the funding factories. Every person is named "Fixture ..."; every
// state filer id (FIXTURE-..), FEC committee id (C999999nn), candidate id (H9ZZ9....), file number
// (900001nn), amount and date is a fixture value. The WA and LA scopes carry their agencies' real
// hosts, read from SOURCE_CREDITS, because the agency's name is read from those credits; LA is
// used because only a Louisiana scope may hold a name-matched link. No individual is named.

export type FixturePerson = { id: string; key: string; slug: string };

export type M16FundingFixture = {
  waLegislator: FixturePerson;
  laLegislator: FixturePerson;
  federalAndWa: FixturePerson;
  memberF: FixturePerson;
  waOfficeId: string;
  laOfficeId: string;
  zzOfficeId: string;
  race: { electionId: string; candidateA: FixturePerson; candidateB: FixturePerson };
  bundlerKey: 'fec:C99999931';
  recipientFecId: 'C99999811';
  registrantFecId: 'C99999941';
  unreadRegistrantFecId: 'C99999943';
  plainCommitteeFecId: 'C99999942';
  waAgency: string;
  laAgency: string;
  credits: readonly SourceCredit[];
  /** Row and link keys a test names. */
  keys: {
    waBuilders: string;
    waGuild: string;
    waSmall: string;
    waCouncil: string;
    waLink: string;
    laRow: string;
    laLink: string;
    zzGuildA: string;
    zzGuildB: string;
    bundled: string;
  };
  /** The donor entities of the ZZ race. */
  zzGuild: DonorEntityRow;
  zzBuilders: DonorEntityRow;
};

const WA_AGENCY = 'Washington State Public Disclosure Commission';
const LA_AGENCY = 'Louisiana Board of Ethics';
const FIXTURE_CREDITS: readonly SourceCredit[] = [
  { name: 'Fixture State Ethics Agency', url: 'https://cf.example.test/data.csv' },
];
const REVIEWED_ON = '2026-10-01';
const RULE_M = {
  isMajor: true,
  majorChannel: 'earmarked',
  majorCycle: 2026,
  majorAmountCents: 100_000_000,
} as const;

/** The host of the credit a publisher's datasets are under; throws when the publisher is missing. */
function publisherHost(name: string): string {
  const credit = SOURCE_CREDITS.find((c) => c.name === name && c.url !== null);
  if (credit?.url == null) {
    throw new Error(`SOURCE_CREDITS names no dataset of ${name}`);
  }
  return new URL(credit.url).hostname.toLowerCase();
}

function fixturePerson(row: { id: string; sourceKey: string; slug: string }): FixturePerson {
  return { id: row.id, key: row.sourceKey, slug: row.slug };
}

function refOf(p: FixturePerson): PersonRef {
  return { id: p.id, sourceKey: p.key };
}

export async function stateDonor(
  db: Db,
  state: string,
  slug: string,
  name: string,
): Promise<DonorEntityRow> {
  return insertDonorEntity(db, {
    sourceKey: `state:${state}:${slug}`,
    kind: 'organisation',
    entityType: 'state_donor',
    scope: state,
    nameAsFiled: name.toUpperCase(),
    displayName: name,
    displayNameOn: REVIEWED_ON,
  });
}

export async function stateLink(
  db: Db,
  person: FixturePerson,
  input: { state: string; filerId: string; name: string; cycle: number; method?: string },
): Promise<string> {
  const method = input.method ?? 'state_rule';
  const link = await insertFinanceFilerLink(db, {
    person: refOf(person),
    scope: input.state,
    cycle: input.cycle,
    filerKind: 'state_filer',
    fecCandidateId: null,
    stateFilerId: input.filerId,
    committeeName: input.name,
    linkKind: 'campaign',
    method,
    reviewedOn: method === 'name_match' ? null : REVIEWED_ON,
    sourceKey: financeLinkKey({
      personKey: person.key,
      filerId: `${input.state}:${input.filerId}`,
      cycle: input.cycle,
    }),
  });
  return link.sourceKey;
}

/** One state row of a scope, found through the state filer id of a link. */
export async function stateRow(
  db: Db,
  input: {
    state: string;
    cycle: number;
    filerId: string;
    entity: DonorEntityRow;
    channel: 'state_direct' | 'state_ie';
    cents: number;
    count: number | null;
    url: string;
    position?: 'support' | 'oppose';
    matchedByName?: boolean;
  },
): Promise<string> {
  const position = input.channel === 'state_ie' ? (input.position ?? 'oppose') : null;
  const sourceKey = moneyRowKey({
    form: 'state',
    state: input.state,
    cycle: input.cycle,
    stateFilerId: input.filerId,
    entityKey: input.entity.sourceKey,
    channel: input.channel,
    position,
  });
  await insertMoneyReceipt(db, {
    entity: {
      id: input.entity.id,
      sourceKey: input.entity.sourceKey,
      fecCommitteeId: null,
    },
    sourceKey,
    scope: input.state,
    cycle: input.cycle,
    channel: input.channel,
    committeeId: null,
    recipientCommitteeId: null,
    stateFilerId: input.filerId,
    recipientKind: input.channel === 'state_direct' ? 'campaign' : null,
    position,
    electionYear: input.channel === 'state_ie' ? input.cycle : null,
    amountNetCents: input.cents,
    grossCents: input.cents,
    voidsCents: 0,
    refundsCents: 0,
    count: input.count,
    countKind: input.count === null ? 'none' : 'contributions',
    builtFrom: 'state_file',
    sourceFiles: null,
    sourceUrl: input.url,
    matchedByName: input.matchedByName ?? false,
    filerStatus: 'complete',
    through: '2026-06-30',
  });
  return sourceKey;
}

/** A covered state person-cycle with the state run's columns (no candidate id, ids checked). */
async function statePersonCycle(
  db: Db,
  person: FixturePerson,
  overrides: Partial<NewMoneyPersonCycleRow> & { scope: string; cycle: number },
): Promise<void> {
  await insertMoneyPersonCycle(db, {
    person: refOf(person),
    coverage: 'covered',
    campaignReportFiled: true,
    candidateIdsChecked: true,
    windowFirstCycle: overrides.cycle,
    through: overrides.windowTo ?? null,
    ...overrides,
  });
}

async function stateScope(
  db: Db,
  input: {
    state: string;
    windowRule: string;
    host: string;
    siteUrl: string;
    cycles: number[];
    asFiled: boolean;
    periods: Array<{ cycle: number; summary_through: string | null }>;
  },
): Promise<void> {
  await insertMoneyScope(db, {
    scope: input.state,
    windowRule: input.windowRule,
    ruleM: null,
    topicLinesLive: false,
    topicsMatchedOn: null,
    officialHosts: [input.host],
    stateSiteUrl: input.siteUrl,
    totalsAsFiled: input.asFiled,
    cycles: input.cycles,
    currentCycle: Math.max(...input.cycles),
    periods: input.periods.map((p) => ({ ...p, spending_through: null })),
  });
}

async function seatedPerson(
  db: Db,
  name: string,
  slug: string,
  officeId: string,
): Promise<FixturePerson> {
  const [first = 'Fixture', ...rest] = name.split(' ');
  const row = await insertPerson(db, { name, slug, firstName: first, lastName: rest.join(' ') });
  await insertOfficeholder(db, { personId: row.id, officeId });
  return fixturePerson(row);
}

/**
 * Inserts the state, Form 3L, platform and registrant fixture rows. The federal scope of the worked
 * examples is inserted when no test has inserted it yet.
 */
export async function insertM16FundingFixture(db: Db): Promise<M16FundingFixture> {
  const [federal] = await db.execute<{ found: boolean }>(
    sql`select exists (select 1 from money_scopes where scope = 'federal') as found`,
    'objects',
  );
  if (federal?.found !== true) {
    await insertFederalScope(db);
  }
  const waHost = publisherHost(WA_AGENCY);
  const laHost = publisherHost(LA_AGENCY);

  // Scopes.
  await stateScope(db, {
    state: 'WA',
    windowRule: 'latest_campaign',
    host: waHost,
    siteUrl: `https://${waHost}/`,
    cycles: [2025, 2026],
    asFiled: false,
    periods: [
      { cycle: 2025, summary_through: '2024-12-31' },
      { cycle: 2026, summary_through: '2026-06-30' },
    ],
  });
  await stateScope(db, {
    state: 'LA',
    windowRule: 'election_cycle_by_chamber',
    host: laHost,
    siteUrl: `https://${laHost}/`,
    cycles: [2024],
    asFiled: true,
    periods: [{ cycle: 2024, summary_through: '2024-12-31' }],
  });
  await stateScope(db, {
    state: 'ZZ',
    windowRule: 'two_year_dated',
    host: 'cf.example.test',
    siteUrl: 'https://cf.example.test/search',
    cycles: [2024],
    asFiled: false,
    periods: [{ cycle: 2024, summary_through: '2024-12-31' }],
  });

  // Offices and the bodies that give the WA legislator and the ZZ race a Record section.
  const wa = await insertJurisdiction(db, { state: 'WA', kind: 'state', name: 'Fixture WA' });
  const la = await insertJurisdiction(db, { state: 'LA', kind: 'state', name: 'Fixture LA' });
  const zz = await insertJurisdiction(db, { state: 'ZZ', kind: 'state', name: 'Fixture ZZ' });
  const waOffice = await insertOffice(db, { jurisdictionId: wa.id, officeTypeId: 'state-house' });
  const laOffice = await insertOffice(db, { jurisdictionId: la.id, officeTypeId: 'state-house' });
  const zzOffice = await insertOffice(db, { jurisdictionId: zz.id, officeTypeId: 'state-house' });
  for (const [state, key] of [
    ['WA', 'wa-house'],
    ['ZZ', 'zz-house'],
  ] as const) {
    await insertRecordBody(db, {
      tier: 'state',
      scope: state,
      state,
      officeTypeIds: ['state-house'],
      sourceKey: key,
      coverage: 'votes',
      stage: 'listed',
      listedOn: '2026-06-01',
      asOf: '2026-11-01',
    });
  }
  await db.execute(
    sql`insert into record_scope_rules (scope, lists) values ('ZZ', 'on')
        on conflict (scope) do update set lists = 'on'`,
  );

  // The WA legislator: two state donors' contributions, one under the floor, and spending.
  const waLegislator = await seatedPerson(
    db,
    'Fixture WA Legislator',
    'fixture-wa-legislator',
    waOffice.id,
  );
  const waLink = await stateLink(db, waLegislator, {
    state: 'WA',
    filerId: 'FIXTURE-WA-1',
    name: 'Fixture WA Campaign',
    cycle: 2026,
  });
  const builders = await stateDonor(
    db,
    'WA',
    'fixture-builders-association',
    'Fixture Builders Association',
  );
  const guild = await stateDonor(db, 'WA', 'acme-fixture-guild', 'acme fixture guild');
  const small = await stateDonor(db, 'WA', 'fixture-small-donor', 'Fixture Small Donor');
  const council = await stateDonor(db, 'WA', 'fixture-voters-council', 'Fixture Voters Council');
  const waRow = (entity: DonorEntityRow, n: number) => ({
    state: 'WA',
    cycle: 2026,
    filerId: 'FIXTURE-WA-1',
    entity,
    url: `https://${waHost}/fixture-report/${String(n)}`,
  });
  const waBuilders = await stateRow(db, {
    ...waRow(builders, 1),
    channel: 'state_direct',
    cents: 250_000,
    count: 3,
  });
  const waGuild = await stateRow(db, {
    ...waRow(guild, 2),
    channel: 'state_direct',
    cents: 120_000,
    count: 1,
  });
  const waSmall = await stateRow(db, {
    ...waRow(small, 3),
    channel: 'state_direct',
    cents: 99_999,
    count: 1,
  });
  const waCouncil = await stateRow(db, {
    ...waRow(council, 4),
    channel: 'state_ie',
    cents: 1_500_000,
    count: null,
    position: 'oppose',
  });
  await statePersonCycle(db, waLegislator, {
    scope: 'WA',
    cycle: 2025,
    officeId: waOffice.id,
    windowFirstCycle: 2025,
    windowFrom: '2023-07-01',
    windowTo: '2024-12-31',
  });
  await statePersonCycle(db, waLegislator, {
    scope: 'WA',
    cycle: 2026,
    officeId: waOffice.id,
    windowFirstCycle: 2025,
    windowFrom: '2025-01-01',
    windowTo: '2026-06-30',
    totalReceiptsCents: 1_000_000,
    committeeMoneyCents: 600_000,
    typeBreakdown: [{ fec_kind: 'party', cents: 100_000 }],
    individualItemisedCents: 300_000,
  });

  // The LA legislator: a name-matched link, a row marked so, and a state that files no party category.
  const laLegislator = await seatedPerson(
    db,
    'Fixture LA Legislator',
    'fixture-la-legislator',
    laOffice.id,
  );
  const laLink = await stateLink(db, laLegislator, {
    state: 'LA',
    filerId: 'FIXTURE-LA-1',
    name: 'Fixture LA Campaign',
    cycle: 2024,
    method: 'name_match',
  });
  const laDonor = await stateDonor(db, 'LA', 'fixture-la-builders', 'Fixture LA Builders');
  const laRow = await stateRow(db, {
    state: 'LA',
    cycle: 2024,
    filerId: 'FIXTURE-LA-1',
    entity: laDonor,
    channel: 'state_direct',
    cents: 200_000,
    count: 2,
    url: `https://${laHost}/fixture-report/1`,
    matchedByName: true,
  });
  await statePersonCycle(db, laLegislator, {
    scope: 'LA',
    cycle: 2024,
    officeId: laOffice.id,
    windowFrom: '2021-01-01',
    windowTo: '2024-12-31',
    totalReceiptsCents: 800_000,
    committeeMoneyCents: 500_000,
    typeBreakdown: null,
    individualItemisedCents: 250_000,
  });

  // A House member with federal rows and a WA scope.
  const both = await insertFundedPerson(db, {
    name: 'Fixture Both Scopes',
    slug: 'fixture-both-scopes',
    campaign: {
      fecId: 'C99999821',
      name: 'FIXTURE BOTH CAMPAIGN',
      candidateId: 'H9ZZ99821',
      group: 'house',
    },
  });
  const federalAndWa = fixturePerson(both.person);
  await stateLink(db, federalAndWa, {
    state: 'WA',
    filerId: 'FIXTURE-WA-2',
    name: 'Fixture WA Campaign Two',
    cycle: 2026,
  });
  await statePersonCycle(db, federalAndWa, {
    scope: 'WA',
    cycle: 2026,
    officeId: waOffice.id,
    windowFrom: '2025-01-01',
    windowTo: '2026-06-30',
  });

  // The ZZ race: two filed candidates with the same rows, one of them seated.
  const election = await insertElection(db, { officeId: zzOffice.id });
  const candidateA = await seatedPerson(
    db,
    'Fixture Candidate A',
    'fixture-candidate-a',
    zzOffice.id,
  );
  const candidateBRow = await insertPerson(db, {
    name: 'Fixture Candidate B',
    slug: 'fixture-candidate-b',
    firstName: 'Fixture',
    lastName: 'Candidate B',
  });
  const candidateB = fixturePerson(candidateBRow);
  const zzBuilders = await stateDonor(db, 'ZZ', 'fixture-zz-builders', 'Fixture ZZ Builders');
  const zzGuild = await stateDonor(db, 'ZZ', 'fixture-zz-guild', 'Fixture ZZ Guild');
  const zzGuildKeys: string[] = [];
  let report = 0;
  for (const [candidate, filerId] of [
    [candidateA, 'FIXTURE-ZZ-A'],
    [candidateB, 'FIXTURE-ZZ-B'],
  ] as const) {
    await insertCandidacy(db, { personId: candidate.id, electionId: election.id });
    await stateLink(db, candidate, {
      state: 'ZZ',
      filerId,
      name: `Fixture ZZ Campaign ${filerId.slice(-1)}`,
      cycle: 2024,
    });
    for (const [entity, cents, count] of [
      [zzBuilders, 150_000, 2],
      [zzGuild, 110_000, 1],
    ] as const) {
      report += 1;
      const key = await stateRow(db, {
        state: 'ZZ',
        cycle: 2024,
        filerId,
        entity,
        channel: 'state_direct',
        cents,
        count,
        url: `https://cf.example.test/fixture-report/${String(report)}`,
      });
      if (entity === zzGuild) {
        zzGuildKeys.push(key);
      }
    }
    await statePersonCycle(db, candidate, {
      scope: 'ZZ',
      cycle: 2024,
      officeId: zzOffice.id,
      electionId: election.id,
      role: 'candidate',
      windowFrom: '2023-01-01',
      windowTo: '2024-12-31',
      totalReceiptsCents: 500_000,
      committeeMoneyCents: 300_000,
      typeBreakdown: [{ fec_kind: 'party', cents: 50_000 }],
      individualItemisedCents: 150_000,
    });
  }

  // Member F: a Form 3L row with its two filings, the lobbyists' columns and two platform totals.
  for (const [fecId, name, display] of [
    ['C99999951', 'FIXTURE PLATFORM ONE', 'Fixture Platform One'],
    ['C99999952', 'FIXTURE PLATFORM TWO', null],
  ] as const) {
    await insertDonorEntity(db, {
      fecCommitteeId: fecId,
      nameAsFiled: name,
      displayName: display,
      displayNameOn: display === null ? null : REVIEWED_ON,
      fecCommitteeType: 'W',
      isPlatform: true,
      platformBasis: 'recipient_count',
      isMajor: false,
    });
  }
  const memberFRow = await insertFundedPerson(db, {
    name: 'Fixture Member F',
    slug: 'fixture-member-f',
    campaign: {
      fecId: 'C99999811',
      name: 'FIXTURE MEMBER F CAMPAIGN',
      candidateId: 'H9ZZ99811',
      group: 'house',
    },
    cycle: {
      form3lLobbyistCount: 7,
      form3lLobbyistCents: 4_200_000,
      platformTotals: [
        { entity_key: 'fec:C99999951', amount_cents: 1_250_000, contribution_count: 12 },
        { entity_key: 'fec:C99999952', amount_cents: 300_000, contribution_count: 5 },
      ],
    },
  });
  const bundler = await insertDonorEntity(db, {
    fecCommitteeId: 'C99999931',
    nameAsFiled: 'FIXTURE BUNDLER PAC',
    fecCommitteeType: 'Q',
    fecDesignation: 'U',
  });
  await insertMoneyFiler(db, {
    entity: { id: bundler.id, sourceKey: bundler.sourceKey, fecCommitteeId: 'C99999931' },
    line23Status: 'complete',
    itemisedFrom: 'bulk',
  });
  for (const [fileNumber, from, through] of [
    [90000101, '2025-01-01', '2025-06-30'],
    [90000102, '2025-07-01', '2026-06-30'],
  ] as const) {
    await insertMoneyFiling(db, {
      fileNumber,
      filerCommitteeId: 'C99999811',
      form: 'F3L',
      reportCode: 'MY',
      reportName: 'Fixture Form 3L',
      coverageFrom: from,
      coverageThrough: through,
    });
  }
  const bundled = moneyRowKey({
    form: 'federal_contribution',
    cycle: 2026,
    recipientCommitteeId: 'C99999811',
    committeeId: 'C99999931',
    channel: 'bundled_3l',
    jfcCommitteeId: null,
  });
  await insertMoneyReceipt(db, {
    entity: { id: bundler.id, sourceKey: bundler.sourceKey, fecCommitteeId: 'C99999931' },
    sourceKey: bundled,
    cycle: 2026,
    channel: 'bundled_3l',
    committeeId: 'C99999931',
    recipientCommitteeId: 'C99999811',
    recipientKind: 'campaign',
    amountNetCents: 3_000_000,
    grossCents: 3_000_000,
    count: null,
    countKind: 'none',
    builtFrom: 'raw_form3l',
    sourceFiles: [90000101, 90000102],
    sourceUrl: 'https://www.fec.gov/data/committee/C99999811/',
    through: '2026-06-30',
  });

  // Lobbying registrants (D-582 item 7): one with issue codes, one whose codes are not read, one none.
  for (const [fecId, name, registrant] of [
    [
      'C99999941',
      'FIXTURE REGISTRANT PAC',
      { ids: ['400100'], name: 'Fixture Registrant Group', codes: ['DEF', 'FOR'] },
    ],
    [
      'C99999943',
      'FIXTURE UNREAD REGISTRANT PAC',
      { ids: ['400101'], name: 'Fixture Registrant Unread', codes: null },
    ],
    ['C99999942', 'FIXTURE PLAIN PAC', null],
  ] as const) {
    await insertDonorEntity(db, {
      fecCommitteeId: fecId,
      nameAsFiled: name,
      fecCommitteeType: 'Q',
      fecDesignation: 'U',
      ...RULE_M,
      ldaRegistrantIds: registrant === null ? null : [...registrant.ids],
      ldaRegistrantName: registrant?.name ?? null,
      ldaIssueCodes: registrant?.codes == null ? null : [...registrant.codes],
    });
  }

  return {
    waLegislator,
    laLegislator,
    federalAndWa,
    memberF: fixturePerson(memberFRow.person),
    waOfficeId: waOffice.id,
    laOfficeId: laOffice.id,
    zzOfficeId: zzOffice.id,
    race: { electionId: election.id, candidateA, candidateB },
    bundlerKey: 'fec:C99999931',
    recipientFecId: 'C99999811',
    registrantFecId: 'C99999941',
    unreadRegistrantFecId: 'C99999943',
    plainCommitteeFecId: 'C99999942',
    waAgency: WA_AGENCY,
    laAgency: LA_AGENCY,
    credits: FIXTURE_CREDITS,
    keys: {
      waBuilders,
      waGuild,
      waSmall,
      waCouncil,
      waLink,
      laRow,
      laLink,
      zzGuildA: zzGuildKeys[0] ?? '',
      zzGuildB: zzGuildKeys[1] ?? '',
      bundled,
    },
    zzGuild,
    zzBuilders,
  };
}
