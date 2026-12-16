// Every New Hampshire fixture, by office family in the family order (statewide, counties, municipal,
// schools, special districts, courts, party; D-950). The state test runs them all through the
// composed module with the state's own holidays (RSA 288:1 and 288:2, applied by RSA 652:18, II).
// The special-districts, courts and party families have no fixture: a village district sets its own
// meeting day (RSA 670:1), the voters elect no judge, and a party's county committee is chosen at a
// convention with no filing deadline (RSA 667:22).
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../types.ts';
import { NH_COUNTIES_FIXTURES, NH_COUNTIES_STATE_TEST_CASES } from './counties/index.ts';
import { NH_COURTS_FIXTURES } from './courts/index.ts';
import { NH_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { NH_PARTY_FIXTURES, NH_PARTY_STATE_TEST_CASES } from './party/index.ts';
import { NH_SCHOOLS_DECLARED_RULES, NH_SCHOOLS_FIXTURES } from './schools/index.ts';
import { NH_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { NH_STATEWIDE_FIXTURES } from './statewide/index.ts';

export {
  NH_COUNTIES_FIXTURES,
  NH_COURTS_FIXTURES,
  NH_MUNICIPAL_FIXTURES,
  NH_PARTY_FIXTURES,
  NH_SCHOOLS_DECLARED_RULES,
  NH_SCHOOLS_FIXTURES,
  NH_SPECIAL_DISTRICTS_FIXTURES,
  NH_STATEWIDE_FIXTURES,
};

/** Every fixture of every family, in the family order. */
export const NH_FIXTURES: readonly RulesFixture[] = [
  ...NH_STATEWIDE_FIXTURES,
  ...NH_COUNTIES_FIXTURES,
  ...NH_MUNICIPAL_FIXTURES,
  ...NH_SCHOOLS_FIXTURES,
  ...NH_SPECIAL_DISTRICTS_FIXTURES,
  ...NH_COURTS_FIXTURES,
  ...NH_PARTY_FIXTURES,
];

/**
 * The statewide family's roll declarations, as its family test declares them (its fixture folder
 * exports none): neither the filing period nor the nomination papers can move.
 */
export const NH_STATEWIDE_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nh.nh_partisan.party_primary',
    trackSet: 'nh_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'RSA 655:14: the filing period closes on the Friday of the week after the first Wednesday in June (8 to 14 June), and from 2028 (2026, 44:4) after the first Friday in March (8 to 14 March). No legal holiday of RSA 288:1 or observed Monday of RSA 288:2 falls on a Friday in those ranges (Memorial Day and Labor Day are Mondays, Independence Day is 4 July), so RSA 652:18, II never moves the day',
    },
  },
  {
    id: 'nh.nh_partisan.independent',
    trackSet: 'nh_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'RSA 655:14-a and 655:41, I: the declaration of intent closes with the filing period (a Friday, 8 to 14 June, or 8 to 14 March from 2028), and nomination papers are due to the supervisors on the Wednesday 5 weeks before the September primary (5 to 11 August), or from 2028 on the Friday 5 weeks before the June primary (7 to 13 May). No legal holiday of RSA 288:1 or observed Monday of RSA 288:2 falls on those weekdays in those ranges, so RSA 652:18, II never moves them',
    },
  },
];

/**
 * The counties family's roll declarations, as its family test declares them (its fixture folder
 * exports none): the filing period and the independents' papers never move.
 */
export const NH_COUNTIES_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nh.nh_county_partisan.party_primary',
    trackSet: 'nh_county_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The filing period runs from the first Wednesday in June (June 1 to 7) to the Friday of the following week (June 10 to 16), and from 2028 from the first Friday in March (March 1 to 7) to the next Friday (March 8 to 14); no federal legal public holiday and no New Hampshire legal holiday (RSA 288:1) falls on a Wednesday or Friday in those ranges.',
    },
  },
  {
    id: 'nh.nh_county_partisan.independent',
    trackSet: 'nh_county_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'The declarations of intent share the party filing period (a Wednesday June 1 to 7 to a Friday June 10 to 16; from 2028 Fridays March 1 to 14), and the nomination papers are due on the Wednesday five weeks before the September primary (August 5 to 11) or, from 2028, the Friday five weeks before the June primary (May 7 to 13); no federal or New Hampshire legal holiday falls on a Wednesday or Friday in those ranges (Labor Day is a Monday).',
    },
  },
];

/**
 * The municipal family's roll declaration, as its family test declares it (its fixture folder
 * exports none): the town filing period never moves.
 */
export const NH_MUNICIPAL_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nh.nh_muni_town_ballot.nonpartisan',
    trackSet: 'nh_muni_town_ballot',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The second Tuesday of March falls on 8 to 14 March, so the seventh Wednesday before it falls on 19 to 26 January and the Friday of the following week on 28 January to 4 February; no legal holiday of the State (RSA 288:1) or the nation falls on a Wednesday or a Friday in those spans',
    },
  },
];

/**
 * Every family's roll declarations, in the family order (the special-districts, courts and party
 * families declare none: no fixture exercises a track of theirs).
 */
export const NH_DECLARED_RULES: readonly RuleDeclaration[] = [
  ...NH_STATEWIDE_DECLARED_RULES,
  ...NH_COUNTIES_DECLARED_RULES,
  ...NH_MUNICIPAL_DECLARED_RULES,
  ...NH_SCHOOLS_DECLARED_RULES,
];

/**
 * Every case the families left for the state test: none. No published date of a fixture moved over
 * a New Hampshire holiday the federal list lacks (each family record's "Cases for the state test").
 */
export const NH_STATE_TEST_CASES: readonly string[] = [
  ...NH_COUNTIES_STATE_TEST_CASES,
  ...NH_PARTY_STATE_TEST_CASES,
];
