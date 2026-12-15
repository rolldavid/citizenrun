// The MEDSL label rules by state (PIPE-results-money step 3, D-313): a state listed here places the
// `district` string of its legislative rows through its rule, and a string the rule cannot place is
// reported `label`; every other state reads the string as a district number.
import { medslDistrict as ak } from './ak.ts';
import { medslDistrict as id } from './id.ts';
import { medslDistrict as ma } from './ma.ts';
import { medslDistrict as md } from './md.ts';
import { medslDistrict as mn } from './mn.ts';
import { medslDistrict as nd } from './nd.ts';
import { medslDistrict as nh } from './nh.ts';
import type { MedslDistrictRule } from './names.ts';
import { medslDistrict as sd } from './sd.ts';
import { medslDistrict as vt } from './vt.ts';

export type { LabelFeature, MedslChamber, MedslDistrictRule, MedslPlace } from './names.ts';

/** The label rules, by postal code. */
export const MEDSL_LABEL_RULES: Readonly<Record<string, MedslDistrictRule>> = Object.freeze({
  AK: ak,
  ID: id,
  MA: ma,
  MD: md,
  MN: mn,
  ND: nd,
  NH: nh,
  SD: sd,
  VT: vt,
});

/** The state's label rule, or null when its strings are district numbers. */
export function medslLabelRule(state: string): MedslDistrictRule | null {
  return Object.hasOwn(MEDSL_LABEL_RULES, state) ? (MEDSL_LABEL_RULES[state] ?? null) : null;
}
