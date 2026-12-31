// Schemas and loaders for `data/tx-water-district-aliases.yaml` and `data/added-units.yaml`:
// verified Texas water district state-number & same-board deduplication aliases, and verified
// voter-elected special districts missing from the Census Government Units Listing across
// TX, CO, CT, OR, and MO.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SafeUrlSchema, text } from '@citizenrun/shared';
import { z } from 'zod';
import { dataFileLabel, deepFreeze } from './data-files-yaml.ts';
import { dataDir } from './paths.ts';
import { DataFileError, parseYamlWith, readYamlFile } from './yaml.ts';

export const TX_WATER_DISTRICT_ALIASES_FILE = 'tx-water-district-aliases.yaml';
export const ADDED_UNITS_FILE = 'added-units.yaml';

const GeoidCountySchema = z.string().regex(/^\d{5}$/, 'not a five-digit county GEOID');

// --- data/tx-water-district-aliases.yaml ---

export const TX_WATER_ALIAS_KINDS = [
  'state_number',
  'renamed',
  'same_board',
  'distinct_board',
  'hold_for_review',
] as const;
export type TxWaterAliasKind = (typeof TX_WATER_ALIAS_KINDS)[number];

export const TxWaterDistrictAliasSchema = z
  .strictObject({
    state_district_number: z
      .string()
      .regex(/^\d{2,12}$/u, 'not a numeric Texas state district number'),
    state_register_name: text(200),
    census_unit_key: z
      .string()
      .regex(/^census:\d{6}$/u, 'not a census:<pid6> unit key')
      .nullable()
      .default(null),
    census_name: text(200).nullable().default(null),
    county_geoid: GeoidCountySchema.nullable().default(null),
    match_kind: z.enum(TX_WATER_ALIAS_KINDS),
    notes: text(500).nullable().default(null),
  })
  .superRefine((entry, ctx) => {
    if (
      (entry.match_kind === 'state_number' || entry.match_kind === 'renamed') &&
      entry.census_unit_key === null
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['census_unit_key'],
        message: 'state_number and renamed entries require census_unit_key',
      });
    }
    if (
      (entry.match_kind === 'distinct_board' || entry.match_kind === 'hold_for_review') &&
      entry.census_unit_key !== null
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['census_unit_key'],
        message: 'distinct_board and hold_for_review entries must not point to a census_unit_key',
      });
    }
  });
export type TxWaterDistrictAlias = z.infer<typeof TxWaterDistrictAliasSchema>;

export const TxWaterDistrictAliasesFileSchema = z
  .array(TxWaterDistrictAliasSchema)
  .max(5000)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (seen.has(row.state_district_number)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'state_district_number'],
          message: 'duplicate state_district_number in tx-water-district-aliases.yaml',
        });
      }
      seen.add(row.state_district_number);
    });
  });
export type TxWaterDistrictAliasesFile = z.infer<typeof TxWaterDistrictAliasesFileSchema>;

/** Loads `<dir>/tx-water-district-aliases.yaml`, or an empty list when absent. */
export async function loadTxWaterDistrictAliases(
  dir: string = dataDir(),
): Promise<readonly TxWaterDistrictAlias[]> {
  const path = join(dir, TX_WATER_DISTRICT_ALIASES_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, TxWaterDistrictAliasesFileSchema);
  return deepFreeze(rows);
}

