// Minnesota's MEDSL district strings (D-313). Senate districts are numbered (`001`); each holds two
// House districts written with the Senate number and a letter (`01A`, "State House District 1A").
// The wave's label table gives each label its GEOID; the past vintage confirms it.
import { toGeoid } from '../openstates-districts/mn.ts';
import { namedRule } from './names.ts';
import type { MedslDistrictRule } from './names.ts';

export const medslDistrict: MedslDistrictRule = namedRule({ table: toGeoid });
