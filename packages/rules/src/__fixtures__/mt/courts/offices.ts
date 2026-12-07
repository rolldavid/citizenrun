// The court offices Montana's courts fixtures run the module on, as data/templates/mt/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

export const BEAVERHEAD_2022_URL =
  'https://beaverheadcounty.org/wp-content/uploads/2022/01/2022-Descriptinve-Candidate-Filing-Information-update-3.pdf';

/**
 * Beaverhead County's justice of the peace: the county's 2022 candidate filing information lists the
 * office with a four-year term, which stands here for the office's derived cycle (D-942).
 */
export const JUSTICE_OF_THE_PEACE_BEAVERHEAD: FixtureOffice = {
  templateKey: 'justice-of-the-peace',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '30001',
  partisan: false,
  population: null,
  termYears: 4,
  schedule: 'mt_court_jp',
  trackSet: 'mt_court_judicial',
  derivedCycle: {
    first: 2022,
    every: 4,
    citation: {
      citation: 'Beaverhead County, 2022 Candidate Filing Information',
      sourceUrl: BEAVERHEAD_2022_URL,
      quote: 'JUSTICE OF THE PEACE 4 Year Term',
      validFrom: '2022-01-01',
      validTo: null,
    },
  },
};

/** The chief justice of the supreme court, elected in November 2024. */
export const CHIEF_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-chief-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: false,
  population: null,
  termYears: 8,
  schedule: 'mt_court_supreme',
  trackSet: 'mt_court_judicial',
};

/** Supreme Court Justice No. 4, elected on 3 November 2026. */
export const JUSTICE_4: FixtureOffice = {
  ...CHIEF_JUSTICE,
  templateKey: 'supreme-court-justice-4',
};
