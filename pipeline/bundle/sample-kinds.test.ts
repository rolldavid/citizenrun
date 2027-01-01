import { medianCents } from '@citizenrun/shared/funding';
import { KindManifestSchema, RECORDS_FILES_R7 } from '@citizenrun/shared/kinds';
import type { KindManifest, RecordsFileName } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import type { MoneyRows } from '../money/bundle-rows.ts';
import { emptyMoneyRows } from '../money/bundle-rows.ts';
import type { TopicQueueFile } from '../money/topics.ts';
import type { FinalRows } from '../records/bundle-assemble.ts';
import { applyVisibility } from '../records/bundle-visibility.ts';
import { buildVoteClaims } from '../records/claims.ts';
import type { ClaimRows } from '../records/claims.ts';
import { issueFamilyRows } from '../records/rubric.ts';
import { buildSponsorshipClaims } from '../records/sponsors.ts';
import {
  FM1,
  FM2,
  FM3,
  FM4,
  fixtureRubric,
  fixtureScopeRows,
  label as fixtureLabel,
} from '../records/__fixtures__/bundle/zz-world.ts';
import {
  fixtureCandidateLink,
  fixtureCommittee,
  fixtureCommitteeLink,
  fixtureContribution,
  fixtureFederalScope,
  fixtureFundedBy,
  fixtureGroupComparison,
  fixtureIssueList,
  fixtureName,
  fixtureOrganisation,
  fixturePersonCycle,
  fixtureQueueEntry,
  fixtureSmallGroup,
  fixtureSpenderFiler,
  fixtureSpending,
} from './__fixtures__/sample-kinds/zz-build.ts';
import {
  SampleKindsSchema,
  baseSampleFrom,
  checkTopicRevision,
  keptPeople,
  partyOfBase,
  recomputeComparisons,
  sampleManifest,
  selectMoneyRows,
} from './sample-kinds.ts';
import type { BaseSample } from './sample-kinds.ts';
import {
  directionsNeeded,
  hasListedBody,
  recordsSampleChecks,
  sampleClaims,
  selectRecordsRows,
  treatRecordsRows,
} from './sample-kinds-records.ts';
import { applyTopicStandIns, sampleChecks } from './sample-kinds-topics.ts';

// Pure functions of PIPE-sample-money-records on hand-made rows: state ZZ, committees C99000xxx.

const NOW = '2026-12-01T09:00:00.000Z';
const GIVER = 'C99000002';
const HOUSE_OFFICE = 'us-house-zz-01';
const SENATE_OFFICE = 'us-senate-zz';

const personKey = (n: number) => `bioguide:Z0000${String(n).padStart(2, '0')}`;
const committeeOf = (n: number) => `C99000${String(100 + n)}`;

function base(input: {
  people: number[];
  house?: number[];
  senate?: number[];
  former?: number[];
  filings?: string[];
}): BaseSample {
  const holders = [
    ...(input.house ?? []).map((n) => ({
      person_key: personKey(n),
      office_key: HOUSE_OFFICE,
      until: null,
    })),
    ...(input.senate ?? []).map((n) => ({
      person_key: personKey(n),
      office_key: SENATE_OFFICE,
      until: null,
    })),
    ...(input.former ?? []).map((n) => ({
      person_key: personKey(n),
      office_key: HOUSE_OFFICE,
      until: '2025-01-03',
    })),
  ];
  return baseSampleFrom({
    people: input.people.map((n) => ({ source_key: personKey(n) })),
    officeholders: holders,
    offices: [
      { source_key: HOUSE_OFFICE, office_type_id: 'us-house' },
      { source_key: SENATE_OFFICE, office_type_id: 'us-senate' },
      { source_key: 'zz-county-commission', office_type_id: 'county-commission' },
    ],
    filings: (input.filings ?? []).map((k) => ({ filing_key: k })),
  });
}

function rowsOf(parts: Partial<MoneyRows>): MoneyRows {
  return { ...emptyMoneyRows(), ...parts };
}

/** A P link of person `n` to its campaign committee in `cycle`. */
function campaign(n: number, cycle = 2026, group = 'house') {
  return fixtureCommitteeLink({
    personKey: personKey(n),
    committeeId: committeeOf(n),
    candidateId: `H0ZZ000${String(n).padStart(2, '0')}`,
    cycle,
    group,
  });
}

