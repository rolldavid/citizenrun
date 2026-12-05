// Test fixtures: the money worked examples, as stored rows and their contexts. Officials' and
// committees' names are as the worked examples print them; no individual donor is named anywhere.
// Every FEC committee id (C990000nn), candidate id (H9ZZ000nn), file number (99000nn), row key,
// finance link key, report name and coverage date below is a fixture value, not a real one.
import type { FilingRef } from '../links.ts';
import type { MoneyRowInput, RowContext } from '../types.ts';

export type WorkedExample = {
  row: MoneyRowInput;
  ctx: RowContext;
  files: readonly FilingRef[];
  candidateFecId: string | null;
  itemisedThrough: string | null;
};

const AIPAC_PAC = { fecId: 'C99000001', name: 'AIPAC PAC', fecKind: 'Q' };
const NORPAC = { fecId: 'C99000002', name: 'NORPAC', fecKind: 'Q' };
const UDP = { fecId: 'C99000003', name: 'United Democracy Project', fecKind: 'O' };
const JSTREETPAC = { fecId: 'C99000004', name: 'JStreetPAC', fecKind: 'Q' };

const JOSH_FOR_JERSEY = { fecId: 'C99000011', name: 'Josh for Jersey' };
const COLLINS_FOR_SENATOR = { fecId: 'C99000012', name: 'Collins for Senator' };
const ROSEN_FOR_NEVADA = { fecId: 'C99000013', name: 'Rosen for Nevada' };
const WAHAB_FOR_CONGRESS = { fecId: 'C99000014', name: 'Dr. Aisha Wahab for Congress' };
const FRIENDS_OF_SANDERS = { fecId: 'C99000015', name: 'Friends of Bernie Sanders' };
const FIXTURE_MEMBER_COMMITTEE = { fecId: 'C99000016', name: 'Fixture Member Committee' };

function giver(c: { fecId: string; name: string; fecKind: string }): MoneyRowInput['committee'] {
  return {
    key: `fec:${c.fecId}`,
    fecId: c.fecId,
    name: c.name,
    nameAsFiled: c.name,
    fecKind: c.fecKind,
    designation: null,
    hasPage: true,
  };
}

function filing(
  fileNumber: number,
  filer: { fecId: string; name: string },
  coverageThrough: string,
): FilingRef {
  return {
    fileNumber,
    filerFecId: filer.fecId,
    filerName: filer.name,
    reportName: 'Fixture report',
    coverageFrom: '2025-01-01',
    coverageThrough,
  };
}

const BASE_ROW: MoneyRowInput = {
  key: 'fixture-row',
  entityKey: 'fec:C99000001',
  financeLinkKey: 'fixture-link',
  channel: 'direct',
  recipientKind: 'campaign',
  cycle: 2026,
  election: null,
  electionYear: null,
  committee: giver(AIPAC_PAC),
  recipientCommittee: JOSH_FOR_JERSEY,
  viaCommitteeName: null,
  candidateFecId: null,
  amountNetCents: null,
  count: null,
  countKind: 'none',
  smallGroup: false,
  voidsUnloadedCents: null,
  refundsCents: null,
  refundSource: null,
  builtFrom: 'raw_filing',
  sourceFiles: null,
  through: '2026-09-30',
  filerStatus: 'reconciled',
  electionsInCycle: 2,
};

const BASE_CTX: RowContext = {
  personName: 'Josh Gottheimer',
  isMulticandidate: true,
  campaignGroup: 'house',
  comparison: null,
  spender: null,
  bulkFiler: null,
  held: false,
};

function earmarked(
  key: string,
  conduit: { fecId: string; name: string; fecKind: string },
  recipient: { fecId: string; name: string },
  cycle: number,
  amountNetCents: number,
  count: number | null,
): MoneyRowInput {
  return {
    ...BASE_ROW,
    key,
    entityKey: `fec:${conduit.fecId}`,
    financeLinkKey: `fixture-link-${recipient.fecId}-${String(cycle)}`,
    channel: 'earmarked_through',
    cycle,
    committee: giver(conduit),
    recipientCommittee: recipient,
    amountNetCents,
    count,
    countKind: count === null ? 'none' : 'contributions',
    sourceFiles: [9_900_001],
  };
}

