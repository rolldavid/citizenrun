// North Dakota's MEDSL district strings. Districts are numbered (`002`); the House districts the
// current plan splits are written with a letter (`04A` in 2024, `04a` in 2022), TIGER's "State House
// District 4A". The state has no label table of its own, so the past vintage's names place each
// string.
import { namedRule } from './names.ts';
import type { MedslDistrictRule } from './names.ts';

export const medslDistrict: MedslDistrictRule = namedRule({});
