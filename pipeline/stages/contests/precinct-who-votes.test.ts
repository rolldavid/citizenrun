import { describe, expect, it } from 'vitest';
import { loadBoundarySources, loadWholeUnitDistricts } from '../../lib/data-files.ts';
import {
  classifyPrecinctWhoVotes,
  diffWholeUnitRegistry,
  type PrecinctContestObservation,
} from './precinct-who-votes.ts';

function makePrecincts(count: number, prefix = 'P'): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}${String(i + 1)}`);
}

describe('precinct whole-unit vs district detector', () => {
  it('classifies residency-district seats voted in all shared precincts as whole_unit', () => {
    const all = makePrecincts(20);
    const observations: PrecinctContestObservation[] = [
      {
        state: 'ZZ',
        unitKey: 'census:900001',
        unitName: 'Sample County',
        officeType: 'county-commission',
        electionDate: '2026-11-03',
        districtLabel: '1',
        precincts: all,
        votes: 18_500,
        wholeUnitPrecincts: all,
        wholeBodyVotes: 20_000,
      },
      {
        state: 'ZZ',
        unitKey: 'census:900001',
        unitName: 'Sample County',
        officeType: 'county-commission',
        electionDate: '2026-11-03',
        districtLabel: '2',
        precincts: all,
        votes: 18_100,
        wholeUnitPrecincts: all,
        wholeBodyVotes: 20_000,
      },
    ];
    const [result] = classifyPrecinctWhoVotes(observations);
    expect(result?.classification).toBe('whole_unit');
    expect(result?.meanPairwiseOverlap).toBe(1);
    expect(result?.labels).toEqual(['1', '2']);
  });

  it('guard 1: classifies disjoint district precinct sets as district', () => {
    const all = makePrecincts(20);
    const observations: PrecinctContestObservation[] = [
      {
        state: 'ZZ',
        unitKey: 'census:900002',
        unitName: 'Split County',
        officeType: 'county-commission',
        electionDate: '2026-11-03',
        districtLabel: '1',
        precincts: all.slice(0, 5),
        votes: 4_800,
        wholeUnitPrecincts: all,
        wholeBodyVotes: 20_000,
      },
      {
        state: 'ZZ',
        unitKey: 'census:900002',
        unitName: 'Split County',
        officeType: 'county-commission',
        electionDate: '2026-11-03',
        districtLabel: '2',
        precincts: all.slice(5, 10),
        votes: 4_900,
        wholeUnitPrecincts: all,
        wholeBodyVotes: 20_000,
      },
    ];
    const [result] = classifyPrecinctWhoVotes(observations);
    expect(result?.classification).toBe('district');
    expect(result?.meanPairwiseOverlap).toBe(0);
  });

  it('guard 2: catches small-precinct districts that share precincts but have low vote share vs whole body', () => {
    // A 3-precinct county where all 3 precincts are split across districts 1 and 2:
    // pairwise precinct overlap is 100%, yet each district receives ~30% of whole-county votes.
    const all = makePrecincts(3);
    const wholeVotesByPrecinct = { P1: 1_000, P2: 1_000, P3: 1_000 };
    const observations: PrecinctContestObservation[] = [
      {
        state: 'ZZ',
        unitKey: 'census:900003',
        unitName: 'Small Precinct County',
        officeType: 'county-commission',
        electionDate: '2026-11-03',
        districtLabel: '1',
        precincts: all,
        votes: 950,
        wholeUnitPrecincts: all,
        wholeBodyVotes: 3_000,
        wholeBodyVotesByPrecinct: wholeVotesByPrecinct,
      },
      {
        state: 'ZZ',
        unitKey: 'census:900003',
        unitName: 'Small Precinct County',
        officeType: 'county-commission',
        electionDate: '2026-11-03',
        districtLabel: '2',
        precincts: all,
        votes: 980,
        wholeUnitPrecincts: all,
        wholeBodyVotes: 3_000,
        wholeBodyVotesByPrecinct: wholeVotesByPrecinct,
      },
    ];
    const [result] = classifyPrecinctWhoVotes(observations);
    expect(result?.meanPairwiseOverlap).toBe(1);
    expect(result?.classification).toBe('district');
  });

  it('guard 3: divides school boards by school-district precincts rather than whole-county precincts', () => {
    // County has 30 precincts, but this independent city school district covers only 6 precincts.
    // Both residency districts appear in all 6 school-district precincts with ~90% of school-district votes.
    const countyPrecincts = makePrecincts(30);
    const schoolPrecincts = countyPrecincts.slice(0, 6);
    const refVotesByPrecinct: Record<string, number> = {};
    for (const p of countyPrecincts) refVotesByPrecinct[p] = 1_000;

    const observations: PrecinctContestObservation[] = [
      {
        state: 'ZZ',
        unitKey: 'census:900004',
        unitName: 'River City Schools',
        officeType: 'school-board',
        electionDate: '2026-11-03',
        districtLabel: 'East',
        precincts: schoolPrecincts,
        votes: 5_400,
        wholeUnitPrecincts: countyPrecincts,
        wholeBodyVotes: 30_000,
        wholeBodyVotesByPrecinct: refVotesByPrecinct,
      },
      {
        state: 'ZZ',
        unitKey: 'census:900004',
        unitName: 'River City Schools',
        officeType: 'school-board',
        electionDate: '2026-11-03',
        districtLabel: 'West',
        precincts: schoolPrecincts,
        votes: 5_350,
        wholeUnitPrecincts: countyPrecincts,
        wholeBodyVotes: 30_000,
        wholeBodyVotesByPrecinct: refVotesByPrecinct,
      },
    ];
    const [result] = classifyPrecinctWhoVotes(observations);
    expect(result?.classification).toBe('whole_unit');
    expect(result?.minPrecinctShare).toBe(1);
    expect(result?.minVoteShare).toBeGreaterThan(0.85);
  });

  it('guard 4: uses only the newest election date and reports registry changes', () => {
    const all = makePrecincts(12);
    const observations: PrecinctContestObservation[] = [
      // Earlier 2024 vote was whole-unit
      {
        state: 'NC',
        unitKey: 'census:171197',
        unitName: 'Cherryville city',
        officeType: 'city-council',
        electionDate: '2024-11-05',
        districtLabel: '1',
        precincts: all,
        votes: 5_500,
        wholeUnitPrecincts: all,
        wholeBodyVotes: 6_000,
      },
      {
        state: 'NC',
        unitKey: 'census:171197',
        unitName: 'Cherryville city',
        officeType: 'city-council',
        electionDate: '2024-11-05',
        districtLabel: '2',
        precincts: all,
        votes: 5_400,
        wholeUnitPrecincts: all,
        wholeBodyVotes: 6_000,
      },
      // Newer 2028 vote switched to single-member districts
      {
        state: 'NC',
        unitKey: 'census:171197',
        unitName: 'Cherryville city',
        officeType: 'city-council',
        electionDate: '2028-11-07',
        districtLabel: '1',
        precincts: all.slice(0, 3),
        votes: 1_400,
        wholeUnitPrecincts: all,
        wholeBodyVotes: 6_000,
      },
      {
        state: 'NC',
        unitKey: 'census:171197',
        unitName: 'Cherryville city',
        officeType: 'city-council',
        electionDate: '2028-11-07',
        districtLabel: '2',
        precincts: all.slice(3, 6),
        votes: 1_450,
        wholeUnitPrecincts: all,
        wholeBodyVotes: 6_000,
      },
    ];
    const results = classifyPrecinctWhoVotes(observations);
    expect(results).toHaveLength(1);
    expect(results[0]?.electionDate).toBe('2028-11-07');
    expect(results[0]?.classification).toBe('district');

    const diff = diffWholeUnitRegistry(results, [
      {
        state: 'NC',
        jurisdiction_key: 'census:171197',
        office_type: 'city-council',
        unit_name: 'Cherryville city',
        source_url: 'https://example.invalid/nc-results',
        verified_on: '2026-12-29',
      },
    ]);
    expect(diff).toHaveLength(1);
    expect(diff[0]?.kind).toBe('removed');
    expect(diff[0]?.detected).toBe('district');
  });

  it('data/whole-unit-districts.yaml holds the 196 verified boards without Pinellas FL or Gastonia NC', async () => {
    const entries = await loadWholeUnitDistricts();
    expect(entries).toHaveLength(196);

    // Pinellas FL (districts 4-7 voted by district alone) and Gastonia NC (ward vote since 2025) stay out.
    expect(entries.some((e) => e.state === 'FL' && /pinellas/i.test(e.unit_name))).toBe(false);
    expect(entries.some((e) => e.state === 'NC' && /gastonia/i.test(e.unit_name))).toBe(false);
    expect(entries.some((e) => e.state === 'NC' && /watauga/i.test(e.unit_name))).toBe(false);

    // Currituck NC notes the 2028 transition to district voting.
    const currituck = entries.find(
      (e) => e.state === 'NC' && e.unit_geoid === '37053' && e.office_type === 'county-commission',
    );
    expect(currituck?.note).toContain('2028');

    // Washington county commissions note primary-by-district / general-by-county.
    const waEntries = entries.filter((e) => e.state === 'WA');
    expect(waEntries).toHaveLength(16);
    expect(
      waEntries.every((e) => /primary/i.test(e.note ?? '') && /countywide/i.test(e.note ?? '')),
    ).toBe(true);

    // No single-member district boundary source conflicts with a countywide residency-district board.
    const boundaries = await loadBoundarySources();
    const wholeGeoids = new Set<string>();
    for (const entry of entries) {
      if (entry.unit_geoid !== undefined) {
        wholeGeoids.add(`${entry.unit_geoid}|${entry.office_type}`);
      }
    }
    for (const boundary of boundaries) {
      if (boundary.voters === 'whole_unit') continue;
      const geoid = boundary.county_geoid ?? boundary.place_geoid ?? boundary.school_geoid;
      if (geoid === undefined) continue;
      for (const officeType of boundary.office_types ?? []) {
        expect(
          wholeGeoids.has(`${geoid}|${officeType}`),
          `boundary ${boundary.key} collides with whole-unit-districts.yaml`,
        ).toBe(false);
      }
    }
  });
});
