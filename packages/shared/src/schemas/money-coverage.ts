import { z } from 'zod';

// The coverage of a person's money in a period, alone in its module: the civic shapes' win path
// embeds it and the app's chunks carry those shapes, so importing it never brings the funding
// schemas into those chunks (D-974). schemas/funding.ts re-exports it.
export const MoneyCoverageSchema = z
  .enum([
    'covered',
    'no_committee_link',
    'no_registration',
    'race_pending',
    'window_gap',
    'not_covered',
    'no_data_source',
    'no_report',
  ])
  .meta({ id: 'MoneyCoverage' });
export type MoneyCoverage = z.infer<typeof MoneyCoverageSchema>;
