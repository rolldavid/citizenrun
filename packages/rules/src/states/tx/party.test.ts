// Texas's party family (D-950, D-951). Its offices name only ids the base module exports
// (`tx_party_primary`, `tx_party_office`), so the family has no rules part of its own: its fixtures
// and cases run on the base composed with no part, under the base's holidays (Election Code § 1.006).
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { TX_PARTY_FIXTURES } from '../../__fixtures__/tx/party/index.ts';
import {
  COUNTY_CHAIR,
  PRECINCT_CHAIR,
  PRIMARY_PARTIES,
} from '../../__fixtures__/tx/party/offices.ts';
import { composeStateRules } from '../../compose.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { txBaseRules } from './base.ts';

/** The ids this family's template entries name, all the base's (D-951 item 5). */
const PARTY_SCHEDULES = ['tx_party_primary'];
const PARTY_TRACK_SETS = ['tx_party_office'];

const rules = composeStateRules({
  state: 'TX',
  holidays: (year) => txBaseRules.holidays(year),
  base: txBaseRules,
  parts: [],
});

const precinctChair: OfficeRef = fixtureOffice('TX', PRECINCT_CHAIR, 'precinct chair');
const countyChair: OfficeRef = fixtureOffice('TX', COUNTY_CHAIR, 'county chair');

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'tx.tx_party_office.party_primary',
    trackSet: 'tx_party_office',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'county and precinct chairs file by the primary deadline of § 172.023(a), the second Monday in December (8 to 14 December), a day no holiday of § 1.006 reaches',
    },
  },
];

runStateRulesSuite({
  state: 'TX',
  rules,
  fixtures: TX_PARTY_FIXTURES,
  declaredRules,
  officialHosts: ['sos.texas.gov', 'tcss.legis.texas.gov'],
  // Only a party's own primary voters elect its chairs (§ 171.022(a)); no independent files for a
  // party office (PIPE-rules-fixtures rule 2), so no type of this family is a partisan office type.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
});

/** The one item of a list; fails the case when there is none or more than one. */
function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

