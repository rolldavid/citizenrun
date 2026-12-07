import { medianCents } from '@citizenrun/shared/funding';
import { KindManifestSchema } from '@citizenrun/shared/kinds';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import type { MoneyRows } from '../money/bundle-rows.ts';
import { emptyMoneyRows } from '../money/bundle-rows.ts';
import {
  fixtureCandidateLink,
  fixtureCommittee,
  fixtureCommitteeLink,
  fixtureContribution,
  fixtureFundedBy,
  fixtureGroupComparison,
  fixtureName,
  fixtureOrganisation,
  fixtureSmallGroup,
  fixtureSpenderFiler,
  fixtureSpending,
} from './__fixtures__/sample-kinds/zz-build.ts';
import {
  SampleKindsSchema,
  baseSampleFrom,
  keptPeople,
  recomputeComparisons,
  sampleManifest,
  selectMoneyRows,
} from './sample-kinds.ts';
import type { BaseSample } from './sample-kinds.ts';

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
  it('kinds: money is accepted', () => {
    expect(SampleKindsSchema.parse('money')).toEqual(['money']);
  });

  it('kinds: records and unknown values are refused', () => {
    for (const value of ['records', 'money,money', 'cash', '', 'money,records']) {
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
