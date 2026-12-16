// New Hampshire's MEDSL district strings. Senate districts are numbered (`001`); House districts are
// numbered within their county (`BELKNAP 001`, TIGER's "State House District Belknap 01"). The 2022
// file writes House districts by number alone (`001`), which names no county, so those strings stay
// unplaced; so does a floterial district that TIGER does not draw. The state has no label table of
// its own, so the past vintage's names place each string.
import { namedRule } from './names.ts';
import type { MedslDistrictRule } from './names.ts';

export const medslDistrict: MedslDistrictRule = namedRule({});
