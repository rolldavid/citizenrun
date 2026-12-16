import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { RI_DECLARED_RULES, RI_FIXTURES } from '../__fixtures__/ri/index.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { OfficeRef, RulesFixture, TrackKind } from '../types.ts';
import { riRules } from './ri.ts';
import { riCountiesPart } from './ri/counties.ts';
import { riCourtsPart } from './ri/courts.ts';
import { riHolidays } from './ri/holidays.ts';
import { riMunicipalPart } from './ri/municipal.ts';
import { riPartyPart } from './ri/party.ts';
import { riSchoolsPart } from './ri/schools.ts';
import { riSpecialDistrictsPart } from './ri/special-districts.ts';
import { riStatewidePart } from './ri/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  riStatewidePart,
  riCountiesPart,
  riMunicipalPart,
  riSchoolsPart,
  riSpecialDistrictsPart,
  riCourtsPart,
  riPartyPart,
] as const;

runStateRulesSuite({
  state: 'RI',
  rules: riRules,
  fixtures: RI_FIXTURES,
  declaredRules: RI_DECLARED_RULES,
  officialHosts: [
    'www.ri.gov',
    'providenceri.gov',
    'vote.sos.ri.gov',
    'elections.ri.gov',
    'webserver.rilegislature.gov',
    'rilegislature.gov',
  ],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'attorney-general',
    'state-treasurer',
    'us-senate',
    'us-house',
    'state-senate',
    'state-house',
    'mayor',
    'city-council',
    'township-board',
    'township-officer',
    'trial-judge',
  ],
  partyPrimaryExempt: false,
});

const office = (fixture: RulesFixture['cases'][number]['office'], id: string): OfficeRef =>
  fixtureOffice('RI', fixture, id);

describe('Rhode Island composed rules', () => {
  it('one track of each kind', async () => {
    await eachZone(() => {
      let checked = 0;
      for (const fixture of RI_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = riRules
            .filingTracks({
              office: office(fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
          checked += 1;
        }
        for (const contest of fixture.contests) {
          const o = office(contest.office, contest.id);
          for (const out of riRules.contests({ office: o, year: contest.year })) {
            const kinds = riRules
              .filingTracks({
                office: o,
                contest: { date: out.date, kind: out.kind, party: out.party },
              })
              .map((t) => t.track);
            expect(new Set(kinds).size, contest.id).toBe(kinds.length);
            checked += 1;
          }
        }
      }
      expect(checked).toBeGreaterThan(30);
    });
  });

  it('every run plan passes the shared check', async () => {
    await eachZone(() => {
      const kinds: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('RI', part, riHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of kinds) {
            const template = riRules.runPlan(officeTypeId, kind, '2026-04-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-04-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'RI');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(10);
    });
  });
});
