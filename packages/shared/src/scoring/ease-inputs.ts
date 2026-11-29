import { z } from 'zod';

export type EaseInputKey =
  | 'votes_to_win'
  | 'uncontested'
  | 'open_seat'
  | 'margin_pct'
  | 'incumbent_cash'
  | 'ballot_cost'
  | 'deadline_pressure'
  | 'lean';

export type EaseNote =
  | 'lean_approximate'
  | 'signatures_unknown'
  | 'fee_unknown'
  | 'filing_closed'
  | 'votes_estimated'
  | 'primary_decides';

/** One row of offices.ease_inputs; snake_case keys because the column is stored JSON. */
export type EaseInputRow = {
  key: EaseInputKey;
  /** Null when not known. */
  value: number | null;
  known: boolean;
  source_url: string | null;
  /** An ISO instant. */
  checked_at: string | null;
  /** The term's signed addition to z; 0 when not known. */
  contribution: number;
  note?: EaseNote;
};

/** The eight keys, in the order of the stored rows (L-ease-inputs). */
export const EASE_INPUT_KEYS = [
  'votes_to_win',
  'uncontested',
  'open_seat',
  'margin_pct',
  'incumbent_cash',
  'ballot_cost',
  'deadline_pressure',
  'lean',
] as const satisfies readonly EaseInputKey[];

/** The six note values (L-ease-inputs, D-505). */
const EASE_NOTES = [
  'lean_approximate',
  'signatures_unknown',
  'fee_unknown',
  'filing_closed',
  'votes_estimated',
  'primary_decides',
] as const satisfies readonly EaseNote[];

/** One stored row of offices.ease_inputs, strict. */
export const EaseInputRowSchema = z
  .object({
    key: z.enum(EASE_INPUT_KEYS),
    value: z.number().nullable(),
    known: z.boolean(),
    source_url: z.string().nullable(),
    checked_at: z.iso.datetime().nullable(),
    contribution: z.number(),
    note: z.enum(EASE_NOTES).optional(),
  })
  .strict();

/** offices.ease_inputs as J-score.offices writes it: always eight rows. */
export const EaseInputsSchema = z.array(EaseInputRowSchema).length(EASE_INPUT_KEYS.length);
