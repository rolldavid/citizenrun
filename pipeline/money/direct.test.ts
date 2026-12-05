import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isEarmarkText } from '@citizenrun/shared/funding';
import { BMoneyReceiptSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { parseCents } from './amounts.ts';
import { buildDirectRows } from './direct.ts';
import type { DirectInputs, Line23Status, LinkIndex } from './direct.ts';
import { parseFecDate } from './period.ts';
import { CclRowSchema, CmRowSchema, CommitteeTxnRowSchema } from './types.ts';
import type { CclRow, CmRow, CommitteeTxnRow } from './types.ts';

// Saved FEC bulk excerpts under __fixtures__/direct (each with its sidecar) and hand-made rows of
// fixture committees (ids C990000nn, which no FEC committee holds).

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'direct');
const NOW = '2026-12-04T12:00:00.000Z';

const OTH = [
  'CMTE_ID',
  'AMNDT_IND',
  'RPT_TP',
  'TRANSACTION_PGI',
  'IMAGE_NUM',
  'TRANSACTION_TP',
  'ENTITY_TP',
  'NAME',
  'CITY',
  'STATE',
  'ZIP_CODE',
  'EMPLOYER',
  'OCCUPATION',
  'TRANSACTION_DT',
  'TRANSACTION_AMT',
  'OTHER_ID',
  'TRAN_ID',
  'FILE_NUM',
  'MEMO_CD',
  'MEMO_TEXT',
  'SUB_ID',
];
const PAS2 = [...OTH.slice(0, 16), 'CAND_ID', ...OTH.slice(16)];
const CM = [
  'CMTE_ID',
  'CMTE_NM',
  'TRES_NM',
  'CMTE_ST1',
  'CMTE_ST2',
  'CMTE_CITY',
  'CMTE_ST',
  'CMTE_ZIP',
  'CMTE_DSGN',
  'CMTE_TP',
  'CMTE_PTY_AFFILIATION',
  'CMTE_FILING_FREQ',
  'ORG_TP',
  'CONNECTED_ORG_NM',
  'CAND_ID',
];
const CCL = [
  'CAND_ID',
  'CAND_ELECTION_YR',
  'FEC_ELECTION_YR',
  'CMTE_ID',
  'CMTE_TP',
  'CMTE_DSGN',
  'LINKAGE_ID',
];

function lines(name: string): string[] {
  return readFileSync(join(FIXTURES, name), 'utf8')
    .split('\n')
    .filter((line) => line !== '');
}

function fieldsOf(line: string, names: readonly string[]): (name: string) => string {
  const values = line.split('|');
  return (name) => values[names.indexOf(name)] ?? '';
}

/** One bulk line as the bulk reader keeps it: ids, codes, amounts and dates, no text. */
function txn(line: string, source: 'pas2' | 'oth', cycle: number): CommitteeTxnRow {
  const f = fieldsOf(line, source === 'pas2' ? PAS2 : OTH);
  const type = f('TRANSACTION_TP');
  const earmark = isEarmarkText(f('MEMO_TEXT') === '' ? null : f('MEMO_TEXT'), null);
  return CommitteeTxnRowSchema.parse({
    source,
    cycle,
    committeeId: f('CMTE_ID'),
    reportType: f('RPT_TP') === '' ? null : f('RPT_TP'),
    amendment: f('AMNDT_IND') === '' ? null : f('AMNDT_IND'),
    electionCode: f('TRANSACTION_PGI') === '' ? null : f('TRANSACTION_PGI'),
    transactionType: type,
    entityType: f('ENTITY_TP') === '' ? null : f('ENTITY_TP'),
    date: parseFecDate(f('TRANSACTION_DT'), 'MMDDYYYY'),
    amountCents: parseCents(f('TRANSACTION_AMT')),
    otherId: /^[A-Z0-9]{9}$/.test(f('OTHER_ID')) ? f('OTHER_ID') : null,
    candidateId: source === 'pas2' && f('CAND_ID') !== '' ? f('CAND_ID') : null,
    fileNumber: Number(f('FILE_NUM')),
    memo: f('MEMO_CD') === 'X',
    earmark,
    transactionId:
      !earmark && ['24E', '24A', '24F', '24N'].includes(type) && f('TRAN_ID') !== ''
        ? f('TRAN_ID')
        : null,
  });
}

function txns(name: string, source: 'pas2' | 'oth', cycle: number): CommitteeTxnRow[] {
  return lines(name).map((line) => txn(line, source, cycle));
}

