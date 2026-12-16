// Idaho's MEDSL district strings (D-313). Each district elects one senator (`001`) and two
// representatives to seats A and B, which the 2022 file writes `1A` and the 2024 file `DISTRICT 1
// SEAT A`. TIGER draws the district once ("State House District 1"), so a House string gives the
// district and, as its position, the seat (A is 1, B is 2). A House string without a seat is
// unplaced. The wave's label table gives each label its GEOID; the past vintage confirms it.
import { toGeoid } from '../openstates-districts/id.ts';
import { labelKey, namedRule } from './names.ts';
import type { MedslChamber, MedslDistrictRule, ReadLabel } from './names.ts';

const SEAT = /^(?:DISTRICT )?0*(\d{1,2}) ?(?:SEAT )?([AB])$/;

function read(districtText: string, chamber: MedslChamber): ReadLabel | null {
  const text = districtText.trim().toUpperCase().replace(/\s+/g, ' ');
  if (chamber === 'sldu') {
    const key = labelKey(text);
    return { key, label: key, position: null };
  }
  const [, number, seat] = SEAT.exec(text) ?? [];
  if (number === undefined || seat === undefined) {
    return null;
  }
  const district = String(Number(number));
  return { key: district, label: `${district}${seat}`, position: seat === 'A' ? 1 : 2 };
}

export const medslDistrict: MedslDistrictRule = namedRule({ read, table: toGeoid });