describe('Texas party family', () => {
  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/tx/party.yaml names exactly these ids.
    for (const id of [...PARTY_SCHEDULES, ...PARTY_TRACK_SETS]) {
      expect(id.startsWith('tx_party_')).toBe(true);
    }
    for (const id of PARTY_SCHEDULES) {
      expect(txBaseRules.schedules).toContain(id);
    }
    for (const id of PARTY_TRACK_SETS) {
      expect(txBaseRules.trackSets).toContain(id);
    }
    const named = new Set(
      TX_PARTY_FIXTURES.flatMap((f) => [
        ...f.contests.map((c) => c.office.schedule),
        ...f.cases.map((c) => c.office.trackSet),
      ]),
    );
    expect([...named].sort()).toEqual([...PARTY_SCHEDULES, ...PARTY_TRACK_SETS].sort());
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of TX_PARTY_FIXTURES) {
        for (const contest of fixture.contests) {
          const office = fixtureOffice('TX', contest.office, contest.id);
          for (const out of rules.contests({ office, year: contest.year })) {
            const kinds = rules
              .filingTracks({
                office,
                contest: { date: out.date, kind: out.kind, party: out.party },
              })
              .map((track) => track.track);
            expect(new Set(kinds).size).toBe(kinds.length);
            // A runoff takes no new filing; the primary has the party-primary track only.
            expect(kinds).toEqual(out.kind === 'primary' ? ['party_primary'] : []);
          }
        }
      }
    });
  });

  it('run plans pass the shared check', () => {
    // The base's run-plan table answers both party office types (no campaign treasurer step:
    // a chair is a party officer, § 161.005(a-1)).
    const generic = [
      ['check_eligibility', 'always', null],
      ['choose_ballot_line', 'partisan', null],
      ['collect_signatures', 'signatures', 'petition_due'],
      ['prepare_declaration', 'always', 'closes_on'],
      ['pay_filing_fee', 'fee', 'closes_on'],
      ['file_paperwork', 'always', 'closes_on'],
      ['confirm_on_ballot', 'always', null],
    ];
    for (const officeTypeId of ['party-precinct-committee', 'party-committee']) {
      for (const on of ['2025-12-01', '2027-12-01']) {
        const plan = rules.runPlan(officeTypeId, 'party_primary', on);
        expect(plan, `${officeTypeId} ${on}`).not.toBeNull();
        if (plan === null) continue;
        expect(() => {
          assertRunPlanTemplate(plan, 'TX');
        }).not.toThrow();
        expect(plan.steps.map((s) => [s.id, s.when, s.anchor])).toEqual(generic);
        expect(plan.steps.map((s) => s.id)).not.toContain('register_committee');
        const declaration = plan.steps.find((s) => s.id === 'prepare_declaration');
        expect(declaration?.formKinds).toEqual(['declaration']);
        expect(declaration?.note?.ruleCitation).toMatch(/§ 141\.031/);
      }
    }
  });

  it('precinct chairs file from the published opening', async () => {
    await eachZone(() => {
      // 2028-primary-party-officers.fixtures.ts: "First day to file for a place on the Primary
      // ballot for precinct chair candidates. Tuesday, September 14, 2027" and "Monday, December
      // 13, 2027 at 6:00 PM". § 172.023(b): the 90th day before the deadline.
      const contest: ContestRef = { date: '2028-03-07', kind: 'primary', party: 'republican' };
      const track = only(rules.filingTracks({ office: precinctChair, contest }));
      expect(track.track).toBe('party_primary');
      expect(track.opensOn?.value).toBe('2027-09-14');
      expect(track.opensOn?.citation.citation).toBe('Tex. Elec. Code § 172.023(b)');
      expect(track.closesOn.value).toBe('2027-12-13');
      expect(track.closesTime?.value).toBe('18:00');
      expect(track.whereToFile?.value).toBe(
        'the county chair or the secretary, if any, of the county executive committee',
      );
      expect(track.whereToFile?.citation.citation).toBe('Tex. Elec. Code § 172.022(a)');
      // § 172.021(b), as amended in 2025: no fee may be asked of a chair.
      expect(track.fee?.value).toEqual({ kind: 'none' });
      // The county chair opens with every other primary office, the 30th day before.
      const county = only(rules.filingTracks({ office: countyChair, contest }));
      expect(county.opensOn?.value).toBe('2027-11-13');
    });
  });

  it('party officer contests are per party', async () => {
    await eachZone(() => {
      for (const office of [precinctChair, countyChair]) {
        const contests = rules.contests({ office, year: 2026 });
        const primaries = contests.filter((c) => c.kind === 'primary');
        expect(primaries.map((c) => [c.date, c.party])).toEqual(
          PRIMARY_PARTIES.map((party) => ['2026-03-03', party]),
        );
        for (const primary of primaries) {
          expect(primary.dateCitation.citation).toBe('Tex. Elec. Code § 41.007(a)');
        }
        // No general election for a party office, and no contest in an odd year.
        expect(contests.filter((c) => c.kind === 'general')).toEqual([]);
        expect(rules.contests({ office, year: 2027 })).toEqual([]);
      }
    });
  });

  it('only a chair the code puts to a majority has a runoff', async () => {
    await eachZone(() => {
      // § 171.022(a)(1) and (2) elect both the county chair and each precinct chair "by majority
      // vote", and (b) holds a runoff when no candidate has one: both offices have a runoff primary
      // per party, on the runoff primary date (§ 41.007(b); 2026-05-26 in the 2026 guide).
      for (const office of [precinctChair, countyChair]) {
        const runoffs = rules
          .contests({ office, year: 2026 })
          .filter((c) => c.kind === 'primary_runoff');
        expect(runoffs.map((c) => [c.date, c.party, c.electsOutright])).toEqual(
          PRIMARY_PARTIES.map((party) => ['2026-05-26', party, false]),
        );
        for (const runoff of runoffs) {
          expect(runoff.dateCitation.citation).toBe('Tex. Elec. Code § 41.007(b)');
        }
      }
    });
  });

  it('no independent track for a party office', async () => {
    await eachZone(() => {
      for (const office of [precinctChair, countyChair]) {
        for (let year = 2024; year <= 2030; year += 2) {
          for (const contest of rules.contests({ office, year })) {
            const kinds = rules.filingTracks({ office, contest }).map((t) => t.track);
            expect(kinds).not.toContain('independent');
            expect(kinds).not.toContain('write_in');
          }
        }
        const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
        expect(rules.filingTracks({ office, contest: general })).toEqual([]);
      }
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const fixture of TX_PARTY_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const office = fixtureOffice('TX', fixtureCase.office, fixtureCase.id);
          for (const track of rules.filingTracks({ office, contest: fixtureCase.contest })) {
            if (track.closesTime === null) continue;
            // § 172.023(a): "not later than 6 p.m."
            expect(track.closesTime.citation.quote).toContain('6 p.m.');
            expect(track.closesTime.value).toBe('18:00');
          }
        }
      }
    });
  });

  it('the local canvass falls on the days the calendars publish', async () => {
    await eachZone(() => {
      // § 172.116(b): the second Thursday after the primary and after the runoff. The 2024 calendar:
      // "March 14, 2024 Local canvass of the primary election" and "June 6, 2024 Local canvass of
      // the runoff primary election"; the 2026 guide: "Thursday, March 12, 2026" and "Thursday,
      // June 4, 2026".
      const expected: Readonly<Record<string, string>> = {
        '2024-03-05': '2024-03-14',
        '2024-05-28': '2024-06-06',
        '2026-03-03': '2026-03-12',
        '2026-05-26': '2026-06-04',
      };
      for (const office of [precinctChair, countyChair]) {
        for (const year of [2024, 2026]) {
          for (const contest of rules.contests({ office, year })) {
            const canvass = rules.certificationDate({ office, contest });
            expect(canvass?.value).toBe(expected[contest.date]);
            expect(canvass?.citation.citation).toMatch(/§ 172\.116\(b\)/);
          }
        }
      }
    });
  });
});