/** Synchronous loader for `<dir>/tx-water-district-aliases.yaml`. */
export function loadTxWaterDistrictAliasesSync(
  dir: string = dataDir(),
): readonly TxWaterDistrictAlias[] {
  const path = join(dir, TX_WATER_DISTRICT_ALIASES_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const raw = readFileSync(path, 'utf8');
  const rows = parseYamlWith(raw, dataFileLabel(path), TxWaterDistrictAliasesFileSchema);
  return deepFreeze(rows);
}

// --- data/added-units.yaml ---

export const ADDED_UNIT_STATES = [
  'TX',
  'CO',
  'CT',
  'OR',
  'MO',
  'GA',
  'WA',
  'NV',
  'NY',
  'CA',
  'KS',
] as const;
export type AddedUnitState = (typeof ADDED_UNIT_STATES)[number];

export const ADDED_UNIT_STATUS_BASES = [
  'state_register_active',
  'founding_election_confirmed',
  'statutory_active',
] as const;
export type AddedUnitStatusBasis = (typeof ADDED_UNIT_STATUS_BASES)[number];

const TX_MANAGEMENT_DISTRICT_RE = /\bmanagement\s+district\b/iu;
const MO_LANDOWNER_DISTRICT_RE = /\b(?:levee|drainage)\s+district\b/iu;
const CT_PRIVATE_ASSOCIATION_RE = /\b(?:homeowners?\s+association|property\s+owners?\s+assoc)/iu;
const OR_ZONE_OR_PART_RE = /\b(?:zone\s+\d+|subdistrict|county\s+part)\b/iu;
const CA_LANDOWNER_DISTRICT_RE =
  /\b(?:reclamation\s+district|california\s+water\s+district|water\s+storage\s+district)\b/iu;
const WA_LANDOWNER_DIKING_RE = /\b(?:diking|drainage)\s+district\b/iu;

const KEY_PREFIX_BY_STATE: Readonly<Record<AddedUnitState, readonly string[]>> = Object.freeze({
  TX: ['tx_water:', 'tx_esd:'],
  CO: ['co_dola:'],
  CT: ['ct_opm:'],
  OR: ['or_sos:'],
  MO: ['mo_afr:'],
  GA: ['ga_jackson:'],
  WA: ['wa_sos:'],
  NV: ['nv_county:'],
  NY: ['ny_li:'],
  CA: ['ca_riv:'],
  KS: ['ks_census:'],
});

const GeoidPlaceSchema = z.string().regex(/^\d{7}$/, 'not a seven-digit place GEOID');

export const AddedUnitEntrySchema = z
  .strictObject({
    key: z
      .string()
      .regex(
        /^(?:tx_water|tx_esd|co_dola|ct_opm|or_sos|mo_afr|ga_jackson|wa_sos|nv_county|ny_li|ca_riv|ks_census):[a-z0-9_-]{1,80}$/u,
        'not a valid added-unit key',
      ),
    state: z.enum(ADDED_UNIT_STATES),
    state_register_id: z.string().trim().min(1).max(80),
    name: text(200),
    kind: z.enum(['special_district', 'city']),
    district_type: text(140),
    county_geoid: GeoidCountySchema.nullable().default(null),
    county_name: text(100).nullable().default(null),
    place_geoid: GeoidPlaceSchema.nullable().optional(),
    board_size: z.int().min(1).max(25),
    selection: z.literal('elected'),
    status_basis: z.enum(ADDED_UNIT_STATUS_BASES),
    source_url: SafeUrlSchema,
    statute: text(200).optional(),
    notes: text(500).optional(),
  })
  .superRefine((entry, ctx) => {
    const allowedPrefixes = KEY_PREFIX_BY_STATE[entry.state];
    if (!allowedPrefixes.some((prefix) => entry.key.startsWith(prefix))) {
      ctx.addIssue({
        code: 'custom',
        path: ['key'],
        message: `key prefix must match state ${entry.state}`,
      });
    }
    if (
      entry.state === 'TX' &&
      (TX_MANAGEMENT_DISTRICT_RE.test(entry.name) ||
        TX_MANAGEMENT_DISTRICT_RE.test(entry.district_type))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['district_type'],
        message: 'Texas management districts must be held rather than added as elected units',
      });
    }
    if (
      entry.state === 'MO' &&
      (MO_LANDOWNER_DISTRICT_RE.test(entry.name) ||
        MO_LANDOWNER_DISTRICT_RE.test(entry.district_type))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['district_type'],
        message: 'Missouri levee and drainage districts may be landowner-chosen and are excluded',
      });
    }
    if (entry.state === 'CT' && CT_PRIVATE_ASSOCIATION_RE.test(entry.name)) {
      ctx.addIssue({
        code: 'custom',
        path: ['name'],
        message: 'private homeowners or property owners associations are excluded in CT',
      });
    }
    if (entry.state === 'OR' && OR_ZONE_OR_PART_RE.test(entry.name)) {
      ctx.addIssue({
        code: 'custom',
        path: ['name'],
        message: 'zones, subdistricts, and county parts are not independent Oregon units',
      });
    }
    if (
      entry.state === 'CA' &&
      (CA_LANDOWNER_DISTRICT_RE.test(entry.name) ||
        CA_LANDOWNER_DISTRICT_RE.test(entry.district_type))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['district_type'],
        message:
          'California landowner-elected reclamation, California water, and water storage districts are on hold and must not be added',
      });
    }
    if (
      entry.state === 'WA' &&
      (WA_LANDOWNER_DIKING_RE.test(entry.name) || WA_LANDOWNER_DIKING_RE.test(entry.district_type))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['district_type'],
        message: 'Washington RCW 85.38 landowner-voted diking/drainage districts are on hold',
      });
    }
  });
