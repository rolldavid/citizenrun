// The fixture offices of Kentucky's statewide family: only the keys the part reads.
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
    trackSet: 'ky_partisan',
    staggerGroup,
  };
}

/** The constitutional officers, elected in 2023, 2027 and every four years (Ky. Const. § 95). */
export const GOVERNOR = office('governor', 'governor', 'ky_statewide', 'A');
export const LIEUTENANT_GOVERNOR = office(
  'lieutenant-governor',
  'statewide-executive-other',
  'ky_statewide',
  'A',
);
export const ATTORNEY_GENERAL = office('attorney-general', 'attorney-general', 'ky_statewide', 'A');
export const SECRETARY_OF_STATE = office(
  'secretary-of-state',
  'secretary-of-state',
  'ky_statewide',
  'A',
);
export const TREASURER = office('state-treasurer', 'state-treasurer', 'ky_statewide', 'A');
export const AUDITOR = office(
  'auditor-of-public-accounts',
  'statewide-executive-other',
  'ky_statewide',
  'A',
);
export const AGRICULTURE_COMMISSIONER = office(
  'commissioner-of-agriculture',
  'statewide-executive-other',
  'ky_statewide',
  'A',
);
/** A senator of an even-numbered district (group A: elected in 2026 and 2030). */
export const SENATOR_EVEN = office('state-senate', 'state-senate', 'ky_legislature', 'A');
/** A senator of an odd-numbered district (group B: elected in 2024 and 2028). */
export const SENATOR_ODD = office('state-senate', 'state-senate', 'ky_legislature', 'B');
/** A state representative, elected every even year. */
export const REPRESENTATIVE = office('state-house', 'state-house', 'ky_legislature', 'A');
/** A member of the U.S. House, elected every even year. */
export const US_REPRESENTATIVE = office('us-house', 'us-house', 'ky_federal', null);
/** A U.S. Senator (one seat is on the ballot in 2026). */
export const US_SENATOR = office('us-senate', 'us-senate', 'ky_federal', null);

/** The officers nominated at the primary (the Lieutenant Governor is designated by the Governor's candidate). */
export const NOMINATED_OFFICERS: readonly FixtureOffice[] = [
  GOVERNOR,
  ATTORNEY_GENERAL,
  SECRETARY_OF_STATE,
  TREASURER,
  AUDITOR,
  AGRICULTURE_COMMISSIONER,
];

/** A case id's office part: the template key, with the Senate's group. */
export function officeLabel(of: FixtureOffice): string {
  if (of.officeTypeId !== 'state-senate') {
    return of.templateKey;
  }
  return of.staggerGroup === 'B' ? 'state-senate-odd' : 'state-senate-even';
}

/** The contests of a partisan office in a year: each party's primary, then the general. */
export function partisanContests(primary: IsoDate, general: IsoDate): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}

/** The party candidate's and the independent's cases of each office in one year's fixture. */
export function filerCases(input: {
  readonly year: number;
  readonly offices: readonly FixtureOffice[];
  readonly primary: ContestRef;
  readonly general: ContestRef;
  readonly party: FixtureTrackExpect;
  readonly independent: (of: FixtureOffice) => FixtureTrackExpect;
  readonly partyQuote: string;
  readonly independentQuote: (of: FixtureOffice) => string;
}): RulesFixture['cases'] {
  return input.offices.flatMap((of) => [
    {
      id: `ky-${String(input.year)}-${officeLabel(of)}-primary`,
      office: of,
      contest: input.primary,
      expect: [input.party],
      quote: input.partyQuote,
    },
    {
      id: `ky-${String(input.year)}-${officeLabel(of)}-independent`,
      office: of,
      contest: input.general,
      expect: [input.independent(of)],
      quote: input.independentQuote(of),
    },
  ]);
}

/** Whether an office is federal: its independent files no statement-of-candidacy form. */
export function isFederal(of: FixtureOffice): boolean {
  return of.officeTypeId === 'us-house' || of.officeTypeId === 'us-senate';
}