function cmRows(name: string, cycle: number): CmRow[] {
  return lines(name).map((line) => {
    const f = fieldsOf(line, CM);
    const text = (value: string) => (value === '' ? null : value);
    return CmRowSchema.parse({
      cycle,
      committeeId: f('CMTE_ID'),
      name: f('CMTE_NM'),
      designation: text(f('CMTE_DSGN')),
      type: text(f('CMTE_TP')),
      filingFrequency: text(f('CMTE_FILING_FREQ')),
      orgType: text(f('ORG_TP')),
      connectedOrgName: text(f('CONNECTED_ORG_NM')),
      candidateId: text(f('CAND_ID')),
    });
  });
}

function cclRows(name: string, cycle: number): CclRow[] {
  return lines(name).map((line) => {
    const f = fieldsOf(line, CCL);
    return CclRowSchema.parse({
      cycle,
      candidateId: f('CAND_ID'),
      candidateElectionYear: Number(f('CAND_ELECTION_YR')),
      fecElectionYear: Number(f('FEC_ELECTION_YR')),
      committeeId: f('CMTE_ID'),
      committeeType: f('CMTE_TP'),
      designation: f('CMTE_DSGN'),
      linkageId: f('LINKAGE_ID'),
    });
  });
}

const KIND_OF: Readonly<Record<string, 'campaign' | 'leadership_pac' | 'jfc'>> = {
  P: 'campaign',
  A: 'campaign',
  D: 'leadership_pac',
  J: 'jfc',
};

type ExtraLink = { committeeId: string; candidateId: string; designation: string; cycle: number };

/** The link index of PIPE-money-links over `ccl` rows, plus reviewed links in the form links.yaml gives. */
function linkIndex(ccl: readonly CclRow[], extra: readonly ExtraLink[] = []): LinkIndex {
  const all: ExtraLink[] = [
    ...ccl.map((row) => ({
      committeeId: row.committeeId,
      candidateId: row.candidateId,
      designation: row.designation ?? '',
      cycle: row.cycle,
    })),
    ...extra,
  ];
  return {
    recipientKind(committeeId, cycle) {
      const link = all.find((row) => row.committeeId === committeeId && row.cycle === cycle);
      return KIND_OF[link?.designation ?? ''] ?? null;
    },
    jfcsOfCampaign(campaignId, cycle) {
      const people = new Set(
        all
          .filter(
            (row) =>
              row.committeeId === campaignId &&
              row.cycle === cycle &&
              (row.designation === 'P' || row.designation === 'A'),
          )
          .map((row) => row.candidateId),
      );
      return all
        .filter(
          (row) => row.cycle === cycle && row.designation === 'J' && people.has(row.candidateId),
        )
        .map((row) => row.committeeId);
    },
  };
}

const coverage = JSON.parse(readFileSync(join(FIXTURES, 'zz-coverage.json'), 'utf8')) as Record<
  string,
  string
>;

function inputs(over: Partial<DirectInputs>): DirectInputs {
  const cm = [...cmRows('cm26.txt', 2026), ...cmRows('cm24.txt', 2024), ...fixtureCm];
  return {
    cycles: [2024, 2026],
    loadedCycles: [2024, 2026],
    txns: [],
    cm: new Map(cm.map((row) => [`${String(row.cycle)}|${row.committeeId}`, row])),
    isRawRead: () => false,
    rawOwnToJfc: () => null,
    line23Status: () => 'complete',
    links: linkIndex([...cclRows('ccl26.txt', 2026), ...cclRows('ccl24.txt', 2024)]),
    platforms: new Set(),
    coverageEnd: (fileNumber) => coverage[String(fileNumber)] ?? null,
    now: NOW,
    ...over,
  };
}

// Hand-made committees: a campaign of a fixture candidate, two joint committees and a giver.
const CAMPAIGN = 'C99000001';
const JFC_ONE = 'C99000002';
const JFC_TWO = 'C99000003';
const GIVER = 'C99000004';
const CANDIDATE = 'H6ZZ00001';

