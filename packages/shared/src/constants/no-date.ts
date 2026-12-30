/**
 * Why the next election of an office has no date: the town, or the district's own yearly meeting,
 * sets the day each year; the yearly meeting that elects falls into a window of days; state law
 * offers a fixed list of uniform election days from which the jurisdiction chooses one; the day of
 * the year is known and the year is not; only a part of a board has a known year.
 */
export const NO_DATE_REASONS = [
  'set_locally',
  'window',
  'statutory_days',
  'year_unknown',
  'part_unknown',
] as const;
export type NoDateReason = (typeof NO_DATE_REASONS)[number];

/** A month and a day of any year, '02-29' too. */
export const MONTH_DAY_PATTERN =
  /^(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|02-(?:0[1-9]|[12]\d))$/;
