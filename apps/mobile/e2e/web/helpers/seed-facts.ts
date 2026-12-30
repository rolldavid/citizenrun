import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { z } from 'zod';

// The seeded stack's facts (TC-33), written by scripts/e2e-stack.ts at each start; git-ignored.
// `unsubscribeToken` is a bearer link: never print it, attach it or put it in a test name.

const MOBILE_DIR = resolve(import.meta.dirname, '../../..');
const SEED_FACTS_FILE = resolve(MOBILE_DIR, 'e2e/.stack/seed-facts.json');

const SeedFactsSchema = z
  .object({
    officeWithDeadline: z.string().min(1),
    claimedPerson: z.string().min(1).nullable(),
    unclaimedPerson: z.string().min(1),
    postOfSeed02: z.uuid().optional(),
    unsubscribeToken: z.string().min(1),
    userEmptyActivity: z.string().regex(/^seed_user_\d{2}$/),
  })
  .loose();

/** The facts these journeys read; the file holds more. */
export type SeedFacts = z.infer<typeof SeedFactsSchema>;

/** The seed facts; a missing file or key fails the journey that reads them. */
export function readSeedFacts(): SeedFacts {
  return SeedFactsSchema.parse(JSON.parse(readFileSync(SEED_FACTS_FILE, 'utf8')));
}
