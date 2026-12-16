// South Dakota's MEDSL district strings (D-313). Districts are numbered (`001`), except that House
// districts 26 and 28 are each split into two lettered districts (`26A`, "State House District
// 26A"). The wave's label table gives each label its GEOID; the past vintage confirms it.
import { toGeoid } from '../openstates-districts/sd.ts';
import { namedRule } from './names.ts';
import type { MedslDistrictRule } from './names.ts';

export const medslDistrict: MedslDistrictRule = namedRule({ table: toGeoid });
