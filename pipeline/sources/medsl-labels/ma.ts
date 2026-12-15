// Massachusetts's MEDSL district strings (D-313). Every legislative district is named: the 2022
// file writes `EIGHTEENTH ESSEX DISTRICT` and `BARNSTABLE, DUKES & NANTUCKET DISTRICT`, the 2024
// file `18TH ESSEX` and `BARNSTABLE, DUKES AND NANTUCKET`, where TIGER names the districts
// `18th Essex District` and `Barnstable-Dukes-Nantucket District`. The wave's label table gives the
// GEOID of each name; the past vintage confirms it by name.
import { MA_LOWER, MA_UPPER } from '../openstates-districts/ma.ts';
import { keyedTable, namedRule } from './names.ts';
import type { MedslDistrictRule } from './names.ts';

export const medslDistrict: MedslDistrictRule = namedRule({
  table: keyedTable(MA_UPPER, MA_LOWER),
});