const fixtureCm: CmRow[] = [CAMPAIGN, JFC_ONE, JFC_TWO, GIVER].map((committeeId, i) =>
  CmRowSchema.parse({
    cycle: 2026,
    committeeId,
    name: ['FIXTURE CAMPAIGN', 'FIXTURE VICTORY FUND', 'FIXTURE UNITY FUND', 'FIXTURE CIVIC PAC'][
      i
    ],
    designation: ['P', 'J', 'J', 'U'][i],
    type: ['H', 'N', 'N', 'Q'][i],
    filingFrequency: 'Q',
    orgType: null,
    connectedOrgName: null,
    candidateId: i === 0 ? CANDIDATE : null,
  }),
);
const fixtureLinks: ExtraLink[] = [
  { committeeId: CAMPAIGN, candidateId: CANDIDATE, designation: 'P', cycle: 2026 },
  { committeeId: JFC_ONE, candidateId: CANDIDATE, designation: 'J', cycle: 2026 },
  { committeeId: JFC_TWO, candidateId: CANDIDATE, designation: 'J', cycle: 2026 },
];

let fileNumberSeq = 9_900_000;
function row(over: Partial<CommitteeTxnRow>): CommitteeTxnRow {
  fileNumberSeq += 1;
  return CommitteeTxnRowSchema.parse({
    source: 'oth',
    cycle: 2026,
    committeeId: GIVER,
    reportType: 'Q3',
    amendment: 'N',
    electionCode: 'P2026',
    transactionType: '24K',
    entityType: 'PAC',
    date: '2026-08-01',
    amountCents: 250_000,
    otherId: CAMPAIGN,
    candidateId: null,
    fileNumber: fileNumberSeq,
    memo: false,
    earmark: false,
    transactionId: null,
    ...over,
  });
}

const allCcl = () => [...cclRows('ccl26.txt', 2026), ...cclRows('ccl24.txt', 2024)];

