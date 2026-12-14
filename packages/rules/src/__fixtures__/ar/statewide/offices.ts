// The fixture offices of Arkansas's statewide family: only the keys the part reads.
import type {
  ContestRef,
  FixtureTrackExpect,
  IsoDate,
  OfficeRef,
  RulesFixture,
} from '../../../types.ts';

export type FixtureOffice = Partial<OfficeRef> &
  Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;

function office(
  templateKey: string,
  officeTypeId: string,
  schedule: string,
  staggerGroup: string | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    partisan: true,
    schedule,
    trackSet: 'ar_party',
    staggerGroup,
  };
}

/** The seven constitutional officers, elected in 2022, 2026 and each four years (Amendment 63, § 1). */
export const GOVERNOR = office('governor', 'governor', 'ar_preferential_primary', 'A');
export const LIEUTENANT_GOVERNOR = office(
  'lieutenant-governor',
  'statewide-executive-other',
  'ar_preferential_primary',
  'A',
);
export const ATTORNEY_GENERAL = office(
  'attorney-general',
  'attorney-general',
  'ar_preferential_primary',
  'A',
);
export const SECRETARY_OF_STATE = office(
  'secretary-of-state',
  'secretary-of-state',
  'ar_preferential_primary',
  'A',
);
export const TREASURER = office(
  'treasurer-of-state',
  'state-treasurer',
  'ar_preferential_primary',
  'A',
);
export const AUDITOR = office(
  'auditor-of-state',
  'statewide-executive-other',
  'ar_preferential_primary',
  'A',
);
export const LAND_COMMISSIONER = office(
  'commissioner-of-state-lands',
  'oil-gas-land-commission',
  'ar_preferential_primary',
  'A',
);
/** A senator of group A (the seventeen districts elected in 2022 and 2026). */
export const SENATOR_A = office('state-senate', 'state-senate', 'ar_senate', 'A');
/** A senator of group B (the eighteen districts elected in 2022, 2024 and 2028). */
export const SENATOR_B = office('state-senate', 'state-senate', 'ar_senate', 'B');
/** A state representative, elected every even year. */
export const REPRESENTATIVE = office('state-house', 'state-house', 'ar_preferential_primary', 'A');
/** A member of the U.S. House, elected every even year. */
export const US_REPRESENTATIVE = office('us-house', 'us-house', 'ar_preferential_primary', null);
/** A U.S. Senator (the seats are on the ballot in 2022 and 2026). */
export const US_SENATOR = office('us-senate', 'us-senate', 'ar_preferential_primary', null);

export const CONSTITUTIONAL_OFFICERS: readonly FixtureOffice[] = [
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  ATTORNEY_GENERAL,
  SECRETARY_OF_STATE,
  TREASURER,
  AUDITOR,
  LAND_COMMISSIONER,
];

/** A case id's office part: the template key, with the Senate's group. */
export function officeLabel(of: FixtureOffice): string {
  if (of.officeTypeId !== 'state-senate') {
    return of.templateKey;
  }
  return of.staggerGroup === 'B' ? 'state-senate-b' : 'state-senate-a';
}

/** The contests of a partisan office in a year: each party's preferential and general primary, then the general. */
export function partisanContests(
  preferential: IsoDate,
  generalPrimary: IsoDate,
  general: IsoDate,
): readonly ContestRef[] {
  return [
    { date: preferential, kind: 'primary', party: 'democratic' },
    { date: preferential, kind: 'primary', party: 'republican' },
    { date: generalPrimary, kind: 'primary_runoff', party: 'democratic' },
    { date: generalPrimary, kind: 'primary_runoff', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}

/** The party candidate's and the independent's cases of one office in one year's fixture. */
export function filerCases(input: {
  readonly year: number;
  readonly offices: readonly FixtureOffice[];
  readonly primary: ContestRef;
  readonly general: ContestRef;
  readonly party: FixtureTrackExpect;
  readonly independent: FixtureTrackExpect;
  readonly partyQuote: string;
  readonly independentQuote: string;
}): RulesFixture['cases'] {
  return input.offices.flatMap((of) => [
    {
      id: `ar-${String(input.year)}-${officeLabel(of)}-primary`,
      office: of,
      contest: input.primary,
      expect: [input.party],
      quote: input.partyQuote,
    },
    {
      id: `ar-${String(input.year)}-${officeLabel(of)}-independent`,
      office: of,
      contest: input.general,
      expect: [input.independent],
      quote: input.independentQuote,
    },
  ]);
}
