// An edition capture: for one unit and office type, the dated official lists of offices to be
// elected that the electing authority published, each with the seats it lists and the words that
// list them. It is the evidence behind a cited cycle of `data/local-cycles/<st>.yaml`: several
// editions of one publisher, current and old, read side by side. It holds offices and places only,
// never a person.
import {
  IsoDateSchema,
  RefIdSchema,
  SafeUrlSchema,
  SourceKeySchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import { z } from 'zod';
import { parseYamlWith } from '../../../lib/yaml.ts';

/** `full`: the seat's regular term; `short`: the rest of a vacated term. */
export const SEAT_TERMS = ['full', 'short'] as const;
export type SeatTerm = (typeof SEAT_TERMS)[number];

export const CapturedSeatSchema = z.strictObject({
  /** The template's seat label (`District 1`); null for the at-large office. */
  label: z.string().min(1).max(120).nullable(),
  term: z.enum(SEAT_TERMS),
  /** The exact words of the page that list the seat. */
  quote: z.string().min(1).max(2000),
});
export type CapturedSeat = z.infer<typeof CapturedSeatSchema>;

export const EditionSchema = z.strictObject({
  election_date: IsoDateSchema,
  /** `regular`: an election on the schedule; `special`: one called outside it. */
  kind: z.enum(['regular', 'special']),
  /**
   * True when the page lists every office of this type on that ballot, so a seat it leaves out
   * was not up; false for a partial list (a runoff general lists only the seats still open).
   */
  complete: z.boolean(),
  source_url: SafeUrlSchema,
  read_on: IsoDateSchema,
  seats: z.array(CapturedSeatSchema).max(200),
});
export type Edition = z.infer<typeof EditionSchema>;

/** A dated boundary change (a redistricting): editions before it describe other districts. */
export const BoundaryChangeSchema = z.strictObject({
  effective: IsoDateSchema,
  source_url: SafeUrlSchema,
  quote: z.string().min(1).max(2000),
});
export type BoundaryChange = z.infer<typeof BoundaryChangeSchema>;

/** The cited length of the seat's term; null when no text states it. */
export const TermYearsSchema = z.strictObject({
  value: z.int().min(1).max(15),
  source_url: SafeUrlSchema,
  quote: z.string().min(1).max(2000),
  citation: z.string().min(1).max(300),
});

export const CaptureSchema = z.strictObject({
  schema_version: z.literal(1),
  state: StateCodeSchema,
  unit_key: SourceKeySchema,
  unit_name: z.string().min(1).max(200),
  office_type_id: RefIdSchema,
  /** The upstream publisher of every edition; editions of one publisher are not two sources. */
  publisher: z.string().min(1).max(200),
  term_years: TermYearsSchema.nullable(),
  boundary_changes: z.array(BoundaryChangeSchema).max(20),
  editions: z.array(EditionSchema).min(1).max(200),
});
export type Capture = z.infer<typeof CaptureSchema>;

/** A capture file's text, validated; throws DataFileError naming the path, never a value. */
export function parseCapture(text: string, label: string): Capture {
  return parseYamlWith(text, label, CaptureSchema);
}
