import { describe, expect, it } from 'vitest';
import { IL_PARTY_FIXTURES } from '../../__fixtures__/il/party/index.ts';
import { WARD_OR_TOWNSHIP_COMMITTEEPERSON } from '../../__fixtures__/il/party/offices.ts';
import { composeStateRules } from '../../compose.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { ilBaseRules } from './base.ts';
import {
  IL_PARTY_COUNTY_CHAIR,
  IL_PARTY_KEY_CYCLES,
  IL_PARTY_NO_FILING,
  IL_PARTY_WARD_TOWNSHIP,
  WARD_OR_TOWNSHIP_KEY,
  ilPartyPart,
} from './party.ts';

const OFFICIAL_HOSTS = [
  'cookcountyclerkil.gov',
  'dekalbcountyclerkil.gov',
  'menardcountyil.gov',
  'peoriaelections.gov',
  'ilga.gov',
];

/** The Illinois module's State holidays (10 ILCS 5/1-6(b)). */
const holidays = (year: number) => ilBaseRules.holidays(year);
/** The part with the registered module's holidays (D-951). */
const partRules = partRulesForTest('IL', ilPartyPart, holidays);
/** The part over the base module, whose `il_precinct_committee` gives the committeepersons' tracks. */
const composedRules = composeStateRules({
  state: 'IL',
  holidays,
  base: ilBaseRules,
  parts: [ilPartyPart],
});

const cookOffice: OfficeRef = fixtureOffice(
  'IL',
  WARD_OR_TOWNSHIP_COMMITTEEPERSON,
  'cook committeepersons',
);