function earmarked(n: number, cents: number, cycle = 2026) {
  return fixtureContribution({
    cycle,
    recipient: committeeOf(n),
    giver: GIVER,
    channel: 'earmarked_through',
    cents,
    file: 1000201,
  });
}

const houseRow = (rows: readonly { source_key: string }[], key: string) =>
  rows.find((row) => row.source_key === key);

describe('SampleKindsSchema', () => {
  it('kinds: money, records and both are accepted', () => {
    expect(SampleKindsSchema.parse('money')).toEqual(['money']);
    expect(SampleKindsSchema.parse('records')).toEqual(['records']);
    expect(SampleKindsSchema.parse('records,money')).toEqual(['records', 'money']);
    expect(SampleKindsSchema.parse('money,records')).toEqual(['money', 'records']);
  });

  it('kinds: a repeat or an unknown value is refused', () => {
    for (const value of ['money,money', 'records,records', 'cash', '', 'money,cash']) {
      expect(() => SampleKindsSchema.parse(value), value).toThrow();
    }
  });
});

describe('keptPeople', () => {
  it('kept people are people keys and filing keys', () => {
    const kept = keptPeople(base({ people: [1, 2], filings: ['zz-list:fixture-filing'] }));
    expect([...kept].sort()).toEqual(
      [personKey(1), personKey(2), 'filing:zz-list:fixture-filing'].sort(),
    );
  });

  it('the current federal officeholders are those with no end date on a House or Senate seat', () => {
    const sample = base({ people: [1, 2, 3], house: [1], senate: [2], former: [3] });
    expect([...sample.currentFederalOfficeholders]).toEqual([
      [personKey(1), 'house'],
      [personKey(2), 'senate'],
    ]);
  });
});

describe('selectMoneyRows', () => {
  it("a receipt is kept through its recipient committee's link", () => {
    const kept = keptPeople(base({ people: [1] }));
    const row2026 = earmarked(1, 200_000, 2026);
    const row2024 = earmarked(1, 200_000, 2024);
    const selected = selectMoneyRows(
      rowsOf({ finance_filer_links: [campaign(1, 2026)], money_receipts: [row2026, row2024] }),
      kept,
    );
    expect(selected.money_receipts?.map((r) => r.source_key)).toEqual([row2026.source_key]);
    expect(selected.finance_filer_links).toHaveLength(1);
  });

  it('a spending row is kept through its candidate link', () => {
    const kept = keptPeople(base({ people: [1] }));
    const spending = fixtureSpending({
      cycle: 2026,
      candidateId: 'H0ZZ00001',
      spender: 'C99000005',
      channel: 'ie_oppose',
      cents: 900_000,
      file: 1000501,
    });
    const other = fixtureSpending({
      cycle: 2026,
      candidateId: 'H0ZZ00099',
      spender: 'C99000005',
      channel: 'ie_oppose',
      cents: 900_000,
      file: 1000501,
    });
    const selected = selectMoneyRows(
      rowsOf({
        finance_filer_links: [fixtureCandidateLink(personKey(1), 'H0ZZ00001', 2026)],
        money_receipts: [spending, other],
      }),
      kept,
    );
    expect(selected.money_receipts?.map((r) => r.source_key)).toEqual([spending.source_key]);
  });

  it('a person outside the base sample is not kept, nor the rows reached only through them', () => {
    const kept = keptPeople(base({ people: [1] }));
    const selected = selectMoneyRows(
      rowsOf({
        finance_filer_links: [campaign(1), campaign(9)],
        money_receipts: [earmarked(1, 200_000), earmarked(9, 200_000)],
      }),
      kept,
    );
    expect(selected.finance_filer_links?.map((l) => l.person_key)).toEqual([personKey(1)]);
    expect(selected.money_receipts).toHaveLength(1);
  });

  it('entities one link away are kept and no further', () => {
    const kept = keptPeople(base({ people: [1] }));
    const giver = fixtureCommittee(GIVER);
    const org = fixtureOrganisation('fixture-org');
    const far = fixtureCommittee('C99000004');
    const near = fixtureFundedBy(giver.source_key, org.source_key, 2026);
    const beyond = fixtureFundedBy(org.source_key, far.source_key, 2026);
    const selected = selectMoneyRows(
      rowsOf({
        finance_filer_links: [campaign(1)],
        money_receipts: [earmarked(1, 200_000)],
        donor_entities: [giver, org, far],
        donor_entity_names: [giver, org, far].map(fixtureName),
        entity_links: [near, beyond],
      }),
      kept,
    );
    expect(selected.donor_entities?.map((e) => e.source_key)).toEqual([
      giver.source_key,
      'org:fixture-org',
    ]);
    expect(selected.donor_entity_names?.map((n) => n.entity_key)).toEqual([
      giver.source_key,
      'org:fixture-org',
    ]);
    expect(selected.entity_links?.map((l) => l.source_key)).toEqual([near.source_key]);
  });

  it('no resolution rows are kept, and the federal scope is the only scope', () => {
    const selected = selectMoneyRows(rowsOf({}), keptPeople(base({ people: [1] })));
    expect(selected.override_resolutions).toEqual([]);
    expect(selected.record_report_resolutions).toEqual([]);
  });
});

