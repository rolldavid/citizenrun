import { z } from 'zod';

// Apart from the other shapes of the messages area: an account's answer holds it, and every page
// checks that answer.

/** Who may start a conversation with a user (L-message-policy). */
export const DmPolicySchema = z.enum(['everyone', 'following', 'none']).meta({ id: 'DmPolicy' });

export type DmPolicy = z.infer<typeof DmPolicySchema>;