/** AIPAC PAC's own $10,000 to Josh for Jersey, 2025-26, beside the multicandidate limit. */
export const GOTTHEIMER_AIPAC_DIRECT: WorkedExample = {
  row: {
    ...BASE_ROW,
    key: 'fixture-row-gottheimer-aipac-direct',
    financeLinkKey: 'fixture-link-C99000011-2026',
    amountNetCents: 1_000_000,
    sourceFiles: [9_900_001],
  },
  ctx: BASE_CTX,
  files: [filing(9_900_001, AIPAC_PAC, '2026-09-30')],
  candidateFecId: null,
  itemisedThrough: '2026-10-14',
};

/** $807,114 in 602 contributions earmarked through AIPAC PAC, beside the House median of $33,577. */
export const GOTTHEIMER_AIPAC_EARMARKED: WorkedExample = {
  row: earmarked(
    'fixture-row-gottheimer-aipac-earmarked',
    AIPAC_PAC,
    JOSH_FOR_JERSEY,
    2026,
    80_711_400,
    602,
  ),
  ctx: { ...BASE_CTX, comparison: { campaigns: 282, medianCents: 3_357_700 } },
  files: [filing(9_900_002, AIPAC_PAC, '2026-09-30')],
  candidateFecId: null,
  itemisedThrough: '2026-10-14',
};

/** $28,240 earmarked through NORPAC with no count, in New Jersey's two 2026 elections. */
export const GOTTHEIMER_NORPAC_EARMARKED: WorkedExample = {
  row: earmarked(
    'fixture-row-gottheimer-norpac-earmarked',
    NORPAC,
    JOSH_FOR_JERSEY,
    2026,
    2_824_000,
    null,
  ),
  ctx: BASE_CTX,
  files: [filing(9_900_003, NORPAC, '2026-09-30')],
  candidateFecId: null,
  itemisedThrough: '2026-11-13',
};

/** $3,382,575 in 2,123 contributions earmarked through AIPAC PAC, beside the 2026 Senate median. */
export const COLLINS_AIPAC_EARMARKED: WorkedExample = {
  row: earmarked(
    'fixture-row-collins-aipac-earmarked',
    AIPAC_PAC,
    COLLINS_FOR_SENATOR,
    2026,
    338_257_500,
    2_123,
  ),
  ctx: {
    ...BASE_CTX,
    personName: 'Susan Collins',
    campaignGroup: 'senate_2026',
    comparison: { campaigns: 34, medianCents: 23_844_800 },
  },
  files: [filing(9_900_004, AIPAC_PAC, '2026-09-30')],
  candidateFecId: null,
  itemisedThrough: '2026-10-14',
};

/** 2023-24: $1,812,565 in 1,449 contributions earmarked through AIPAC PAC. */
export const ROSEN_AIPAC_EARMARKED_2024: WorkedExample = {
  row: earmarked(
    'fixture-row-rosen-aipac-earmarked-2024',
    AIPAC_PAC,
    ROSEN_FOR_NEVADA,
    2024,
    181_256_500,
    1_449,
  ),
  ctx: { ...BASE_CTX, personName: 'Jacky Rosen', campaignGroup: 'senate_2024' },
  files: [filing(9_900_005, AIPAC_PAC, '2024-12-31')],
  candidateFecId: null,
  itemisedThrough: '2024-12-31',
};

const UDP_SPENDER: NonNullable<RowContext['spender']> = {
  status: 'partial',
  totalCents: 5_360_392_700,
  candidateCount: 12,
  through: '2026-10-14',
  noticeCents: 63_868_500,
  noticesSince: '2026-10-14',
};

function udpSpending(
  key: string,
  channel: 'ie_support' | 'ie_oppose',
  amountNetCents: number,
  candidateFecId: string,
): MoneyRowInput {
  return {
    ...BASE_ROW,
    key,
    entityKey: `fec:${UDP.fecId}`,
    financeLinkKey: `fixture-link-${candidateFecId}-2026`,
    channel,
    recipientKind: null,
    election: 'primary',
    electionYear: 2026,
    committee: giver(UDP),
    recipientCommittee: null,
    candidateFecId,
    amountNetCents,
    builtFrom: 'ie_file',
    sourceFiles: [9_900_006],
    filerStatus: 'partial',
  };
}

