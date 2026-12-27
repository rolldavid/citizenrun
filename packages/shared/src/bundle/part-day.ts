import { z } from 'zod';
import { lastDayOf } from '../freshness/part-day.ts';

/** A day a source may state in part, that exists. */
export const PartDaySchema = z
  .string()
  .refine((day) => lastDayOf(day) !== null, 'a day, month or year that exists');
