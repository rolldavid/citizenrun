import { z } from 'zod';

// The coverage of a person's Record, alone in its module: the civic shapes embed it and the app's
// chunks carry them, so importing it never brings the record schemas into those chunks (D-974).
export const PersonRecordCoverageSchema = z
  .enum([
    'covered',
    'no_votes_yet',
    'incomplete',
    'no_vote_data',
    'documents_only',
    'no_recorded_votes',
    'prior_office_only',
    'no_covered_office',
  ])
  .meta({ id: 'PersonRecordCoverage' });
export type PersonRecordCoverage = z.infer<typeof PersonRecordCoverageSchema>;