/** United Democracy Project's $3,576,966 opposing Thomas Massie in the 2026 primary. */
export const MASSIE_UDP_OPPOSE: WorkedExample = {
  row: udpSpending('fixture-row-massie-udp-oppose', 'ie_oppose', 357_696_600, 'H9ZZ00001'),
  ctx: {
    ...BASE_CTX,
    personName: 'Thomas Massie',
    isMulticandidate: null,
    campaignGroup: null,
    spender: UDP_SPENDER,
  },
  files: [filing(9_900_006, UDP, '2026-09-30')],
  candidateFecId: 'H9ZZ00001',
  itemisedThrough: null,
};

/** United Democracy Project's $579,316 supporting Ed Gallrein in the same primary. */
export const GALLREIN_UDP_SUPPORT: WorkedExample = {
  row: udpSpending('fixture-row-gallrein-udp-support', 'ie_support', 57_931_600, 'H9ZZ00002'),
  ctx: {
    ...BASE_CTX,
    personName: 'Ed Gallrein',
    isMulticandidate: null,
    campaignGroup: null,
    spender: UDP_SPENDER,
  },
  files: [filing(9_900_006, UDP, '2026-09-30')],
  candidateFecId: 'H9ZZ00002',
  itemisedThrough: null,
};

/** $32,379 in 80 contributions earmarked through JStreetPAC, beside its House median of $16,463. */
export const WAHAB_JSTREETPAC_EARMARKED: WorkedExample = {
  row: earmarked(
    'fixture-row-wahab-jstreetpac-earmarked',
    JSTREETPAC,
    WAHAB_FOR_CONGRESS,
    2026,
    3_237_900,
    80,
  ),
  ctx: {
    ...BASE_CTX,
    personName: 'Aisha Wahab',
    comparison: { campaigns: 134, medianCents: 1_646_300 },
  },
  files: [filing(9_900_007, JSTREETPAC, '2026-09-30')],
  candidateFecId: null,
  itemisedThrough: '2026-10-14',
};

/** $396 in six contributions earmarked through JStreetPAC: listed as under $1,000, not a small group. */
export const SANDERS_JSTREETPAC_EARMARKED: WorkedExample = {
  row: earmarked(
    'fixture-row-sanders-jstreetpac-earmarked',
    JSTREETPAC,
    FRIENDS_OF_SANDERS,
    2026,
    39_600,
    6,
  ),
  ctx: { ...BASE_CTX, personName: 'Bernie Sanders', campaignGroup: 'senate_later' },
  files: [filing(9_900_008, JSTREETPAC, '2026-09-30')],
  candidateFecId: null,
  itemisedThrough: '2026-10-14',
};

/** A member whose 2024 checks AIPAC PAC voided, netted in 2023-24: nothing net in 2026, listed nowhere. */
export const VOIDED_MEMBER_AIPAC_DIRECT: WorkedExample = {
  row: {
    ...BASE_ROW,
    key: 'fixture-row-voided-member-aipac-direct',
    financeLinkKey: 'fixture-link-C99000016-2026',
    recipientCommittee: FIXTURE_MEMBER_COMMITTEE,
    amountNetCents: 0,
    sourceFiles: [9_900_009],
  },
  ctx: { ...BASE_CTX, personName: 'Fixture Member' },
  files: [filing(9_900_009, AIPAC_PAC, '2026-09-30')],
  candidateFecId: null,
  itemisedThrough: '2026-10-14',
};

export const WORKED_EXAMPLES = {
  GOTTHEIMER_AIPAC_DIRECT,
  GOTTHEIMER_AIPAC_EARMARKED,
  GOTTHEIMER_NORPAC_EARMARKED,
  COLLINS_AIPAC_EARMARKED,
  ROSEN_AIPAC_EARMARKED_2024,
  MASSIE_UDP_OPPOSE,
  GALLREIN_UDP_SUPPORT,
  WAHAB_JSTREETPAC_EARMARKED,
  SANDERS_JSTREETPAC_EARMARKED,
  VOIDED_MEMBER_AIPAC_DIRECT,
} as const satisfies Record<string, WorkedExample>;
