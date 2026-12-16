// Test fixtures: state rows, a Form 3L row, a state scope, source credits and platform totals. Every
// name, committee id (C999999nn), file number, host under example.test and amount below is a
// fixture value, not a real one. The Form 3L threshold table is invented test values, not the
// published thresholds (those are FORM3L_THRESHOLD_CENTS_BY_YEAR). No individual is named.
import type { SourceCredit } from '../state-agency.ts';
import type { FilingRef } from '../links.ts';
import type {
  Form3lFacts,
  MoneyRowInput,
  PlatformTotalInput,
  RowContext,
  StateScopeFacts,
} from '../types.ts';

export const FIXTURE_PERSON_NAME = 'Fixture Person';
export const FIXTURE_STATE_CAMPAIGN = 'Fixture State Campaign';

/** A state money row of scope ZZ; the reviewed donor name is the committee's name. */
function stateRow(
  key: string,
  name: string,
  channel: 'state_direct' | 'state_ie',
  amountNetCents: number,
  over: Partial<MoneyRowInput> = {},
): MoneyRowInput {
  const entityKey = `state:ZZ:${key}`;
  return {
    key: `fixture-${key}`,
    entityKey,
    financeLinkKey: 'fixture-state-link',
    channel,
    recipientKind: channel === 'state_ie' ? null : 'campaign',
    cycle: 2026,
    election: null,
    electionYear: null,
    committee: {
      key: entityKey,
      fecId: null,
      name,
      nameAsFiled: name.toUpperCase(),
      fecKind: null,
      designation: null,
      hasPage: false,
    },
    recipientCommittee:
      channel === 'state_ie' ? null : { fecId: 'ZZ-FIXTURE-1', name: FIXTURE_STATE_CAMPAIGN },
    viaCommitteeName: null,
    candidateFecId: null,
    amountNetCents,
    count: channel === 'state_direct' ? 1 : null,
    countKind: 'contributions',
    smallGroup: false,
    voidsUnloadedCents: null,
    refundsCents: null,
    refundSource: null,
    builtFrom: 'state_file',
    sourceFiles: null,
    through: '2026-06-30',
    filerStatus: 'complete',
    electionsInCycle: null,
    position: null,
    sourceUrl: null,
    ...over,
  };
}

/** A state contribution row from the floor, with a count of three. */
export const STATE_BUILDERS_ROW: MoneyRowInput = stateRow(
  'fixture-builders-association',
  'Fixture Builders Association',
  'state_direct',
  250_000,
  { count: 3, sourceUrl: 'https://cf.example.test/report/1001' },
);

/** A lower-case donor name, to prove the order ignores case. */
export const STATE_GUILD_ROW: MoneyRowInput = stateRow(
  'acme-fixture-guild',
  'acme fixture guild',
  'state_direct',
  120_000,
  { count: 1, sourceUrl: 'https://cf.example.test/report/1002' },
);

/** A state contribution row one cent under the floor. */
export const STATE_UNDER_FLOOR_ROW: MoneyRowInput = stateRow(
  'fixture-small-donor-group',
  'Fixture Small Donor Group',
  'state_direct',
  99_999,
  { count: 2, sourceUrl: 'https://cf.example.test/report/1004' },
);

/** A state spending row opposing the person. */
export const STATE_IE_ROW: MoneyRowInput = stateRow(
  'fixture-voters-council',
  'Fixture Voters Council',
  'state_ie',
  500_000,
  { position: 'oppose', sourceUrl: 'https://cf.example.test/report/1003' },
);

export const FORM3L_RECIPIENT_ID = 'C99999811';
export const FORM3L_BUNDLER_ID = 'C99999931';

/** The two Form 3L filings the bundled row sums, both the recipient's own. */
export const FORM3L_FILES: readonly FilingRef[] = [
  {
    fileNumber: 90_000_101,
    filerFecId: FORM3L_RECIPIENT_ID,
    filerName: 'Fixture Recipient Campaign',
    reportName: 'Fixture Form 3L',
    coverageFrom: '2025-01-01',
    coverageThrough: '2025-06-30',
  },
  {
    fileNumber: 90_000_102,
    filerFecId: FORM3L_RECIPIENT_ID,
    filerName: 'Fixture Recipient Campaign',
    reportName: 'Fixture Form 3L',
    coverageFrom: '2025-07-01',
    coverageThrough: '2026-06-30',
  },
];

