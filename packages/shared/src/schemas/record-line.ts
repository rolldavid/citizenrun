import { z } from 'zod';
import { FUNDING_TEMPLATE_IDS, RECORD_TEMPLATE_IDS } from '../record/templates.ts';
import { MEMBER_VOTE_OPTIONS } from '../record/vocab.ts';

// The rendered line and the recorded vote option, alone in their module: the civic shapes' win
// line embeds them and the app's chunks carry those shapes, so importing them never brings the
// record and funding schemas into those chunks (D-974). schemas/record.ts re-exports both.

/** A person's recorded vote on a roll call (12c 3.3). */
export const MemberVoteOptionSchema = z.enum(MEMBER_VOTE_OPTIONS).meta({ id: 'MemberVoteOption' });

/** A line a person reads: a template id and its scalar values; the client renders it from the catalog. */
export const RenderedLineSchema = z
  .object({
    template: z.enum([...FUNDING_TEMPLATE_IDS, ...RECORD_TEMPLATE_IDS]),
    values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  })
  .meta({ id: 'RenderedLine' });