describe('recomputeComparisons', () => {
  const houseKey = `fec:${GIVER}|2026|earmarked_through|house`;

  it('under 10 campaigns the median is null', () => {
    const people = [11, 12, 13, 14, 15, 16, 17, 18, 19];
    const sample = base({ people });
    const out = recomputeComparisons(
      rowsOf({
        finance_filer_links: people.map((n) => campaign(n)),
        money_receipts: people.map((n) => earmarked(n, 200_000)),
      }),
      sample,
      NOW,
    );
    const row = houseRow(out, houseKey);
    expect(row).toMatchObject({ campaigns_count: 9, median_cents: null, checked_at: NOW });
  });

  it('ten campaigns give the median of L-money-median', () => {
    const people = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
    const amounts = people.map((n, i) => 150_000 + i * 37_000 + (n % 3) * 1_000);
    const out = recomputeComparisons(
      rowsOf({
        finance_filer_links: people.map((n) => campaign(n)),
        money_receipts: people.map((n, i) => earmarked(n, amounts[i] ?? 0)),
      }),
      base({ people }),
      NOW,
    );
    const row = houseRow(out, houseKey);
    expect(row).toMatchObject({ campaigns_count: 10, median_cents: medianCents(amounts) });
    expect(medianCents(amounts)).not.toBeNull();
  });

  it('small groups and rows under the floor are not counted', () => {
    const people = [11, 12, 13];
    const out = recomputeComparisons(
      rowsOf({
        finance_filer_links: people.map((n) => campaign(n)),
        money_receipts: [
          fixtureSmallGroup({ cycle: 2026, recipient: committeeOf(11), giver: GIVER }),
          earmarked(12, 99_999),
          earmarked(13, 100_000),
        ],
      }),
      base({ people }),
      NOW,
    );
    expect(houseRow(out, houseKey)).toMatchObject({ campaigns_count: 1 });
  });

  it('group all counts current officeholders by chamber', () => {
    const sample = base({ people: [1, 2, 3, 4], house: [1, 2], senate: [3], former: [4] });
    const links = [campaign(1), campaign(2), campaign(3, 2026, 'senate_2026'), campaign(4)];
    const direct = [1, 2, 3, 4].map((n) =>
      fixtureContribution({
        cycle: 2026,
        recipient: committeeOf(n),
        giver: 'C99000003',
        channel: 'direct',
        cents: 300_000,
        file: 1000301,
      }),
    );
    const spending = fixtureSpending({
      cycle: 2026,
      candidateId: 'H0ZZ00001',
      spender: 'C99000005',
      channel: 'ie_support',
      cents: 1_200_000,
      file: 1000501,
    });
    const out = recomputeComparisons(
      rowsOf({
        finance_filer_links: [...links, fixtureCandidateLink(personKey(1), 'H0ZZ00001', 2026)],
        money_receipts: [...direct, spending],
        money_filers: [fixtureSpenderFiler('C99000005', 2026, 4_500_000, 7, 1000501)],
      }),
      sample,
      NOW,
    );
    expect(houseRow(out, 'fec:C99000003|2026|direct|all')).toMatchObject({
      officeholders_house: 2,
      officeholders_senate: 1,
    });
    expect(houseRow(out, 'fec:C99000005|2026|ie_support|all')).toMatchObject({
      spender_total_cents: 4_500_000,
      spender_candidate_count: 7,
      spender_through: '2026-09-30',
    });
  });

  it('a campaign group with no kept campaign is left out', () => {
    const kept = keptPeople(base({ people: [1] }));
    const laterKey = `fec:${GIVER}|2026|earmarked_through|senate_later`;
    const source = rowsOf({
      finance_filer_links: [campaign(1), campaign(9, 2026, 'senate_later')],
      money_receipts: [earmarked(1, 200_000), earmarked(9, 300_000)],
      donor_entities: [fixtureCommittee(GIVER)],
      money_comparisons: [
        fixtureGroupComparison({
          entityKey: `fec:${GIVER}`,
          cycle: 2026,
          channel: 'earmarked_through',
          group: 'house',
          campaigns: 1,
        }),
        fixtureGroupComparison({
          entityKey: `fec:${GIVER}`,
          cycle: 2026,
          channel: 'earmarked_through',
          group: 'senate_later',
          campaigns: 1,
        }),
      ],
    });
    const selected = selectMoneyRows(source, kept);
    expect(selected.money_comparisons?.map((c) => c.source_key)).toContain(laterKey);
    const out = recomputeComparisons(selected, base({ people: [1] }), NOW);
    expect(out.map((c) => c.source_key)).not.toContain(laterKey);
    expect(houseRow(out, houseKey)).toMatchObject({ campaigns_count: 1 });
  });
});

