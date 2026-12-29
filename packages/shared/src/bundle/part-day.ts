import { z } from 'zod';
import { lastDayOf } from '../freshness/part-day.ts';

/** A day a source may state in part, that exists. */
export const PartDaySchema = z
  .string()
  .refine((day) => lastDayOf(day) !== null, 'a day, month or year that exists');

/** The first year a past term may be of. */
export const PAST_FIRST_YEAR = 1700;

/** A part day of a term long past. */
export const PastDaySchema = z
  .string()
  .refine((day) => lastDayOf(day, PAST_FIRST_YEAR) !== null, 'a day, month or year that exists');
