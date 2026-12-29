import { z } from 'zod';

// The shapes of single values that the API's answers share with the bundle. The app checks its
// answers with them, so they stand apart from the rows of the bundle, which it never reads.

export const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const ConfidenceSchema = z.enum(['high', 'medium', 'low']);
export const LevelSchema = z.enum(['local', 'county', 'state', 'federal', 'special']);
export const ElectionKindSchema = z.enum([
  'primary',
  'general',
  'primary_runoff',
  'general_runoff',
  'special',
  'retention',
]);
/** How a track's first day to file is known (T-filing_tracks). */
export const OpeningBasisSchema = z.enum(['date', 'not_set_by_law']);
export const TrackSchema = z.enum([
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
]);
export const TurnoutClassSchema = z.enum([
  'presidential_general',
  'midterm_general',
  'odd_year_general',
  'primary',
  'standalone_local',
  'odd_year_statewide',
  'spring_local',
  'spring_with_presidential_primary',
  'runoff',
]);

/** The rules a derived value is worked out by (D-942 O-A). */
export const DERIVED_RULES = [
  'result_cycle',
  'result_winner',
  'no_filing_after_close',
  'term_count',
] as const;

/** What says the day of a list: the list itself, or the file it is in, which can only be younger. */
export const STATED_BY = ['printed', 'file'] as const;