describe('sampleManifest', () => {
  it("the manifest is the sample's", () => {
    const source: KindManifest = KindManifestSchema.parse({
      format: 'citizenrun-bundle',
      kind: 'money',
      version: '20261201T090000Z-money',
      schema_version: 1,
      schema_revision: 12,
      created_at: NOW,
      git_sha: '2'.repeat(40),
      scopes: ['federal'],
      bodies: [],
      rule_version: null,
      rubric_version: null,
      files: [
        {
          name: 'money_scopes',
          part: '',
          path: 'money_scopes.ndjson.gz',
          sha256: 'a'.repeat(64),
          bytes: 10,
          rows: 1,
        },
      ],
      datasets: {
        'fec-raw': {
          edition: '2026-12-01',
          downloaded_on: '2026-12-01',
          source_url: 'https://docquery.fec.gov/dcdev/posted/',
        },
      },
      checks: [{ name: 'money_gate_01', passed: true, detail: 'checked 3 rows' }],
      reports_path: 'reports/funding/20261201T090000Z-money/',
      attribution_path: 'bundles/20261201T090000Z-money/ATTRIBUTION.md',
    });
    const files: KindManifest['files'] = [
      {
        name: 'money_scopes',
        part: '',
        path: 'money_scopes.ndjson.gz',
        sha256: 'b'.repeat(64),
        bytes: 20,
        rows: 1,
      },
    ];
    const built = new Date('2026-12-06T10:00:00.000Z');
    const manifest = sampleManifest(source, files, { now: built, gitSha: 'f'.repeat(40) });
    expect(KindManifestSchema.parse(manifest)).toEqual(manifest);
    expect(manifest.version).toBe('sample-20261201T090000Z-money');
    expect(manifest.reports_path).toBeNull();
    expect(manifest.attribution_path).toBe('ATTRIBUTION.md');
    expect(manifest.created_at).toBe(built.toISOString());
    expect(manifest.git_sha).toBe('f'.repeat(40));
    expect(manifest.files).toEqual(files);
    expect(manifest.datasets).toEqual(source.datasets);
    expect(manifest.checks).toEqual(source.checks);
    expect(manifest.schema_revision).toBe(source.schema_revision);
  });
});

// ---------------------------------------------------------------------------------------------
// Rule P's stand-ins (step 5, from 15)

const SOURCE_DATE = '2026-12-01';
const ISSUE = 'defund-israel';
const OTHER = 'transit';
const NAMED = 'C99000201';
const NAMED_TWO = 'C99000202';

/** Kept rows with two named committees, the federal scope and the lists of two issues. */
function topicRows(extra: Partial<MoneyRows> = {}): MoneyRows {
  const one = fixtureCommittee(NAMED, { name_as_filed: 'FIXTURE ISRAEL POLICY PAC' });
  const two = fixtureCommittee(NAMED_TWO, { name_as_filed: 'FIXTURE ISRAEL ACTION FUND' });
  return rowsOf({
    donor_entities: [one, two],
    donor_entity_names: [one, two].map(fixtureName),
    money_scopes: [fixtureFederalScope()],
    issue_money_lists: [
      fixtureIssueList(ISSUE, { queued_count: 4 }),
      fixtureIssueList(OTHER, { queued_count: 4 }),
    ],
    ...extra,
  });
}

function queueOf(issueId: string, entries: TopicQueueFile['entries']): TopicQueueFile {
  return {
    issue_id: issueId,
    built_at: `${SOURCE_DATE}T09:00:00.000Z`,
    counts: { queued: entries.length, listed: 0, rejected: 0 },
    entries,
  };
}

