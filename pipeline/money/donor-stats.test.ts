import { describe, expect, it } from 'vitest';
import { loadFundingFiles } from '../lib/data-files.ts';
import { repoRoot } from '../lib/paths.ts';
import {
  DonorStatsAccumulator,
  DonorStatsSnapshotSchema,
  MIN_DONOR_STATS_COUNT,
  SMALL_DONOR_CAP_CENTS,
  STATE_ITEMISATION_THRESHOLDS_CENTS,
  itemisationThresholdForScope,
  normaliseDonorKeyName,
  normaliseZip5,
} from './donor-stats.ts';
import type { DonorContributionTuple } from './donor-stats.ts';

function fiveDonors(amounts: readonly number[]): DonorContributionTuple[] {
  return amounts.map((amountCents, index) => ({
    normalizedDonorName: `DONOR ${String(index + 1)}`,
    zip5: `9810${String(index)}`,
    amountCents,
    isIndividual: true,
  }));
}

describe('DonorStatsAccumulator', () => {
  it('withholds all counts and averages when fewer than 5 contributions or fewer than 5 distinct donors', () => {
    const fourContributions = new DonorStatsAccumulator({
      scope: 'WA',
      individualUnitemisedCents: 15_000,
    });
    for (const tuple of fiveDonors([5_000, 10_000, 15_000, 20_000])) {
      fourContributions.addTuple(tuple);
    }
    expect(fourContributions.finish()).toEqual({
      scope: 'WA',
      itemisation_threshold_cents: 10_000,
      individual_contribution_count: null,
      distinct_itemised_donors: null,
      average_itemised_gift_cents: null,
      median_itemised_gift_cents: null,
      small_donor_contribution_count: null,
      small_donor_cents: null,
      small_donor_share_bp: null,
    });

    // Ten positive contributions from only 4 distinct donors must also be withheld.
    const fourDistinctDonors = new DonorStatsAccumulator('CA');
    for (let i = 0; i < 10; i += 1) {
      fourDistinctDonors.add(`REPEAT DONOR ${String(i % 4)}`, `9000${String(i % 4)}`, 10_000, true);
    }
    const withheld = fourDistinctDonors.finish();
    expect(withheld.individual_contribution_count).toBeNull();
    expect(withheld.distinct_itemised_donors).toBeNull();
    expect(withheld.average_itemised_gift_cents).toBeNull();
    expect(withheld.median_itemised_gift_cents).toBeNull();
    expect(withheld.small_donor_contribution_count).toBeNull();
    expect(withheld.small_donor_cents).toBeNull();
    expect(withheld.small_donor_share_bp).toBeNull();
  });

  it('computes exact odd and even medians, means, and distinct donor counts at or above the floor', () => {
    // Odd count (5 gifts, 5 distinct donors): [100, 200, 300, 400, 1000] dollars
    const oddAcc = new DonorStatsAccumulator('CA');
    for (const tuple of fiveDonors([100_000, 10_000, 40_000, 20_000, 30_000])) {
      oddAcc.addTuple(tuple);
    }
    const oddSnap = oddAcc.finish();
    expect(oddSnap).toEqual({
      scope: 'CA',
      itemisation_threshold_cents: 10_000,
      individual_contribution_count: 5,
      distinct_itemised_donors: 5,
      average_itemised_gift_cents: 40_000,
      median_itemised_gift_cents: 30_000,
      small_donor_contribution_count: 2,
      small_donor_cents: 30_000,
      small_donor_share_bp: 1_500,
    });

    // Even count (6 gifts across 5 distinct donors): [10_000, 15_000, 20_000, 30_000, 50_000, 75_000]
    const evenAcc = new DonorStatsAccumulator('NC');
    evenAcc.add('ALICE SMITH', '27601-1234', 10_000, true);
    evenAcc.add('alice   smith', '27601', 15_000, true); // same donor (normalised name + zip5)
    evenAcc.add('BOB JONES', '27602', 20_000, true);
    evenAcc.add('CAROL LEE', '27603', 30_000, true);
    evenAcc.add('DAN PARK', '27604', 50_000, true);
    evenAcc.add('EVA DIAZ', '27605', 75_000, true);
    const evenSnap = evenAcc.finish();
    expect(evenSnap.individual_contribution_count).toBe(6);
    expect(evenSnap.distinct_itemised_donors).toBe(5);
    expect(evenSnap.average_itemised_gift_cents).toBe(Math.round(200_000 / 6));
    expect(evenSnap.median_itemised_gift_cents).toBe(25_000);
    // NC threshold is $50 (< $200), so gifts <= $200 are 10_000, 15_000, 20_000 (count 3, sum 45_000)
    expect(evenSnap.small_donor_contribution_count).toBe(3);
    expect(evenSnap.small_donor_cents).toBe(45_000);
    expect(evenSnap.small_donor_share_bp).toBe(2_250);
  });

  it('computes federal small-donor share from individual_unitemised_cents and leaves count null', () => {
    const fed = new DonorStatsAccumulator({
      scope: 'federal',
      individualUnitemisedCents: 100_000,
    });
    // 5 itemised federal donors giving $250, $300, $500, $1,000, $1,950 = $4,000 itemised
    for (const tuple of fiveDonors([25_000, 30_000, 50_000, 100_000, 195_000])) {
      fed.addTuple(tuple);
    }
    const snap = fed.finish();
    expect(snap).toEqual({
      scope: 'federal',
      itemisation_threshold_cents: SMALL_DONOR_CAP_CENTS,
      individual_contribution_count: 5,
      distinct_itemised_donors: 5,
      average_itemised_gift_cents: 80_000,
      median_itemised_gift_cents: 50_000,
      small_donor_contribution_count: null,
      small_donor_cents: 100_000,
      // 100_000 / (400_000 + 100_000) = 20.00% = 2000 bp
      small_donor_share_bp: 2_000,
    });

    // Without unitemised dollars on federal, small-donor dollars and share stay null.
    const fedNoUnitemised = new DonorStatsAccumulator('federal');
    for (const tuple of fiveDonors([25_000, 30_000, 50_000, 100_000, 195_000])) {
      fedNoUnitemised.addTuple(tuple);
    }
    const noUnitemisedSnap = fedNoUnitemised.finish();
    expect(noUnitemisedSnap.small_donor_contribution_count).toBeNull();
    expect(noUnitemisedSnap.small_donor_cents).toBeNull();
    expect(noUnitemisedSnap.small_donor_share_bp).toBeNull();
  });

  it.each([
    { scope: 'WI', threshold: 0, unitemised: 0 },
    { scope: 'IA', threshold: 2_500, unitemised: 5_000 },
    { scope: 'PA', threshold: 5_000, unitemised: 10_000 },
    { scope: 'WA', threshold: 10_000, unitemised: 20_000 },
  ])(
    'combines itemised <= $200 gifts with unitemised dollars for low-threshold scope $scope ($$threshold)',
    ({ scope, threshold, unitemised }) => {
      const acc = new DonorStatsAccumulator({ scope, individualUnitemisedCents: unitemised });
      // 3 gifts <= $200 (50, 100, 200 = $350) + 2 gifts > $200 (500, 1150 = $1,650) -> $2,000 itemised
      for (const tuple of fiveDonors([5_000, 10_000, 20_000, 50_000, 115_000])) {
        acc.addTuple(tuple);
      }
      const snap = acc.finish();
      expect(snap.itemisation_threshold_cents).toBe(threshold);
      expect(snap.small_donor_contribution_count).toBe(3);
      expect(snap.small_donor_cents).toBe(35_000 + unitemised);
      expect(snap.small_donor_share_bp).toBe(
        Math.round(((35_000 + unitemised) * 10_000) / (200_000 + unitemised)),
      );
    },
  );

  it('excludes refunds, negative adjustments, zero amounts, and non-individual rows', () => {
    const acc = new DonorStatsAccumulator('VA');
    for (const tuple of fiveDonors([10_000, 20_000, 30_000, 40_000, 50_000])) {
      acc.addTuple(tuple);
    }
    // Refunds / negative adjustments / zero / non-integer / PACs must be ignored.
    acc.add('REFUND DONOR', '23219', -25_000, true);
    acc.add('ZERO DONOR', '23219', 0, true);
    acc.add('FLOAT DONOR', '23219', 12.5, true);
    acc.add('BLUE RIDGE PAC', '23219', 500_000, false);
    const snap = acc.finish();
    expect(snap.individual_contribution_count).toBe(5);
    expect(snap.distinct_itemised_donors).toBe(5);
    expect(snap.average_itemised_gift_cents).toBe(30_000);
    expect(snap.median_itemised_gift_cents).toBe(30_000);
    expect(snap.small_donor_contribution_count).toBe(2);
    expect(snap.small_donor_cents).toBe(30_000);
  });

  it('emits zero PII, discards hashes on finish(), and produces deterministic output across ephemeral salts', () => {
    const tuples: DonorContributionTuple[] = [
      {
        normalizedDonorName: 'JANE Q EXAMPLE',
        zip5: '98101',
        amountCents: 10_000,
        isIndividual: true,
      },
      {
        normalizedDonorName: 'JOHN R SAMPLE',
        zip5: '98102',
        amountCents: 20_000,
        isIndividual: true,
      },
      {
        normalizedDonorName: 'MARIA S TESTER',
        zip5: '98103',
        amountCents: 25_000,
        isIndividual: true,
      },
      {
        normalizedDonorName: 'DEVON T PERSON',
        zip5: '98104',
        amountCents: 50_000,
        isIndividual: true,
      },
      {
        normalizedDonorName: 'SAMIRA U VOTER',
        zip5: '98105',
        amountCents: 95_000,
        isIndividual: true,
      },
      // Same donor name in a different ZIP counts as distinct; same name + same ZIP deduplicates.
      {
        normalizedDonorName: 'JANE Q EXAMPLE',
        zip5: '98101',
        amountCents: 5_000,
        isIndividual: true,
      },
      {
        normalizedDonorName: 'JANE Q EXAMPLE',
        zip5: '98199',
        amountCents: 15_000,
        isIndividual: true,
      },
    ];

    const runA = new DonorStatsAccumulator('WA');
    const runB = new DonorStatsAccumulator('WA');
    for (const tuple of tuples) {
      runA.addTuple(tuple);
      runB.addTuple(tuple);
    }
    const snapA = runA.finish();
    const snapB = runB.finish();

    // Deterministic output across distinct random 32-byte salts.
    expect(snapA).toEqual(snapB);
    expect(snapA.distinct_itemised_donors).toBe(6);
    expect(snapA.individual_contribution_count).toBe(7);

    // Strictly validated by schema and contains zero PII or 64-char hex hashes.
    expect(DonorStatsSnapshotSchema.safeParse(snapA).success).toBe(true);
    const serialised = JSON.stringify(snapA);
    expect(serialised).not.toMatch(/JANE|JOHN|MARIA|DEVON|SAMIRA|98101|98199/i);
    expect(serialised).not.toMatch(/[0-9a-f]{64}/i);

    // Idempotent finish() and mutation refused once finished.
    expect(runA.finish()).toBe(snapA);
    expect(() => {
      runA.add('EXTRA DONOR', '98106', 10_000, true);
    }).toThrow('DonorStatsAccumulator already finished');
  });

  it('normalises donor names and ZIP codes cleanly and maps every configured scope', () => {
    expect(normaliseDonorKeyName('  José   García-López  ')).toBe('JOSE GARCIA LOPEZ');
    expect(normaliseZip5('98101-4421')).toBe('98101');
    expect(normaliseZip5(null)).toBe('');
    expect(MIN_DONOR_STATS_COUNT).toBe(5);
    expect(itemisationThresholdForScope('federal')).toBe(20_000);
    expect(itemisationThresholdForScope('ZZ')).toBeNull();

    const funding = loadFundingFiles(repoRoot());
    for (const scopeEntry of funding.scopes) {
      expect(
        Object.hasOwn(STATE_ITEMISATION_THRESHOLDS_CENTS, scopeEntry.scope),
        `missing itemisation threshold for ${scopeEntry.scope}`,
      ).toBe(true);
    }
  });
});