describe('buildDirectRows', () => {
  it('a 24K row from a designation-J filer produces no direct row', () => {
    const build = buildDirectRows(
      inputs({
        txns: txns('oth26-johnson-leadership-fund.txt', 'oth', 2026),
        links: linkIndex(allCcl(), [
          { committeeId: 'C00771246', candidateId: 'H6LA04138', designation: 'J', cycle: 2026 },
        ]),
      }),
    );
    expect(build.rows.filter((r) => r.channel === 'direct')).toEqual([]);
    // Six 24K rows, $1,000,000 in all, from the joint committee to the campaign.
    expect(build.counts.jfcGiverRows).toBe(6);
  });

  it('a 24K row with EARMARK in its memo produces no direct row and puts its giver in earmarkGivers', () => {
    const build = buildDirectRows(
      inputs({
        txns: [row({ earmark: true }), row({ committeeId: 'C99000005', amountCents: 100_000 })],
        links: linkIndex([], fixtureLinks),
      }),
    );
    expect(build.earmarkGivers).toEqual([GIVER]);
    expect(build.counts.earmarkRowsExcluded).toBe(1);
    expect(build.rows.map((r) => r.committee_id)).toEqual(['C99000005']);
  });

  it('a 22Z refund matched to a 2023-24 contribution is netted in 2023-24 with refund_source recipient_22z', () => {
    const build = buildDirectRows(
      inputs({
        txns: [
          ...txns('pas224-refund-pair.txt', 'pas2', 2024),
          ...txns('oth26-refund-pair.txt', 'oth', 2026),
        ],
      }),
    );
    const rows = build.rows.filter((r) => r.committee_id === 'C00104299');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source_key: 'fec:2024:C00458679:C00104299:direct',
      cycle: 2024,
      recipient_kind: 'campaign',
      gross_cents: 750_000,
      refunds_cents: 500_000,
      voids_cents: 0,
      amount_net_cents: 250_000,
      refund_source: 'recipient_22z',
      count: 2,
      built_from: 'bulk_pas2',
      source_files: [1722836, 1739907, 1886655],
      through: '2025-03-31',
      source_url: 'https://docquery.fec.gov/cgi-bin/forms/C00458679/1886655/',
      filer_status: 'complete',
    });
  });

  it("eleven 18J memo rows naming AIPAC PAC, whose giver's rows to joint committees are all earmarks, produce no via_jfc row", () => {
    const memoRows = txns('oth26-18j-aipac-pac.txt', 'oth', 2026);
    expect(memoRows).toHaveLength(11);
    for (const rawRead of [true, false]) {
      const build = buildDirectRows(
        inputs({
          txns: memoRows,
          isRawRead: (id) => rawRead && id === 'C00797670',
          // The raw read's own (non-earmark) SB23 rows to the joint committee: none.
          rawOwnToJfc: () => ({ ownCents: 0 }),
        }),
      );
      expect(build.rows.filter((r) => r.channel === 'via_jfc')).toEqual([]);
      expect(build.queue).toEqual([]);
    }
  });

  it("an 18J row whose giver made own contributions to two of the person's joint committees produces no row and a via_jfc_ambiguous item", () => {
    const build = buildDirectRows(
      inputs({
        txns: [
          row({ otherId: JFC_ONE, amountCents: 500_000 }),
          row({ otherId: JFC_TWO, amountCents: 200_000 }),
          row({
            committeeId: CAMPAIGN,
            transactionType: '18J',
            otherId: GIVER,
            memo: true,
            amountCents: 100_000,
          }),
        ],
        links: linkIndex([], fixtureLinks),
      }),
    );
    expect(build.rows.filter((r) => r.channel === 'via_jfc')).toEqual([]);
    expect(build.queue).toEqual([
      {
        kind: 'via_jfc_ambiguous',
        personKey: null,
        cycle: 2026,
        candidateId: null,
        committeeId: GIVER,
        evidence: { recipient_committee_id: CAMPAIGN, joint_committees: 2, memo_rows: 1 },
      },
    ]);
  });

  it('an 18J row with an own 24K to the one joint committee produces a via_jfc row with positive jfc_own_cents', () => {
    const build = buildDirectRows(
      inputs({
        txns: [
          row({ otherId: JFC_ONE, amountCents: 500_000 }),
          row({ otherId: JFC_TWO, amountCents: 300_000, earmark: true }),
          row({
            committeeId: CAMPAIGN,
            transactionType: '18J',
            otherId: GIVER,
            memo: true,
            amountCents: 100_000,
            date: '2026-08-15',
          }),
        ],
        links: linkIndex([], fixtureLinks),
      }),
    );
    const via = build.rows.filter((r) => r.channel === 'via_jfc');
    expect(via).toHaveLength(1);
    expect(via[0]).toMatchObject({
      source_key: `fec:2026:${CAMPAIGN}:${GIVER}:via_jfc:${JFC_ONE}`,
      recipient_committee_id: CAMPAIGN,
      committee_id: GIVER,
      recipient_kind: 'campaign',
      via_committee_id: JFC_ONE,
      via_committee_name: 'FIXTURE VICTORY FUND',
      jfc_own_cents: 500_000,
      amount_net_cents: 100_000,
      count: 1,
      built_from: 'bulk_oth',
      earmark_text: false,
    });
  });

  it("an 18J row whose giver's rows to the one joint committee are earmarks only produces no via_jfc row", () => {
    const build = buildDirectRows(
      inputs({
        txns: [
          row({ otherId: JFC_ONE, amountCents: 500_000, earmark: true }),
          row({ committeeId: CAMPAIGN, transactionType: '18J', otherId: GIVER, memo: true }),
        ],
        links: linkIndex([], fixtureLinks),
      }),
    );
    expect(build.rows).toEqual([]);
    expect(build.queue).toEqual([]);
  });

  it("an 18G transfer produces one jfc_transfer row and the joint committee's matching 24K adds nothing", () => {
    const build = buildDirectRows(
      inputs({
        txns: txns('oth26-johnson-leadership-fund.txt', 'oth', 2026),
        // ccl26 holds no J link for H6LA04138; a reviewed links.yaml entry would.
        links: linkIndex(allCcl(), [
          { committeeId: 'C00771246', candidateId: 'H6LA04138', designation: 'J', cycle: 2026 },
        ]),
      }),
    );
    expect(build.rows).toHaveLength(1);
    expect(build.rows[0]).toMatchObject({
      source_key: 'fec:2026:C00608695:C00771246:jfc_transfer',
      channel: 'jfc_transfer',
      entity_key: 'fec:C00771246',
      committee_id: 'C00771246',
      recipient_committee_id: 'C00608695',
      recipient_kind: 'campaign',
      // The sixteen 18G rows: $2,799,165.
      gross_cents: 279_916_500,
      amount_net_cents: 279_916_500,
      count: 16,
      built_from: 'bulk_oth',
      source_files: [1892979, 1902188, 1920788, 1940481, 2024739],
      through: '2026-09-30',
      source_url: 'https://docquery.fec.gov/cgi-bin/forms/C00608695/2024739/',
    });
  });

  it('a giver with no_report has no direct rows', () => {
    const build = buildDirectRows(
      inputs({
        txns: txns('pas226-afscme-to-tlaib.txt', 'pas2', 2026),
        line23Status: (id): Line23Status => (id === 'C00011114' ? 'no_report' : 'complete'),
      }),
    );
    expect(build.rows).toEqual([]);
    expect(build.counts.noReportGivers).toBe(1);
  });

  it('a raw-read giver has no direct rows', () => {
    const build = buildDirectRows(
      inputs({
        txns: txns('pas226-afscme-to-tlaib.txt', 'pas2', 2026),
        isRawRead: (id, cycle) => id === 'C00011114' && cycle === 2026,
      }),
    );
    expect(build.rows).toEqual([]);
  });

  it('a platform has no direct rows', () => {
    const build = buildDirectRows(
      inputs({
        txns: txns('pas226-afscme-to-tlaib.txt', 'pas2', 2026),
        platforms: new Set(['C00011114']),
      }),
    );
    expect(build.rows).toEqual([]);
    expect(build.counts.platformRows).toBe(4);
  });

  it('four $2,500 contributions give amount_net 1,000,000 cents and count 4', () => {
    const build = buildDirectRows(
      inputs({
        txns: txns('pas226-afscme-to-tlaib.txt', 'pas2', 2026),
        line23Status: () => 'lagging',
      }),
    );
    expect(build.rows).toHaveLength(1);
    expect(build.rows[0]).toMatchObject({
      source_key: 'fec:2026:C00668608:C00011114:direct',
      amount_net_cents: 1_000_000,
      gross_cents: 1_000_000,
      count: 4,
      count_kind: 'contributions',
      built_from: 'bulk_pas2',
      filer_status: 'lagging',
      through: '2025-12-31',
      source_files: [1895644, 1904872, 1925789, 1942342],
      source_url: 'https://docquery.fec.gov/cgi-bin/forms/C00011114/1942342/',
      refund_source: null,
      voids_unloaded_cents: 0,
    });
  });

  it('a void in 2025 whose only match is a 2023-24 contribution leaves no row in either period', () => {
    const links = linkIndex(
      [],
      [
        ...fixtureLinks,
        { committeeId: CAMPAIGN, candidateId: CANDIDATE, designation: 'P', cycle: 2024 },
      ],
    );
    const build = buildDirectRows(
      inputs({
        txns: [
          row({ cycle: 2024, date: '2024-05-01', amountCents: 500_000 }),
          row({ cycle: 2026, date: '2025-02-01', amountCents: -500_000 }),
        ],
        links,
      }),
    );
    expect(build.rows).toEqual([]);
  });

  it('a void with no match in a loaded period is stored on its own period as voids_unloaded_cents', () => {
    const build = buildDirectRows(
      inputs({
        txns: [row({ date: '2025-02-01', amountCents: -500_000 })],
        links: linkIndex([], fixtureLinks),
      }),
    );
    expect(build.rows).toHaveLength(1);
    expect(build.rows[0]).toMatchObject({
      cycle: 2026,
      gross_cents: 0,
      voids_cents: 0,
      voids_unloaded_cents: 500_000,
      amount_net_cents: 0,
      count: 0,
    });
  });

  it('a report with no known coverage end contributes its latest transaction date to through and its file number to headersWanted', () => {
    const build = buildDirectRows(
      inputs({
        txns: [
          row({ reportType: '12G', fileNumber: 9_800_001, date: '2026-10-02' }),
          row({ reportType: '12G', fileNumber: 9_800_001, date: '2026-10-09' }),
        ],
        links: linkIndex([], fixtureLinks),
      }),
    );
    expect(build.rows[0]?.through).toBe('2026-10-09');
    expect(build.headersWanted).toEqual([9_800_001]);
  });

  it('every row parses with BMoneyReceiptSchema', () => {
    const build = buildDirectRows(
      inputs({
        txns: [
          ...txns('pas226-afscme-to-tlaib.txt', 'pas2', 2026),
          ...txns('oth26-johnson-leadership-fund.txt', 'oth', 2026),
          ...txns('pas224-refund-pair.txt', 'pas2', 2024),
          ...txns('oth26-refund-pair.txt', 'oth', 2026),
          ...txns('oth26-18j-aipac-pac.txt', 'oth', 2026),
        ],
        links: linkIndex(allCcl(), [
          { committeeId: 'C00771246', candidateId: 'H6LA04138', designation: 'J', cycle: 2026 },
        ]),
      }),
    );
    expect(build.rows.map((r) => r.channel).sort()).toEqual(['direct', 'direct', 'jfc_transfer']);
    for (const r of build.rows) {
      expect(BMoneyReceiptSchema.safeParse(r).success).toBe(true);
    }
    const keys = build.rows.map((r) => r.source_key);
    expect(keys).toEqual([...keys].sort());
  });
});