export type AddedUnitEntry = z.infer<typeof AddedUnitEntrySchema>;

export const AddedUnitsFileSchema = z
  .array(AddedUnitEntrySchema)
  .max(20_000)
  .superRefine((rows, ctx) => {
    const seenKeys = new Set<string>();
    const seenRegisterIds = new Set<string>();
    let ctCount = 0;
    let orCount = 0;
    let moCount = 0;
    rows.forEach((row, i) => {
      if (seenKeys.has(row.key)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'key'],
          message: 'duplicate added-unit key',
        });
      }
      seenKeys.add(row.key);
      const regKey = `${row.state}|${row.state_register_id}`;
      if (seenRegisterIds.has(regKey)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'state_register_id'],
          message: 'duplicate state_register_id within state',
        });
      }
      seenRegisterIds.add(regKey);
      if (row.state === 'CT') ctCount += 1;
      if (row.state === 'OR') orCount += 1;
      if (row.state === 'MO') moCount += 1;
    });
    if (ctCount > 45) {
      ctx.addIssue({
        code: 'custom',
        path: [],
        message: 'CT added units exceed verified cap of 45',
      });
    }
    if (orCount > 32) {
      ctx.addIssue({
        code: 'custom',
        path: [],
        message: 'OR added units exceed verified cap of 32',
      });
    }
    if (moCount > 120) {
      ctx.addIssue({
        code: 'custom',
        path: [],
        message: 'MO added units exceed verified cap of 120',
      });
    }
  });
export type AddedUnitsFile = z.infer<typeof AddedUnitsFileSchema>;

/**
 * Cross-file invariant: no Texas added unit may carry a `state_register_id` that is already
 * mapped as a `state_number`, `renamed`, `same_board`, or `hold_for_review` entry in
 * `data/tx-water-district-aliases.yaml`.
 */
export function checkAddedUnitsAgainstTxAliases(
  addedUnits: readonly AddedUnitEntry[],
  txAliases: readonly TxWaterDistrictAlias[],
): readonly string[] {
  const blocked = new Set<string>();
  for (const alias of txAliases) {
    if (alias.match_kind !== 'distinct_board') {
      blocked.add(alias.state_district_number);
    }
  }
  const problems: string[] = [];
  addedUnits.forEach((unit, i) => {
    if (unit.state === 'TX' && blocked.has(unit.state_register_id)) {
      problems.push(
        `${ADDED_UNITS_FILE}: [${String(i)}].state_register_id: Texas district ${unit.state_register_id} is aliased or held in ${TX_WATER_DISTRICT_ALIASES_FILE} and must not be added as a new unit`,
      );
    }
  });
  return problems;
}

/** Loads `<dir>/added-units.yaml` and validates cross-file TX dedup invariants. */
export async function loadAddedUnits(dir: string = dataDir()): Promise<readonly AddedUnitEntry[]> {
  const path = join(dir, ADDED_UNITS_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, AddedUnitsFileSchema);
  const txAliases = await loadTxWaterDistrictAliases(dir);
  const crossProblems = checkAddedUnitsAgainstTxAliases(rows, txAliases);
  if (crossProblems.length > 0) {
    throw new DataFileError(crossProblems);
  }
  return deepFreeze(rows);
}

/** Synchronous loader for `<dir>/added-units.yaml`. */
export function loadAddedUnitsSync(dir: string = dataDir()): readonly AddedUnitEntry[] {
  const path = join(dir, ADDED_UNITS_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const raw = readFileSync(path, 'utf8');
  const rows = parseYamlWith(raw, dataFileLabel(path), AddedUnitsFileSchema);
  const txAliases = loadTxWaterDistrictAliasesSync(dir);
  const crossProblems = checkAddedUnitsAgainstTxAliases(rows, txAliases);
  if (crossProblems.length > 0) {
    throw new DataFileError(crossProblems);
  }
  return deepFreeze(rows);
}