/** A lobbyist PAC's bundled contributions to a campaign, from two Form 3L filings. */
export const BUNDLED_ROW: MoneyRowInput = {
  key: 'fixture-bundled-row',
  entityKey: `fec:${FORM3L_BUNDLER_ID}`,
  financeLinkKey: 'fixture-campaign-link',
  channel: 'bundled_3l',
  recipientKind: 'campaign',
  cycle: 2026,
  election: null,
  electionYear: null,
  committee: {
    key: `fec:${FORM3L_BUNDLER_ID}`,
    fecId: FORM3L_BUNDLER_ID,
    name: 'FIXTURE BUNDLER PAC',
    nameAsFiled: 'FIXTURE BUNDLER PAC',
    fecKind: 'Q',
    designation: 'B',
    hasPage: false,
  },
  recipientCommittee: { fecId: FORM3L_RECIPIENT_ID, name: 'Fixture Recipient Campaign' },
  viaCommitteeName: null,
  candidateFecId: null,
  amountNetCents: 3_000_000,
  count: null,
  countKind: 'none',
  smallGroup: false,
  voidsUnloadedCents: null,
  refundsCents: null,
  refundSource: null,
  builtFrom: 'raw_form3l',
  sourceFiles: [90_000_101, 90_000_102],
  through: '2026-06-30',
  filerStatus: 'reconciled',
  electionsInCycle: null,
};

/** Invented test values, not the published thresholds. */
export const FIXTURE_FORM3L_THRESHOLDS: Readonly<Record<number, number>> = {
  2025: 2_330_000,
  2026: 2_400_000,
};

/** form3lFacts of FORM3L_FILES under FIXTURE_FORM3L_THRESHOLDS. */
export const FIXTURE_FORM3L_FACTS: Form3lFacts = {
  periodFrom: '2025-01-01',
  periodTo: '2026-06-30',
  thresholdCents: 2_330_000,
};

/** The person-cycle window of the fixture state period. */
export const FIXTURE_STATE_WINDOW = { from: '2025-01-01', to: '2026-06-30' } as const;

/** A state scope with an exact host and a wildcard host. */
export const FIXTURE_STATE_SCOPE: StateScopeFacts = {
  officialHosts: ['cf.example.test', '*.ethics.example.test'],
  agency: 'Fixture State Ethics Agency',
};

export const FIXTURE_CREDITS: readonly SourceCredit[] = [
  { name: 'Fixture State Ethics Agency', url: 'https://cf.example.test/data/contributions.csv' },
  { name: 'Fixture Other Office', url: 'https://other.example.test/' },
];

/** The row context of a fixture state or Form 3L row: every fact its line needs. */
export const M16_ROW_CONTEXT: RowContext = {
  personName: FIXTURE_PERSON_NAME,
  isMulticandidate: null,
  campaignGroup: null,
  comparison: null,
  spender: null,
  bulkFiler: null,
  held: false,
  form3l: FIXTURE_FORM3L_FACTS,
  stateWindow: FIXTURE_STATE_WINDOW,
};

/** Every listed fixture row: the three state rows from the floor and the Form 3L row. */
export const M16_LISTED_ROWS: readonly MoneyRowInput[] = [
  STATE_BUILDERS_ROW,
  STATE_GUILD_ROW,
  STATE_IE_ROW,
  BUNDLED_ROW,
];

/** Two platform totals of one person-cycle, in entity-key order. */
export const PLATFORM_TOTALS_FIXTURE: PlatformTotalInput[] = [
  {
    entityKey: 'fec:C99999951',
    displayName: 'Fixture Platform One',
    nameAsFiled: 'FIXTURE PLATFORM ONE',
    amountCents: 1_250_000,
    contributionCount: 12,
  },
  {
    entityKey: 'fec:C99999952',
    displayName: null,
    nameAsFiled: 'FIXTURE PLATFORM TWO',
    amountCents: 300_000,
    contributionCount: 5,
  },
];
