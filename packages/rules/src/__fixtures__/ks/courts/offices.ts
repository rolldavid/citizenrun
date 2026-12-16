// The court offices the courts family's fixtures run the rules on, with every OfficeRef key the
// part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

const PARTISAN = 'ks_court_partisan';
const RETENTION = 'ks_court_retention';

function judge(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  termYears: number,
  countyGeoid: string | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: countyGeoid === null ? 'state' : 'county',
    schedule,
    trackSet: schedule,
    termYears,
    staggerGroup: null,
    countyGeoid,
    partisan: schedule === PARTISAN,
    payAnnualCents: null,
    population: null,
  };
}

/** The 18th Judicial District (Sedgwick County), which elects its judges on the party ballot. */
export const SEDGWICK_JUDGE = judge('district-judge-district-18', 'trial-judge', PARTISAN, 4, null);
/** Wallace County's district magistrate judge, in the 15th Judicial District (elected). */
export const WALLACE_MAGISTRATE = judge(
  'district-magistrate-judge-district-15',
  'trial-judge',
  PARTISAN,
  4,
  '20199',
);
/** The 10th Judicial District (Johnson County), under nonpartisan selection. */
export const JOHNSON_JUDGE = judge('district-judge-district-10', 'trial-judge', RETENTION, 4, null);
/** The 28th Judicial District (Saline and Ottawa counties), under nonpartisan selection. */
export const SALINE_JUDGE = judge('district-judge-district-28', 'trial-judge', RETENTION, 4, null);
/** Ottawa County's district magistrate judge, in the 28th Judicial District (retained). */
export const OTTAWA_MAGISTRATE = judge(
  'district-magistrate-judge-district-28',
  'trial-judge',
  RETENTION,
  4,
  '20143',
);
export const SUPREME_COURT = judge(
  'supreme-court-justice',
  'state-appellate-judge',
  RETENTION,
  6,
  null,
);
export const COURT_OF_APPEALS = judge(
  'court-of-appeals-judge',
  'state-appellate-judge',
  RETENTION,
  4,
  null,
);

/** The partisan filers whose deadlines the fixtures reproduce. */
export const PARTISAN_FILERS: readonly FixtureOffice[] = [SEDGWICK_JUDGE, WALLACE_MAGISTRATE];
