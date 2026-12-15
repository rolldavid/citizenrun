// The Vermont special-district offices the family's fixtures are stated for: the Edward Farrar
// Utility District's commissioners (24 V.S.A. App. ch. 705, § 5), in Washington County.
import type { OfficeRef, RulesFixture } from '../../../types.ts';

type FixtureOffice = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;
type Contest = RulesFixture['contests'][number];

export const OFFICES = {
  efudOneYear: {
    templateKey: 'efud-commissioners-one-year',
    officeTypeId: 'water-district-board',
    jurisdictionKind: 'special_district',
    schedule: 'vt_district_efud_meeting',
    trackSet: 'vt_district_efud_ballot',
    termYears: 1,
    staggerGroup: null,
    countyGeoid: '50023',
    partisan: null,
    payAnnualCents: null,
    population: null,
  },
  efudThreeYear: {
    templateKey: 'efud-commissioners-three-year',
    officeTypeId: 'water-district-board',
    jurisdictionKind: 'special_district',
    schedule: 'vt_district_efud_meeting',
    trackSet: 'vt_district_efud_ballot',
    termYears: 3,
    staggerGroup: 'A',
    countyGeoid: '50023',
    partisan: null,
    payAnnualCents: null,
    population: null,
  },
} as const satisfies Record<string, FixtureOffice>;

/** The annual meeting of `year` on `date`, at which both commissioner offices are elected. */
export function efudMeetingContests(year: number, date: string, quote: string): Contest[] {
  const y = String(year);
  const expect = [{ date, kind: 'general', party: null }] as const;
  return [
    { id: `vt-${y}-efud-one-year`, office: OFFICES.efudOneYear, year, expect, quote },
    { id: `vt-${y}-efud-three-year`, office: OFFICES.efudThreeYear, year, expect, quote },
  ];
}
