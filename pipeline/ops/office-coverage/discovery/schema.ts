// The inputs of the seat reconciliation: rows of the three independent lists of expected seats
// (legal authority, administration, practice), contest evidence, and the government units the
// expansion reads. Rows hold public facts about offices and places only, never about people.
import { RefIdSchema } from '@citizenrun/shared';
import { z } from 'zod';

export const EVIDENCE_LISTS = ['authority', 'administration', 'practice'] as const;
export type EvidenceList = (typeof EVIDENCE_LISTS)[number];

/** How the seat is filled, kept apart from who may vote and who may run. */
export const SELECTION_METHODS = [
  'elected',
  'appointed',
  'indirect',
  'retention',
  'mixed',
  'member',
  'unknown',
] as const;
export type SelectionMethod = (typeof SELECTION_METHODS)[number];

/** Selection methods in which voters choose the seat at an election. */
export const VOTER_CHOSEN: ReadonlySet<SelectionMethod> = new Set([
  'elected',
  'retention',
  'mixed',
  'member',
]);
/** Selection methods in which no election of voters fills the seat. */
export const NOT_VOTER_CHOSEN: ReadonlySet<SelectionMethod> = new Set(['appointed', 'indirect']);

/** Who may vote for the seat. Anything but `general` is a special electorate. */
export const ELECTORATES = ['general', 'landowner', 'member', 'restricted', 'unknown'] as const;
export type Electorate = (typeof ELECTORATES)[number];

export const UNIT_KINDS = [
  'county',
  'city',
  'township',
  'school_district',
  'special_district',
] as const;

const StateSchema = z.string().regex(/^[A-Z]{2}$/);
const UnitKeySchema = z.string().regex(/^[a-z_]+:[0-9A-Za-z:_-]{1,80}$/);
const IdSchema = z.string().min(1).max(200);

export const UnitChangeSchema = z.strictObject({
  kind: z.enum(['split', 'consolidated', 'dissolved', 'renamed']),
  on: z.iso.date(),
  /** The units that hold the seats from `on`; empty for a dissolution. */
  successors: z.array(UnitKeySchema).max(50),
});
export type UnitChange = z.infer<typeof UnitChangeSchema>;

export const ExpectedSeatSchema = z.strictObject({
  list: z.enum(EVIDENCE_LISTS),
  /** The upstream publisher; a mirror carries its origin's publisher, so it never counts twice. */
  publisher: IdSchema,
  /** The row's stable id in its source. */
  source_id: IdSchema,
  state: StateSchema,
  /** The government unit the row is crosswalked to; null while its identity is unresolved. */
  unit_key: UnitKeySchema.nullable(),
  unit_kind: z.enum([...UNIT_KINDS, 'other']),
  unit_name: z.string().min(1).max(200),
  /** The office type the seat is; null when the source names a body only. */
  office_type: RefIdSchema.nullable(),
  /** The district, ward, position or pool; null for the body's at-large pool. */
  pool: z.string().min(1).max(60).nullable(),
  seats: z.int().min(1).max(500).nullable(),
  selection: z.enum(SELECTION_METHODS),
  electorate: z.enum(ELECTORATES),
  effective_from: z.iso.date().nullable(),
  effective_to: z.iso.date().nullable(),
  /** A dated split, consolidation, dissolution or rename of the unit. */
  change: UnitChangeSchema.nullable(),
  observed_on: z.iso.date(),
});
export type ExpectedSeat = z.infer<typeof ExpectedSeatSchema>;

export const CONTEST_STATUSES = [
  'held',
  'cancelled_uncontested',
  'not_on_ballot',
  'postponed',
] as const;

export const ContestEvidenceSchema = z.strictObject({
  publisher: IdSchema,
  source_id: IdSchema,
  state: StateSchema,
  unit_key: UnitKeySchema.nullable(),
  unit_name: z.string().min(1).max(200),
  office_type: RefIdSchema.nullable(),
  year: z.int().min(1990).max(2100),
  status: z.enum(CONTEST_STATUSES),
});
export type ContestEvidence = z.infer<typeof ContestEvidenceSchema>;

/** One government unit as the expansion reads it, with its state. */
export const UnitLineSchema = z.strictObject({
  state: StateSchema,
  key: UnitKeySchema,
  kind: z.enum(UNIT_KINDS),
  name: z.string().min(1).max(200),
  population: z.int().min(0).nullable(),
  censusActive: z.boolean().nullable(),
  timezone: z.string().nullable(),
  unitTypeCode: z.int().nullable(),
  functionName: z.string().nullable(),
  schoolLevel: z.string().nullable(),
  countyGeoid: z.string().nullable(),
  placeGeoid: z.string().nullable(),
  ownDistrictKey: z.string().min(1),
  exactViaKeys: z.array(z.string()),
  /** Land area in square kilometres, for the density strata; absent or null: not known. */
  areaSqKm: z.number().positive().nullable().optional(),
});
export type UnitLine = z.infer<typeof UnitLineSchema>;

/** Who takes an exception next. The private stage map names the stage of each role. */
export const RESPONSIBLE_ROLES = [
  'template_authoring',
  'source_reader',
  'boundary',
  'review',
  'owner_queue',
] as const;
export type ResponsibleRole = (typeof RESPONSIBLE_ROLES)[number];

export const StageMapSchema = z.partialRecord(z.enum(RESPONSIBLE_ROLES), z.string().min(1).max(60));
export type StageMap = z.infer<typeof StageMapSchema>;
