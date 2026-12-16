// Alaska's MEDSL district strings. House districts are numbered (`001`); Senate districts are
// lettered (`A` to `T`), TIGER's "State Senate District A". The state has no label table of its
// own, so the past vintage's names place each string.
import { namedRule } from './names.ts';
import type { MedslDistrictRule } from './names.ts';

export const medslDistrict: MedslDistrictRule = namedRule({});
