// The county offices on ga_county_partisan the counties family's fixtures run the rules on, with
// every OfficeRef key the part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(
  templateKey: string,
  officeTypeId: string,
  countyGeoid: string,
  staggerGroup: string | null,
  termYears: number | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'ga_county_partisan',
    trackSet: 'ga_county_partisan',
    termYears,
    staggerGroup,
    countyGeoid,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Fulton County (13121): the chairman of its Board of Commissioners, on the 2022 cycle. */
export const FULTON_COMMISSION_CHAIRMAN = countyOffice(
  'fulton-commission-chairman',
  'county-commission',
  '13121',
  'A',
  4,
);

/** Clayton County (13063): its sheriff, elected for four years on the 2024 cycle. */
export const CLAYTON_SHERIFF = countyOffice('sheriff', 'sheriff', '13063', 'A', 4);

/** Rockdale County (13247): its tax commissioner, clerk of superior court and coroner, on the 2024 cycle. */
export const ROCKDALE_TAX_COMMISSIONER = countyOffice(
  'tax-commissioner',
  'county-treasurer',
  '13247',
  'A',
  4,
);
export const ROCKDALE_CLERK = countyOffice(
  'clerk-of-superior-court',
  'county-row-other',
  '13247',
  'A',
  4,
);
export const ROCKDALE_CORONER = countyOffice('coroner', 'county-row-other', '13247', 'A', null);

/** DeKalb County (13089): its chief executive officer, elected at large for four years. */
export const DEKALB_CHIEF_EXECUTIVE = countyOffice(
  'dekalb-chief-executive-officer',
  'county-executive',
  '13089',
  null,
  4,
);

/** Cobb County (13067): its commission, on the placeholder entry, with seats up in 2026. */
export const COBB_COMMISSION = countyOffice(
  'county-commission-placeholder',
  'county-commission',
  '13067',
  null,
  null,
);

/** Cobb County (13067): its solicitor-general, on the 2026 cycle. */
export const COBB_SOLICITOR_GENERAL = countyOffice(
  'cobb-solicitor-general',
  'district-attorney',
  '13067',
  'A',
  null,
);

/** One office of each partisan county office type the fixtures exercise. */
export const PARTISAN_FIXTURE_OFFICES: readonly FixtureOffice[] = [
  FULTON_COMMISSION_CHAIRMAN,
  CLAYTON_SHERIFF,
  ROCKDALE_TAX_COMMISSIONER,
  ROCKDALE_CLERK,
  COBB_SOLICITOR_GENERAL,
  DEKALB_CHIEF_EXECUTIVE,
];
