import { z } from 'zod';
import { SafeUrlSchema, SourceKeySchema, StateCodeSchema, text } from './common.ts';

/** A state legislative committee or subcommittee (B-legislative_committees). */
export const BLegislativeCommitteeSchema = z.strictObject({
  source_key: SourceKeySchema,
  state: StateCodeSchema,
  chamber: z.enum(['upper', 'lower', 'legislature']),
  name: text(300),
  parent_key: SourceKeySchema.nullable(),
  website: SafeUrlSchema.nullable(),
  source_url: SafeUrlSchema.nullable(),
});
export type BLegislativeCommittee = z.infer<typeof BLegislativeCommitteeSchema>;

/** A legislator's membership and role on a committee (B-committee_memberships). */
export const BCommitteeMembershipSchema = z
  .strictObject({
    source_key: SourceKeySchema, // '<committee_key>|<person_key>'
    committee_key: SourceKeySchema,
    person_key: SourceKeySchema,
    role: text(100),
  })
  .refine(
    (r) => r.source_key === `${r.committee_key}|${r.person_key}`,
    'source_key is <committee_key>|<person_key>',
  );
export type BCommitteeMembership = z.infer<typeof BCommitteeMembershipSchema>;
