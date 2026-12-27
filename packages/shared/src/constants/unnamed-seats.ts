/** The reasons why a seat has no name whose proof is of a day: a list, a notice or an election. */
export const DATED_UNNAMED_SEAT_REASONS = [
  'vacant',
  'too_few_filed',
  'moved_to_other_office',
  'list_names_nobody',
  'elected_not_named',
  'tie',
] as const;

/** Every reason why a seat has no name; a law or a register without a day can prove the last six. */
export const UNNAMED_SEAT_REASONS = [
  ...DATED_UNNAMED_SEAT_REASONS,
  'held_by_other_office',
  'not_elected',
  'body_inactive',
  'other_unit_does_it',
  'state_runs_it',
  'chosen_by_landowners',
] as const;

export type UnnamedSeatReason = (typeof UNNAMED_SEAT_REASONS)[number];