function standIns(
  rows: MoneyRows,
  queues: TopicQueueFile[],
  partyOf: (personKey: string) => string | null = () => null,
): MoneyRows {
  return applyTopicStandIns(rows, new Map(queues.map((q) => [q.issue_id, q])), {
    standInDate: SOURCE_DATE,
    partyOf,
  });
}

describe('applyTopicStandIns', () => {
  it('every list is approved and closed for the sample', () => {
    const out = standIns(topicRows(), []);
    expect(out.issue_money_lists.map((l) => [l.issue_id, l.approved_on, l.queued_count])).toEqual([
      [ISSUE, SOURCE_DATE, 0],
      [OTHER, SOURCE_DATE, 0],
    ]);
    // The rejected count is copied; the counts and aggregate are the sample's.
    expect(out.issue_money_lists.map((l) => l.rejected_count)).toEqual([1, 1]);
    expect(out.issue_money_lists.map((l) => l.equal_treatment)).toEqual([
      { committees_listed: 0, people_named: {}, as_of: SOURCE_DATE },
      { committees_listed: 0, people_named: {}, as_of: SOURCE_DATE },
    ]);
  });

  it('a kept committee queued on a term in its own name is listed by that name', () => {
    const out = standIns(topicRows(), [
      queueOf(ISSUE, [fixtureQueueEntry(NAMED, 'FIXTURE ISRAEL POLICY PAC')]),
    ]);
    expect(out.entity_topic_links).toEqual([
      {
        source_key: `fec:${NAMED}|${ISSUE}`,
        entity_key: `fec:${NAMED}`,
        issue_id: ISSUE,
        basis: 'name',
        term: 'ISRAEL',
        quote: null,
        quote_url: null,
        quote_read_on: null,
        saved_copy_sha256: null,
        connected_org_name: null,
        connected_org_source: null,
        status: 'listed',
        method: 'term_scan',
        reviewed_on: SOURCE_DATE,
      },
    ]);
    expect(out.issue_money_lists.map((l) => [l.issue_id, l.listed_count])).toEqual([
      [ISSUE, 1],
      [OTHER, 0],
    ]);
  });

  it("the term is the block's first that the name holds as whole words", () => {
    const rows = topicRows({
      issue_money_lists: [fixtureIssueList(ISSUE, { scan_terms: ['POLICY', 'ISRAEL'] })],
    });
    const out = standIns(rows, [
      queueOf(ISSUE, [
        fixtureQueueEntry(NAMED, 'FIXTURE ISRAEL POLICY PAC', {
          matches: [
            { term: 'ISRAEL', in: 'name' },
            { term: 'POLICY', in: 'name' },
            { term: 'ISRA', in: 'name' },
          ],
        }),
      ]),
    ]);
    expect(out.entity_topic_links.map((l) => l.term)).toEqual(['POLICY']);
  });

  it('identity names, registrations and connected-organisation matches stay off the list', () => {
    const out = standIns(topicRows(), [
      queueOf(ISSUE, [
        fixtureQueueEntry(NAMED, 'FIXTURE ISRAEL POLICY PAC', { identity_name: true }),
        fixtureQueueEntry(NAMED_TWO, 'FIXTURE ISRAEL ACTION FUND', {
          matches: [{ term: 'ISRAEL', in: 'connected_org' }],
          connected_org_name: 'FIXTURE ISRAEL ORGANISATION',
          connected_org_source: 'bulk_cm',
        }),
      ]),
      queueOf(OTHER, [
        fixtureQueueEntry(NAMED, 'FIXTURE ISRAEL POLICY PAC', {
          matches: [],
          labour_registration: true,
          method: 'registration_queue',
        }),
      ]),
    ]);
    expect(out.entity_topic_links).toEqual([]);
    expect(out.issue_money_lists.map((l) => l.listed_count)).toEqual([0, 0]);
  });

  it('an entry queued for another reason is no stand-in', () => {
    const out = standIns(topicRows(), [
      queueOf(ISSUE, [
        fixtureQueueEntry(NAMED, 'FIXTURE ISRAEL POLICY PAC', { reason: 'quote_ungrounded' }),
      ]),
    ]);
    expect(out.entity_topic_links).toEqual([]);
  });

  it('a committee outside the sample is never listed', () => {
    const out = standIns(topicRows(), [
      queueOf(ISSUE, [fixtureQueueEntry('C99000299', 'FIXTURE ISRAEL OUTSIDE PAC')]),
    ]);
    expect(out.entity_topic_links).toEqual([]);
  });

  it('a party committee is never a stand-in', () => {
    const party = fixtureCommittee(NAMED, {
      name_as_filed: 'FIXTURE ISRAEL POLICY PAC',
      fec_committee_type: 'Y',
    });
    const out = standIns(topicRows({ donor_entities: [party] }), [
      queueOf(ISSUE, [fixtureQueueEntry(NAMED, 'FIXTURE ISRAEL POLICY PAC')]),
    ]);
    expect(out.entity_topic_links).toEqual([]);
  });

  it("the equal-treatment aggregate is the sample's", () => {
    const people = [1, 2, 3];
    const rows = topicRows({
      finance_filer_links: people.map((n) => campaign(n)),
      money_person_cycles: people.map((n) =>
        fixturePersonCycle({ personKey: personKey(n), cycle: 2026, committeeId: committeeOf(n) }),
      ),
      money_receipts: [
        fixtureContribution({
          cycle: 2026,
          recipient: committeeOf(1),
          giver: NAMED,
          channel: 'direct',
          cents: 500_000,
          file: 1000701,
        }),
        fixtureContribution({
          cycle: 2026,
          recipient: committeeOf(2),
          giver: NAMED_TWO,
          channel: 'direct',
          cents: 500_000,
          file: 1000702,
        }),
        // Under the row floor: names no one.
        fixtureContribution({
          cycle: 2026,
          recipient: committeeOf(3),
          giver: NAMED_TWO,
          channel: 'direct',
          cents: 50_000,
          file: 1000702,
        }),
      ],
    });
    const sample = baseSampleFrom({
      people: [
        { source_key: personKey(1), party: 'democratic' },
        { source_key: personKey(2), party: 'republican' },
        { source_key: personKey(3), party: 'republican' },
      ],
      officeholders: [],
      offices: [],
      filings: [],
    });
    const out = standIns(
      rows,
      [
        queueOf(ISSUE, [
          fixtureQueueEntry(NAMED, 'FIXTURE ISRAEL POLICY PAC'),
          fixtureQueueEntry(NAMED_TWO, 'FIXTURE ISRAEL ACTION FUND'),
        ]),
      ],
      partyOfBase(sample),
    );
    const list = out.issue_money_lists.find((l) => l.issue_id === ISSUE);
    expect(list?.listed_count).toBe(2);
    expect(list?.equal_treatment).toEqual({
      committees_listed: 2,
      people_named: { democratic: 1, republican: 1 },
      as_of: SOURCE_DATE,
    });
  });

  it('topic lines are live in the sample', () => {
    const rows = topicRows();
    expect(rows.money_scopes[0]?.topic_lines_live).toBe(false);
    expect(standIns(rows, []).money_scopes.map((scope) => scope.topic_lines_live)).toEqual([true]);
  });
});

