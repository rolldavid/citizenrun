import { BMoneyFilerSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { EqualTreatmentSchema } from '@citizenrun/shared/kinds';
import { passRows } from './bundle-testing.ts';
import {
  REPORT_NAMES,
  buildReports,
  differenceBp,
  equalTreatmentAggregates,
  equalTreatmentOwnerCopy,
  reportFileName,
  topicQueueReports,
} from './reports.ts';
import type { EqualTreatmentInput, ReportInputs } from './reports.ts';
import type { BEntityTopicLink, BIssueMoneyList, TopicQueueFile } from './topics.ts';
import type {
  BFinanceFilerLink,
  BMoneyFiler,
  BMoneyPersonCycle,
  BMoneyReceipt,
  RawCheckLine,
} from './types.ts';

// Hand-made filers of fixture committees (the C99999xxx range); every count below is worked by hand.
const NOW = '2026-12-04T12:00:00.000Z';

function filer(
  id: string,
  cycle: number,
  line23: BMoneyFiler['line23_status'],
  spend: BMoneyFiler['spend_status'] = null,
): BMoneyFiler {
  const raw = line23 === 'reconciled' || line23 === 'unreconciled';
  return BMoneyFilerSchema.parse({
    source_key: `fec:${id}|${String(cycle)}`,
    entity_key: `fec:${id}`,
    cycle,
    line23_summary_cents: 100_000,
    line23_summary_through: '2026-09-30',
    line23_itemised_cents: line23 === 'over_itemised' ? 200_000 : 100_000,
    itemised_from: raw ? 'raw' : 'bulk',
    itemised_through: '2026-09-30',
    line23_status: line23,
    ie_summary_cents: spend === null ? null : 50_000,
    ie_summary_through: spend === null ? null : '2026-09-30',
    ie_itemised_cents: spend === null ? null : 90_000,
    ie_periodic_through: spend === null ? null : '2026-09-30',
    ie_notice_cents: null,
    ie_candidate_count: spend === null ? null : 1,
    spend_status: spend,
    refunds_reported_cents: null,
    receipts_cents: null,
    receipts_individuals_cents: null,
    receipts_orgs_cents: null,
    receipts_individual_contributors: null,
    tolerance_bp: null,
    raw_filings: raw ? [] : null,
    file_numbers: [],
    checked_at: NOW,
  });
}

function inputs(partial: Partial<ReportInputs>): ReportInputs {
  return {
    cycles: [2024, 2026],
    generatedAt: NOW,
    filers: [],
    designations: new Map(),
    rawChecks: [],
    readerFaults: [],
    gaps: [],
    rawUnfetched: [],
    headersPending: 0,
    linkQueue: [],
    heldSpenders: [],
    platformCandidates: [],
    displayNames: [],
    groups: [],
    quotesFailed: [],
    ...partial,
  };
}

function report(all: ReturnType<typeof buildReports>, name: string): Record<string, unknown> {
  const found = all.find((entry) => entry.name === name);
  if (found === undefined) {
    throw new Error(`no report ${name}`);
  }
  return found.json as Record<string, unknown>;
}

describe('the funding reports', () => {
  it('counts the filers of a hand-made set per status and per cycle', () => {
    const all = buildReports(
      inputs({
        filers: [
          filer('C99999001', 2026, 'complete'),
          filer('C99999002', 2026, 'complete', 'partial'),
          filer('C99999003', 2026, 'lagging', 'complete'),
          filer('C99999004', 2026, 'reconciled'),
          filer('C99999005', 2026, 'unreconciled'),
          filer('C99999006', 2024, 'no_report', 'held'),
        ],
      }),
    );
    const cycles = report(all, 'report-filers-by-status')['cycles'] as {
      cycle: number;
      filers: number;
      line23: Record<string, number>;
      spend: Record<string, number>;
    }[];
    const by = new Map(cycles.map((c) => [c.cycle, c]));
    expect(by.get(2026)?.filers).toBe(5);
    expect(by.get(2026)?.line23).toEqual({
      reconciled: 1,
      unreconciled: 1,
      complete: 2,
      lagging: 1,
      over_itemised: 0,
      no_report: 0,
      not_yet_due: 0,
    });
    expect(by.get(2026)?.spend['partial']).toBe(1);
    expect(by.get(2026)?.spend['complete']).toBe(1);
    expect(by.get(2026)?.spend['held']).toBe(0);
    expect(by.get(2024)?.filers).toBe(1);
    expect(by.get(2024)?.line23['no_report']).toBe(1);
    expect(by.get(2024)?.spend['held']).toBe(1);
  });

  it('a difference of one cent on a $1,000,000.00 line is 0 basis points rounded down and reported in cents', () => {
    expect(differenceBp(100_000_001, 100_000_000)).toBe(0);
    expect(differenceBp(99_990_000, 100_000_000)).toBe(1);
    expect(differenceBp(5, 0)).toBeNull();
    const line: RawCheckLine = {
      committeeId: 'C99999005',
      cycle: 2026,
      outcome: 'unreconciled',
      checks: [
        {
          fileNumber: 9_000_501,
          form: 'F3XN',
          coverageFrom: '2025-01-01',
          coverageThrough: '2026-09-30',
          amends: null,
          line23Cents: 100_000_000,
          rowsCents: 99_999_999,
          rows: 12,
          ownCents: 0,
          earmarkCents: 99_999_999,
          line16Cents: null,
          line16RowsCents: null,
        },
      ],
      through: '2026-09-30',
      gapAfter: null,
      fileNumbers: [9_000_501],
      ownCents: 0,
      earmarkCents: 99_999_999,
      line16Cents: null,
    };
    const failed = report(buildReports(inputs({ rawChecks: [line] })), 'report-failed-reads');
    expect(failed['unreconciled']).toEqual([
      {
        committee_id: 'C99999005',
        cycle: 2026,
        filings: [
          {
            file_number: 9_000_501,
            coverage_from: '2025-01-01',
            coverage_through: '2026-09-30',
            line23_cents: 100_000_000,
            rows_cents: 99_999_999,
            difference_cents: -1,
            difference_bp: 0,
          },
        ],
      },
    ]);
  });

  it('designation-J filers never appear in the over-itemised queue', () => {
    const all = buildReports(
      inputs({
        filers: [
          filer('C99999007', 2026, 'over_itemised', 'over_itemised'),
          filer('C99999008', 2026, 'over_itemised', 'over_itemised'),
        ],
        designations: new Map([
          ['fec:C99999007', 'J'],
          ['fec:C99999008', 'U'],
        ]),
      }),
    );
    const items = report(all, 'queue-over-itemised')['items'] as { entity_key: string }[];
    expect(items.map((item) => item.entity_key)).toEqual(['fec:C99999008', 'fec:C99999008']);
  });

  it('writes every report and queue, empty lists included, as one-row file names the runner accepts', () => {
    const all = buildReports(inputs({}));
    expect(all.map((entry) => entry.name)).toEqual(REPORT_NAMES);
    for (const entry of all) {
      expect(reportFileName(entry.name)).toMatch(/^[a-z0-9_]+$/);
      if (entry.name.startsWith('queue-')) {
        expect((entry.json as { items: unknown[] }).items).toEqual([]);
      }
    }
  });

  it('keeps only the link kinds in the links queue', () => {
    const all = buildReports(
      inputs({
        linkQueue: [
          {
            kind: 'u_link',
            personKey: 'bioguide:Z000001',
            cycle: 2026,
            candidateId: 'H6ZZ01001',
            committeeId: 'C99999009',
            evidence: { designation: 'U' },
          },
          {
            kind: 'platform_candidate',
            personKey: null,
            cycle: 2026,
            candidateId: null,
            committeeId: 'C99999010',
            evidence: { recipients: 1200 },
          },
        ],
      }),
    );
    const items = report(all, 'queue-links')['items'] as { kind: string }[];
    expect(items.map((item) => item.kind)).toEqual(['u_link']);
  });

  it('queue-lda-registrants.json is written, empty when there is no match', () => {
    const empty = buildReports(inputs({}));
    expect(report(empty, 'queue-lda-registrants')).toEqual({
      version: 1,
      generated_at: NOW,
      items: [],
    });
    const matched = buildReports(
      inputs({
        registrantQueue: [
          {
            committeeId: 'C99999702',
            cmName: 'FIXTURE MOTORCYCLIST PAC',
            cmCycle: 2026,
            designation: 'B',
            pacNameAsFiled: 'Fixture Motorcyclist PAC',
            normalised: 'FIXTURE MOTORCYCLIST',
            registrant: {
              houseRegId: '31098',
              senateRegId: '2913',
              nameAsFiled: 'Fixture Motorcyclist Association',
            },
            ld203: { filingId: '701302124', year: 2026, period: 'MidYear' },
            issueCodes: ['TRD'],
            otherCommitteesWithSameName: [],
          },
          {
            committeeId: 'C99999701',
            cmName: 'FIXTURE SPIRITS PAC',
            cmCycle: 2026,
            designation: 'B',
            pacNameAsFiled: 'Fixture Spirits PAC',
            normalised: 'FIXTURE SPIRITS',
            registrant: {
              houseRegId: '31866',
              senateRegId: '12391',
              nameAsFiled: 'Fixture Spirits Council',
            },
            ld203: { filingId: '701291235', year: 2026, period: 'MidYear' },
            issueCodes: ['ALC', 'TAX'],
            otherCommitteesWithSameName: [],
          },
        ],
      }),
    );
    const items = report(matched, 'queue-lda-registrants')['items'] as { committeeId: string }[];
    expect(items.map((item) => item.committeeId)).toEqual(['C99999701', 'C99999702']);
  });

  it('the link queue lists leadership_sponsor items', () => {
    const all = buildReports(
      inputs({
        linkQueue: [
          {
            kind: 'leadership_sponsor',
            personKey: 'bioguide:Z000001',
            cycle: 2026,
            candidateId: 'H6ZZ01001',
            committeeId: 'C99999602',
            evidence: { method: 'leadership_file_name', sponsor_name: 'FIXTURE, ONE' },
          },
          {
            kind: 'platform_candidate',
            personKey: null,
            cycle: 2026,
            candidateId: null,
            committeeId: 'C99999010',
            evidence: { recipients: 1200 },
          },
        ],
      }),
    );
    const items = report(all, 'queue-links')['items'] as { kind: string; committeeId: string }[];
    expect(items.map((item) => [item.kind, item.committeeId])).toEqual([
      ['leadership_sponsor', 'C99999602'],
    ]);
  });
});

// The equal-treatment report: hand-made rows of fixture committees and two fixture people. Every
// count, row and cent below is worked by hand.
const TEMPLATE = passRows();
const PERSON_D = 'bioguide:Z000001';
const PERSON_R = 'bioguide:Z000002';
const CAMPAIGN = { [PERSON_D]: 'C99999201', [PERSON_R]: 'C99999202' } as const;
const CANDIDATE = { [PERSON_D]: 'H6ZZ01001', [PERSON_R]: 'H6ZZ01002' } as const;
const PARTIES: Record<string, string> = { [PERSON_D]: 'democratic', [PERSON_R]: 'republican' };

function first<T>(rows: readonly T[], what: string): T {
  const row = rows[0];
  if (row === undefined) throw new Error(`no fixture ${what}`);
  return row;
}

function receipt(
  giver: string,
  person: keyof typeof CAMPAIGN,
  over: Partial<BMoneyReceipt> = {},
): BMoneyReceipt {
  const channel = over.channel ?? 'direct';
  const cycle = over.cycle ?? 2026;
  const recipient = channel.startsWith('ie_') ? null : CAMPAIGN[person];
  return {
    ...first(TEMPLATE.money_receipts, 'receipt'),
    source_key: `fec:${String(cycle)}:${recipient ?? CANDIDATE[person]}:${giver}:${channel}`,
    entity_key: `fec:${giver}`,
    committee_id: giver,
    recipient_committee_id: recipient,
    candidate_id: recipient === null ? CANDIDATE[person] : null,
    recipient_kind: recipient === null ? null : 'campaign',
    channel,
    cycle,
    amount_net_cents: 250_000,
    small_group: false,
    ...over,
  };
}

function campaignLinks(person: keyof typeof CAMPAIGN, cycles = [2024, 2026]): BFinanceFilerLink[] {
  const template = TEMPLATE.finance_filer_links.find((l) => l.filer_kind === 'fec_committee');
  const candidate = TEMPLATE.finance_filer_links.find((l) => l.filer_kind === 'fec_candidate');
  if (template === undefined || candidate === undefined) throw new Error('no fixture link');
  return cycles.flatMap((cycle) => [
    {
      ...template,
      source_key: `${person}|${CAMPAIGN[person]}|${String(cycle)}`,
      person_key: person,
      cycle,
      fec_committee_id: CAMPAIGN[person],
      fec_candidate_id: CANDIDATE[person],
    },
    {
      ...candidate,
      source_key: `${person}|${CANDIDATE[person]}|${String(cycle)}`,
      person_key: person,
      cycle,
      fec_candidate_id: CANDIDATE[person],
    },
  ]);
}

function personCycles(
  person: string,
  over: Partial<BMoneyPersonCycle> = {},
  cycles = [2024, 2026],
): BMoneyPersonCycle[] {
  return cycles.map((cycle) => ({
    ...first(TEMPLATE.money_person_cycles, 'person cycle'),
    source_key: `${person}|federal|${String(cycle)}`,
    person_key: person,
    cycle,
    coverage: 'covered',
    window_first_cycle: 2024,
    ...over,
  }));
}

function topicLink(
  giver: string,
  issueId: string,
  status: 'listed' | 'withdrawn' = 'listed',
): BEntityTopicLink {
  return {
    source_key: `fec:${giver}|${issueId}`,
    entity_key: `fec:${giver}`,
    issue_id: issueId,
    basis: 'name',
    term: 'FIXTURE',
    quote: null,
    quote_url: null,
    quote_read_on: null,
    saved_copy_sha256: null,
    connected_org_name: null,
    connected_org_source: null,
    status,
    method: 'owner',
    reviewed_on: '2026-11-20',
  };
}

function issueList(issueId: string): BIssueMoneyList {
  return {
    source_key: issueId,
    issue_id: issueId,
    subject: `Fixture subject of ${issueId}`,
    scan_terms: ['FIXTURE'],
    exclusions: [],
    queued_count: 0,
    listed_count: 0,
    rejected_count: 0,
    equal_treatment: null,
    approved_on: null,
    rubric_version: '2026.1',
    checked_at: NOW,
  };
}

function equalInput(over: Partial<EqualTreatmentInput>): EqualTreatmentInput {
  return {
    lists: [issueList('climate')],
    links: [],
    entities: TEMPLATE.donor_entities,
    receipts: [],
    financeLinks: [...campaignLinks(PERSON_D), ...campaignLinks(PERSON_R)],
    personCycles: [...personCycles(PERSON_D), ...personCycles(PERSON_R)],
    partyOf: (person) => PARTIES[person] ?? null,
    asOf: '2026-12-04',
    ...over,
  };
}

const climate = (input: EqualTreatmentInput) => equalTreatmentAggregates(input).get('climate');

describe('the equal-treatment report', () => {
  it('people named counts a person once per issue by party', () => {
    const value = climate(
      equalInput({
        links: [topicLink('C99999101', 'climate'), topicLink('C99999102', 'climate')],
        receipts: [
          receipt('C99999101', PERSON_D),
          receipt('C99999102', PERSON_D, { channel: 'earmarked_through' }),
          receipt('C99999102', PERSON_R),
          // A committee that is not listed names nobody.
          receipt('C99999103', PERSON_R, { cycle: 2024 }),
        ],
      }),
    );
    expect(value).toEqual({
      committees_listed: 2,
      people_named: { democratic: 1, republican: 1 },
      as_of: '2026-12-04',
    });
    expect(EqualTreatmentSchema.parse(value)).toEqual(value);
  });

  it('rows under the floor and spending rows name nobody', () => {
    const links = [topicLink('C99999101', 'climate')];
    const under = receipt('C99999101', PERSON_D, { amount_net_cents: 99_999 });
    const spending = receipt('C99999101', PERSON_R, {
      channel: 'ie_support',
      amount_net_cents: 9_000_000,
    });
    expect(climate(equalInput({ links, receipts: [under, spending] }))?.people_named).toEqual({});
    const atFloor = receipt('C99999101', PERSON_D, { amount_net_cents: 100_000 });
    expect(climate(equalInput({ links, receipts: [atFloor] }))?.people_named).toEqual({
      democratic: 1,
    });
    const small = receipt('C99999101', PERSON_R, {
      channel: 'earmarked_through',
      amount_net_cents: null,
      small_group: true,
    });
    expect(
      climate(equalInput({ links, receipts: [under, spending, small] }))?.people_named,
    ).toEqual({ republican: 1 });
  });

  it("a cycle outside the person's window names nobody", () => {
    const links = [topicLink('C99999101', 'climate')];
    const receipts = [receipt('C99999101', PERSON_D, { cycle: 2024 })];
    const outside = equalInput({
      links,
      receipts,
      personCycles: personCycles(PERSON_D, { window_first_cycle: 2026 }),
    });
    expect(climate(outside)?.people_named).toEqual({});
    const uncovered = equalInput({
      links,
      receipts,
      personCycles: personCycles(PERSON_D, { coverage: 'no_committee_link' }),
    });
    expect(climate(uncovered)?.people_named).toEqual({});
    expect(climate(equalInput({ links, receipts }))?.people_named).toEqual({ democratic: 1 });
  });

  it('a person with no party is counted under none', () => {
    const value = climate(
      equalInput({
        links: [topicLink('C99999101', 'climate')],
        receipts: [receipt('C99999101', PERSON_D)],
        partyOf: () => null,
      }),
    );
    expect(value?.people_named).toEqual({ none: 1 });
  });

  it('an issue with no listed committee still has its object', () => {
    const all = equalTreatmentAggregates(
      equalInput({
        lists: [issueList('climate'), issueList('transit')],
        links: [topicLink('C99999101', 'climate'), topicLink('C99999102', 'transit', 'withdrawn')],
        receipts: [receipt('C99999101', PERSON_D), receipt('C99999102', PERSON_R)],
      }),
    );
    expect(all.get('transit')).toEqual({
      committees_listed: 0,
      people_named: {},
      as_of: '2026-12-04',
    });
    expect([...all.keys()]).toEqual(['climate', 'transit']);
  });

  it("the owner's copy has rows and cents by party and no person", () => {
    const receipts = [
      receipt('C99999101', PERSON_D),
      receipt('C99999101', PERSON_D, {
        source_key: 'fec:2026:C99999201:C99999101:direct:second',
        amount_net_cents: 150_000,
      }),
      receipt('C99999101', PERSON_R, { amount_net_cents: 40_000 }),
      receipt('C99999101', PERSON_R, { channel: 'ie_support', amount_net_cents: 700_000 }),
      receipt('C99999101', PERSON_D, {
        channel: 'earmarked_through',
        cycle: 2024,
        amount_net_cents: null,
        small_group: true,
      }),
      // C99999102 is listed on another issue only; its row is not in climate's copy.
      receipt('C99999102', PERSON_D),
    ];
    const copy = equalTreatmentOwnerCopy({
      ...equalInput({
        lists: [issueList('climate'), issueList('transit')],
        links: [topicLink('C99999101', 'climate'), topicLink('C99999102', 'transit')],
        receipts,
      }),
      version: '20261204T120000Z-money',
    });
    expect(copy).toEqual({
      version: '20261204T120000Z-money',
      as_of: '2026-12-04',
      issues: [
        {
          issue_id: 'climate',
          committees: [
            {
              entity_key: 'fec:C99999101',
              fec_id: 'C99999101',
              name_as_filed: 'Fixture Action PAC',
              cycles: [
                {
                  cycle: 2024,
                  channels: [
                    {
                      channel: 'earmarked_through',
                      by_party: [{ party: 'democratic', rows: 1, cents: 0, small_group_rows: 1 }],
                    },
                  ],
                },
                {
                  cycle: 2026,
                  channels: [
                    {
                      channel: 'direct',
                      by_party: [
                        { party: 'democratic', rows: 2, cents: 400_000, small_group_rows: 0 },
                        { party: 'republican', rows: 1, cents: 40_000, small_group_rows: 0 },
                      ],
                    },
                    {
                      channel: 'ie_support',
                      by_party: [
                        { party: 'republican', rows: 1, cents: 700_000, small_group_rows: 0 },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          issue_id: 'transit',
          committees: [
            {
              entity_key: 'fec:C99999102',
              fec_id: 'C99999102',
              name_as_filed: 'Fixture Conduit PAC',
              cycles: [
                {
                  cycle: 2026,
                  channels: [
                    {
                      channel: 'direct',
                      by_party: [
                        { party: 'democratic', rows: 1, cents: 250_000, small_group_rows: 0 },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    const text = JSON.stringify(copy);
    for (const forbidden of [PERSON_D, PERSON_R, 'bioguide:', 'fec:2026:', 'fec:2024:']) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('topic queue reports are named by issue', () => {
    const queues: TopicQueueFile[] = ['climate', 'defund-israel'].map((issueId) => ({
      issue_id: issueId,
      built_at: NOW,
      counts: { queued: 0, listed: 0, rejected: 0 },
      entries: [],
    }));
    const reports = topicQueueReports(queues);
    expect(reports.map((r) => r.name)).toEqual(['topics/climate', 'topics/defund-israel']);
    expect(reports[1]?.json).toBe(queues[1]);
  });
});
