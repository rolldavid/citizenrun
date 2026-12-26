import { z } from 'zod';

/**
 * Whether the record names a member's vote, or it is worked out from the result and who was
 * present (D-1138). The values are the bundle's `VOTE_BASIS`, written out so the app's chunks need no bundle
 * schema, in a file of their own so a notification needs no record schema.
 */
export const VoteBasisSchema = z.enum(['named', 'tally_derived']);