describe('the topic revision', () => {
  const files = (names: string[]) =>
    names.map((name) => ({ name }) as unknown as KindManifest['files'][number]);

  it('an older revision, or a source without both topic files, is refused', () => {
    expect(() => {
      checkTopicRevision({
        schema_revision: 13,
        files: files(['entity_topic_links', 'issue_money_lists']),
      });
    }).toThrow('revision_below_14');
    expect(() => {
      checkTopicRevision({ schema_revision: 15, files: files(['issue_money_lists']) });
    }).toThrow('revision_below_14');
    expect(() => {
      checkTopicRevision({
        schema_revision: 14,
        files: files(['entity_topic_links', 'issue_money_lists']),
      });
    }).not.toThrow();
  });
});

describe('sampleChecks', () => {
  it("the sample's own gate results replace four copied checks", () => {
    const source: KindManifest['checks'] = [
      { name: 'topic_lines_queue_open', passed: true, detail: 'not live' },
      { name: 'topic_references', passed: true, detail: 'checked 19; failed 0' },
      { name: 'money_gate_01', passed: true, detail: 'checked 900 rows' },
      { name: 'money_gate_10', passed: true, detail: 'no topic links' },
      { name: 'money_gate_11', passed: true, detail: 'checked 1; failed 0' },
      { name: 'fec_reader_selftest', passed: true, detail: '{"committees":4}' },
      { name: 'personal_data', passed: true, detail: 'checked 900 rows' },
    ];
    const own = [
      { name: 'topic_lines_queue_open', passed: true, detail: 'every queue closed' },
      { name: 'topic_references', passed: true, detail: 'checked 20; failed 0' },
      { name: 'money_gate_01', passed: true, detail: 'checked 12 rows' },
      { name: 'money_gate_10', passed: true, detail: 'checked 1; failed 0' },
      { name: 'money_gate_11', passed: true, detail: 'checked 1 live; failed 0' },
      { name: 'personal_data', passed: true, detail: 'checked 12 rows' },
    ];
    expect(sampleChecks(source, own)).toEqual([
      own[0],
      own[1],
      source[2],
      own[3],
      own[4],
      source[5],
      source[6],
    ]);
  });

  it('a topic check the source lacks is added after the rest', () => {
    const own = [
      'money_gate_10',
      'money_gate_11',
      'topic_lines_queue_open',
      'topic_references',
    ].map((name) => ({ name, passed: true, detail: 'own' }));
    const out = sampleChecks([{ name: 'money_gate_01', passed: true, detail: 'source' }], own);
    expect(out.map((check) => [check.name, check.detail])).toEqual([
      ['money_gate_01', 'source'],
      ['money_gate_10', 'own'],
      ['money_gate_11', 'own'],
      ['topic_lines_queue_open', 'own'],
      ['topic_references', 'own'],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// The records sample (steps 7 to 10)

const RECORDS_DATE = '2026-12-08';

/** The records fixture world as a bundle publishes it: no direction below `directed` (INV-79). */
function recordsBundleRows(): FinalRows {
  const { US, NC } = fixtureScopeRows();
  const out = {} as Record<RecordsFileName, unknown[]>;
  for (const name of RECORDS_FILES_R7) out[name] = [];
  const merged = {
    ...(out as FinalRows),
    record_bodies: [...US.record_bodies, ...NC.record_bodies],
    issue_families: issueFamilyRows(fixtureRubric()),
    measures: [...US.measures, ...NC.measures],
    measure_versions: [...US.measure_versions, ...NC.measure_versions],
    measure_labels: [...US.measure_labels, ...NC.measure_labels],
    measure_sponsors: [...US.measure_sponsors, ...NC.measure_sponsors],
    roll_calls: [...US.roll_calls, ...NC.roll_calls],
    member_votes: [...US.member_votes, ...NC.member_votes],
    record_body_members: [...US.record_body_members, ...NC.record_body_members],
    position_claims: [...US.position_claims, ...NC.position_claims],
  };
  const recalled = new Set(merged.record_bodies.map((body) => body.source_key));
  return { ...merged, ...applyVisibility(merged, recalled) };
}

const KEPT_RECORDS_PEOPLE: ReadonlySet<string> = new Set([FM1, FM2, FM3]);

function stageOutputDirections(): Map<string, 'advances' | 'reverses' | null> {
  const { US } = fixtureScopeRows();
  return new Map(US.measure_labels.map((l) => [l.source_key, l.yes_means]));
}

describe('the records sample', () => {
  it('a source with every kept body off has no listed body', () => {
    const bodies = recordsBundleRows().record_bodies;
    expect(hasListedBody(bodies)).toBe(true);
    expect(hasListedBody(bodies.map((b) => ({ ...b, stage: 'off' as const })))).toBe(false);
    expect(hasListedBody([{ source_key: 'legistar:fixture', stage: 'listed' as const }])).toBe(
      false,
    );
  });

  it('only kept people in kept bodies are selected, with the rows they reference', () => {
    const rows = selectRecordsRows(recordsBundleRows(), KEPT_RECORDS_PEOPLE);
    expect(rows.record_bodies.map((b) => b.source_key)).toEqual([
      'us-house',
      'us-senate',
      'nc-house',
      'nc-senate',
    ]);
    expect(rows.member_votes.some((vote) => vote.person_key === FM4)).toBe(false);
    expect(rows.record_body_members.map((m) => m.person_key).sort()).toEqual([FM1, FM2, FM3]);
    // The NC roll call only FM4 voted on is left out, and with it its measure.
    expect(rows.roll_calls.every((rc) => rc.body_key.startsWith('us-'))).toBe(true);
    expect(rows.measures.every((m) => m.scope === 'US')).toBe(true);
    expect(rows.issue_families).toHaveLength(issueFamilyRows(fixtureRubric()).length);
    expect(rows.override_resolutions).toEqual([]);
  });

  it('records: kept bodies become directed with labels audited', () => {
    const selected = selectRecordsRows(recordsBundleRows(), KEPT_RECORDS_PEOPLE);
    // The listed Senate's label carries no direction in the bundle.
    expect(
      selected.measure_labels.find((l) => l.source_key === fixtureLabel.L6)?.yes_means,
    ).toBeNull();
    expect([...directionsNeeded(selected, RECORDS_DATE)]).toEqual([['US', [fixtureLabel.L6]]]);

    const treated = treatRecordsRows(selected, {
      standInDate: RECORDS_DATE,
      directions: stageOutputDirections(),
    });
    const senate = treated.record_bodies.find((b) => b.source_key === 'us-senate');
    expect(senate).toMatchObject({
      stage: 'directed',
      audit_status: 'passed',
      audited_on: RECORDS_DATE,
      directed_on: RECORDS_DATE,
    });
    // An off body stays off.
    expect(treated.record_bodies.find((b) => b.source_key === 'nc-house')?.stage).toBe('off');
    expect(treated.measure_labels.every((l) => l.status === 'audited')).toBe(true);
    const l6 = treated.measure_labels.find((l) => l.source_key === fixtureLabel.L6);
    expect(l6).toMatchObject({ status: 'audited', yes_means: 'advances' });
    // A tagged label of the directed House keeps its direction and is audited on the source's date.
    expect(treated.measure_labels.find((l) => l.source_key === fixtureLabel.L5)).toMatchObject({
      status: 'audited',
      yes_means: 'advances',
      audited_on: RECORDS_DATE,
    });

    // A label null in the stage output keeps null.
    const without = treatRecordsRows(selected, {
      standInDate: RECORDS_DATE,
      directions: new Map([[fixtureLabel.L6, null]]),
    });
    expect(
      without.measure_labels.find((l) => l.source_key === fixtureLabel.L6)?.yes_means,
    ).toBeNull();
    const absent = treatRecordsRows(selected, { standInDate: RECORDS_DATE, directions: new Map() });
    expect(
      absent.measure_labels.find((l) => l.source_key === fixtureLabel.L6)?.yes_means,
    ).toBeNull();
  });

  it('records: claims come from the preview mode of claims.ts', () => {
    const rows = treatRecordsRows(selectRecordsRows(recordsBundleRows(), KEPT_RECORDS_PEOPLE), {
      standInDate: RECORDS_DATE,
      directions: stageOutputDirections(),
    });
    const input: ClaimRows = {
      families: rows.issue_families,
      versions: rows.measure_versions,
      labels: rows.measure_labels,
      rollCalls: rows.roll_calls,
      memberVotes: rows.member_votes,
      members: rows.record_body_members,
      measures: rows.measures,
      sponsors: rows.measure_sponsors,
    };
    const expected = rows.record_bodies
      .filter((body) => body.stage === 'directed')
      .flatMap((body) => [
        ...buildVoteClaims(body, input, { mode: 'preview', fairnessSigned: false }).claims,
        ...buildSponsorshipClaims(body, input, { mode: 'preview' }),
      ])
      .sort((a, b) => Buffer.compare(Buffer.from(a.source_key), Buffer.from(b.source_key)));
    const claims = sampleClaims(rows);
    expect(claims).toEqual(expected);
    // The Senate, listed in the source, now has its former member's claim.
    expect(claims.some((c) => c.body_key === 'us-senate' && c.person_key === FM3)).toBe(true);
    expect(
      claims
        .filter((c) => c.body_key === 'us-house')
        .map((c) => c.person_key)
        .sort(),
    ).toEqual(expect.arrayContaining([FM1, FM2]));
  });

  it('the per-body checks of bodies the sample does not keep are dropped', () => {
    const checks = [
      { name: 'records_gate_01', passed: true, detail: 'x' },
      { name: 'motion_rules:us-house', passed: true, detail: 'directed' },
      { name: 'motion_rules:tx-house', passed: true, detail: 'off' },
      { name: 'recall:tx-house', passed: true, detail: 'off' },
      { name: 'people_missing:tx-house', passed: true, detail: '0' },
      { name: 'people_missing:us-house', passed: true, detail: '0' },
    ];
    expect(recordsSampleChecks(checks, ['us-house']).map((c) => c.name)).toEqual([
      'records_gate_01',
      'motion_rules:us-house',
      'people_missing:us-house',
    ]);
  });
});
