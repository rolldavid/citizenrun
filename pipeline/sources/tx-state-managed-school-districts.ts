// Shared exclusion registry for Texas school districts governed by state-appointed boards of
// managers or TEA conservatorships rather than regular elected boards. Consumed by every school
// board reader (TEA AskTED, body pages, Diligent/vendor boards, and local directory placement)
// so state-managed appointees are never published as elected trustees.

export type TxStateManagedDistrict = {
  readonly teaNumber: string;
  readonly shortName: string;
  readonly fullName: string;
  readonly intervention: 'board_of_managers' | 'conservator';
};

/**
 * The eight Texas independent school districts under TEA board-of-managers or conservatorship
 * governance that must be held out of every elected school board reader.
 */
export const TX_STATE_MANAGED_SCHOOL_DISTRICTS: readonly TxStateManagedDistrict[] = Object.freeze([
  {
    teaNumber: '123910',
    shortName: 'Beaumont ISD',
    fullName: 'Beaumont Independent School District',
    intervention: 'conservator',
  },
  {
    teaNumber: '161921',
    shortName: 'Connally ISD',
    fullName: 'Connally Independent School District',
    intervention: 'conservator',
  },
  {
    teaNumber: '220905',
    shortName: 'Fort Worth ISD',
    fullName: 'Fort Worth Independent School District',
    intervention: 'board_of_managers',
  },
  {
    teaNumber: '101912',
    shortName: 'Houston ISD',
    fullName: 'Houston Independent School District',
    intervention: 'board_of_managers',
  },
  {
    teaNumber: '108912',
    shortName: 'La Joya ISD',
    fullName: 'La Joya Independent School District',
    intervention: 'board_of_managers',
  },
  {
    teaNumber: '220910',
    shortName: 'Lake Worth ISD',
    fullName: 'Lake Worth Independent School District',
    intervention: 'conservator',
  },
  {
    teaNumber: '204904',
    shortName: 'Shepherd ISD',
    fullName: 'Shepherd Independent School District',
    intervention: 'conservator',
  },
  {
    teaNumber: '015908',
    shortName: 'South San Antonio ISD',
    fullName: 'South San Antonio Independent School District',
    intervention: 'conservator',
  },
]);

/** Canonical 6-digit TEA district numbers of the 8 state-managed Texas school districts. */
export const TX_STATE_MANAGED_TEA_NUMBERS: ReadonlySet<string> = new Set(
  TX_STATE_MANAGED_SCHOOL_DISTRICTS.map((d) => d.teaNumber),
);

/** Upper-case short names matching TEA AskTED `District Name` values. */
export const TX_STATE_MANAGED_SHORT_NAMES: ReadonlySet<string> = new Set(
  TX_STATE_MANAGED_SCHOOL_DISTRICTS.map((d) => d.shortName.toUpperCase()),
);

/** Normalizes a Texas school district name for exact comparison across ISD/Independent School District spellings. */
export function normalizeTxSchoolDistrictName(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\b(?:board of trustees|school board|board of education)\s*$/u, '')
    .trim()
    .replace(/\bindependent school district\b/gu, 'isd')
    .replace(/\bi s d\b/gu, 'isd')
    .replace(/\s+/gu, ' ')
    .trim();
}

const NORMALIZED_STATE_MANAGED_NAMES: ReadonlySet<string> = new Set(
  TX_STATE_MANAGED_SCHOOL_DISTRICTS.flatMap((d) => [
    normalizeTxSchoolDistrictName(d.shortName),
    normalizeTxSchoolDistrictName(d.fullName),
  ]),
);

/**
 * The three Texas military-reservation school districts governed by appointed boards (never
 * elected school boards) that must be excluded from Texas school board page overrides and readers.
 */
export const TX_MILITARY_SCHOOL_DISTRICTS: readonly {
  readonly teaNumber: string;
  readonly shortName: string;
  readonly fullName: string;
}[] = Object.freeze([
  {
    teaNumber: '015906',
    shortName: 'Randolph Field ISD',
    fullName: 'Randolph Field Independent School District',
  },
  {
    teaNumber: '015913',
    shortName: 'Lackland ISD',
    fullName: 'Lackland Independent School District',
  },
  {
    teaNumber: '015914',
    shortName: 'Fort Sam Houston ISD',
    fullName: 'Fort Sam Houston Independent School District',
  },
]);

const TX_MILITARY_TEA_NUMBERS: ReadonlySet<string> = new Set(
  TX_MILITARY_SCHOOL_DISTRICTS.map((d) => d.teaNumber),
);

const NORMALIZED_MILITARY_NAMES: ReadonlySet<string> = new Set(
  TX_MILITARY_SCHOOL_DISTRICTS.flatMap((d) => [
    normalizeTxSchoolDistrictName(d.shortName),
    normalizeTxSchoolDistrictName(d.fullName),
    normalizeTxSchoolDistrictName(d.shortName.replace(/^Fort\s+/u, 'Ft ')),
    normalizeTxSchoolDistrictName(d.fullName.replace(/^Fort\s+/u, 'Ft ')),
  ]),
);

/**
 * Returns true when a Texas school district is one of the 3 military-reservation appointed school
 * boards (Randolph Field ISD, Lackland ISD, Fort Sam Houston ISD).
 */
export function isTxMilitarySchoolDistrict(input: {
  readonly state?: string | null;
  readonly unitName?: string | null;
  readonly teaDistrictNumber?: string | null;
}): boolean {
  if (
    input.state !== undefined &&
    input.state !== null &&
    input.state.trim().toUpperCase() !== 'TX'
  ) {
    return false;
  }
  const teaNum = input.teaDistrictNumber?.trim();
  if (teaNum !== undefined && teaNum !== '' && TX_MILITARY_TEA_NUMBERS.has(teaNum)) {
    return true;
  }
  const rawName = input.unitName?.trim();
  if (rawName === undefined || rawName === '') return false;
  return NORMALIZED_MILITARY_NAMES.has(normalizeTxSchoolDistrictName(rawName));
}

/**
 * Returns true when a school district is one of the 8 Texas districts under TEA state management
 * (board of managers or conservatorship) and must be excluded from elected school board readers.
 */
export function isTxStateManagedSchoolDistrict(input: {
  readonly state?: string | null;
  readonly unitName?: string | null;
  readonly teaDistrictNumber?: string | null;
}): boolean {
  if (
    input.state !== undefined &&
    input.state !== null &&
    input.state.trim().toUpperCase() !== 'TX'
  ) {
    return false;
  }
  const teaNum = input.teaDistrictNumber?.trim();
  if (teaNum !== undefined && teaNum !== '' && TX_STATE_MANAGED_TEA_NUMBERS.has(teaNum)) {
    return true;
  }
  const rawName = input.unitName?.trim();
  if (rawName === undefined || rawName === '') return false;
  return NORMALIZED_STATE_MANAGED_NAMES.has(normalizeTxSchoolDistrictName(rawName));
}