describe('the party part alone', () => {
  // The part gives contests only: each fixture's cases run on the base module's track set below.
  runStateRulesSuite({
    state: 'IL',
    rules: partRules,
    fixtures: IL_PARTY_FIXTURES.map((fixture) => ({ ...fixture, cases: [] })),
    declaredRules: [],
    officialHosts: OFFICIAL_HOSTS,
    // A committeeperson is chosen at the primary only: no independent filer exists (10 ILCS 5/7-8(b)).
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

const committeeDeclaration: RuleDeclaration = {
  id: 'il.il_precinct_committee.party_primary',
  trackSet: 'il_precinct_committee',
  track: 'party_primary',
  rolled: {
    never: true,
    fields: ['closesOn'],
    reason:
      'P.A. 103-586 puts the committeeperson petitions 141 to 134 days before the third Tuesday in March: the Mondays 25 to 31 October and 1 to 7 November, which no State holiday of 10 ILCS 5/1-6(b) reaches; the earlier 113 to 106 days gave Mondays 22 November to 5 December; the 2022 close was fixed on Monday 14 March',
  },
};

describe('the party part over the base module', () => {
  runStateRulesSuite({
    state: 'IL',
    rules: composedRules,
    fixtures: IL_PARTY_FIXTURES,
    declaredRules: [committeeDeclaration],
    officialHosts: OFFICIAL_HOSTS,
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

describe('Illinois party part', () => {
  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/il/party.yaml names each id.
    expect(ilPartyPart.family).toBe('party');
    expect([...ilPartyPart.schedules, ...ilPartyPart.trackSets]).toEqual([
      IL_PARTY_WARD_TOWNSHIP,
      IL_PARTY_COUNTY_CHAIR,
      IL_PARTY_NO_FILING,
    ]);
    for (const id of [...ilPartyPart.schedules, ...ilPartyPart.trackSets]) {
      expect(id.startsWith('il_party_')).toBe(true);
    }
    // No id of the part is one the base module already exports; primary-ballot schedules have fixture contests.
    for (const id of ilPartyPart.schedules) {
      expect(ilBaseRules.schedules).not.toContain(id);
    }
    expect(
      IL_PARTY_FIXTURES.some((f) =>
        f.contests.some((c) => c.office.schedule === IL_PARTY_WARD_TOWNSHIP),
      ),
    ).toBe(true);
    expect(
      partRules.contests({
        office: {
          ...cookOffice,
          templateKey: 'county-chair',
          schedule: IL_PARTY_COUNTY_CHAIR,
          trackSet: IL_PARTY_NO_FILING,
        },
        year: 2026,
      }),
    ).toEqual([]);
  });

  it('one track of each kind', () => {
    for (const fixture of IL_PARTY_FIXTURES) {
      for (const contest of fixture.contests) {
        const office = fixtureOffice('IL', contest.office, contest.id);
        for (const out of composedRules.contests({ office, year: contest.year })) {
          const kinds = composedRules
            .filingTracks({ office, contest: { date: out.date, kind: out.kind, party: out.party } })
            .map((track) => track.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(['party_primary', 'write_in']);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    // The part answers no office type's run plan: the base module's established-party plan serves.
    expect(ilPartyPart.runPlanOfficeTypes).toEqual([]);
    expect(ilPartyPart.runPlan('party-committee', 'party_primary', '2026-01-01')).toBeNull();
    const tracks: TrackKind[] = ['party_primary'];
    for (const officeTypeId of ['party-committee', 'party-precinct-committee']) {
      for (const track of tracks) {
        const plan = composedRules.runPlan(officeTypeId, track, '2026-01-01');
        expect(plan).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'IL');
          }).not.toThrow();
        }
      }
    }
  });

  it("Cook County's committeepersons are elected at every general primary, townships and wards in turn", () => {
    // 10 ILCS 5/7-8(b): townships from 1970 and wards from 1972, every 4 years; the general primary
    // is the third Tuesday in March (2A-1.1(a)), and was 28 June in 2022 (2A-1.1b(k)). Worked by
    // hand: 1 March 2028 is a Wednesday, so its third Tuesday is 21 March; 1 March 2030 is a
    // Friday, so 19 March.
    const expected: Record<number, string> = {
      2022: '2022-06-28',
      2024: '2024-03-19',
      2026: '2026-03-17',
      2028: '2028-03-21',
      2030: '2030-03-19',
    };
    for (let year = 2022; year <= 2031; year += 1) {
      const contests = partRules.contests({ office: cookOffice, year });
      const date = expected[year];
      if (date === undefined) {
        expect(contests).toEqual([]);
        continue;
      }
      expect(
        contests.map(({ date: d, kind, party, electsOutright }) => [
          d,
          kind,
          party,
          electsOutright,
        ]),
      ).toEqual([
        [date, 'primary', 'democratic', true],
        [date, 'primary', 'republican', true],
      ]);
    }
    const cycles = IL_PARTY_KEY_CYCLES[WARD_OR_TOWNSHIP_KEY] ?? [];
    const township = cycles.find((cycle) => cycle.quote.includes('township committeeperson'));
    const ward = cycles.find((cycle) => cycle.quote.includes('ward committeeperson'));
    expect([township?.first, township?.every, ward?.first, ward?.every]).toEqual([
      1970, 4, 1972, 4,
    ]);
    expect([township?.citation, ward?.citation]).toEqual(['10 ILCS 5/7-8(b)', '10 ILCS 5/7-8(b)']);
  });

  it('a key with no cited cycle gets no contest, and an unserved year throws', () => {
    const other: OfficeRef = { ...cookOffice, templateKey: 'precinct-committeeperson' };
    expect(partRules.contests({ office: other, year: 2026 })).toEqual([]);
    expect(() => partRules.contests({ office: cookOffice, year: 2021 })).toThrow(RangeError);
    expect(() =>
      ilPartyPart.contests(
        { office: { ...cookOffice, schedule: 'il_general_primary' }, year: 2026 },
        holidays,
      ),
    ).toThrow(RangeError);
  });

  it('the committeepersons file with the county clerk and no primary has a certification day', () => {
    const contest: ContestRef = { date: '2026-03-17', kind: 'primary', party: 'republican' };
    const [primary] = composedRules.filingTracks({ office: cookOffice, contest });
    expect(primary?.whereToFile?.value).toBe('the county clerk');
    expect(primary?.whereToFile?.citation.citation).toBe('10 ILCS 5/7-12');
    expect(composedRules.certificationDate({ office: cookOffice, contest })).toBeNull();
    expect(ilPartyPart.filingTracks({ office: cookOffice, contest }, holidays)).toEqual([]);
  });
});
