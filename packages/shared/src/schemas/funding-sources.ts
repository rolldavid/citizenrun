import { z } from 'zod';
import { DonorCategoryKindSchema } from '../bundle/donor-category-kind.ts';
import { InstantSchema } from './common.ts';

// Where the money comes from (D-946): a person's or a committee's receipts by the givers' category
// of the published donor scheme. Lines come in the scheme's order (a reader may order them by
// share, D-948). No field names an individual or holds a count of contributors (INV-75).

const CentsSchema = z.number().int().min(0);
const BasisPointsSchema = z.number().int().min(0).max(10_000);

/** One published category of a breakdown, with its amount and its share of the base. */
export const MoneySourceLineSchema = z
  .strictObject({
    code: z.string(),
    kind: DonorCategoryKindSchema,
    name: z.string(),
    cents: CentsSchema,
    shareBp: BasisPointsSchema,
  })
  .meta({ id: 'MoneySourceLine' });
export type MoneySourceLine = z.infer<typeof MoneySourceLineSchema>;

/** One giver kind's breakdown: the published lines, the smaller categories and the not-classified amount. */
export const MoneySourceBreakdownSchema = z
  .strictObject({
    givers: z.enum(['individuals', 'committees']),
    baseCents: CentsSchema,
    lines: z.array(MoneySourceLineSchema).max(64),
    smallerCents: CentsSchema.nullable(),
    smallerIncludesNotClassified: z.boolean(),
    notClassifiedCents: CentsSchema.nullable(),
    classifiedShareBp: BasisPointsSchema.nullable(),
    agreement: z.enum(['agrees', 'conflict', 'no_second_source']),
    secondSourceCents: CentsSchema.nullable(),
  })
  .meta({ id: 'MoneySourceBreakdown' });
export type MoneySourceBreakdown = z.infer<typeof MoneySourceBreakdownSchema>;

/** Both giver kinds of one period, with the receipt of the newer row. */
export const MoneySourcesSchema = z
  .strictObject({
    individuals: MoneySourceBreakdownSchema.nullable(),
    individualsWithheld: z.enum(['few_contributors', 'no_count']).nullable(),
    committees: MoneySourceBreakdownSchema.nullable(),
    schemeVersion: z.string(),
    sourceUrl: z.string(),
    checkedAt: InstantSchema,
  })
  .meta({ id: 'MoneySources' });
export type MoneySources = z.infer<typeof MoneySourcesSchema>;
