// Maryland's MEDSL district strings (D-313). Each Senate district is numbered (`001`); the House of
// Delegates is elected from the whole district where it is undivided (`003`, "State Legislative
// District 3") and from lettered subdistricts where it is divided (`01A`, "State Legislative
// Subdistrict 1A"). The wave's label table gives each label its GEOID; the past vintage confirms it.
import { toGeoid } from '../openstates-districts/md.ts';
import { namedRule } from './names.ts';
import type { MedslDistrictRule } from './names.ts';

export const medslDistrict: MedslDistrictRule = namedRule({ table: toGeoid });
