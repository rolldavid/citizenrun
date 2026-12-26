import { z } from 'zod';
import { DonorCategoryKindSchema } from '../bundle/donor-category-kind.ts';
import { InstantSchema } from './common.ts';

// Where the money comes from (D-946): a person's or a committee's receipts by the givers' category
// of the published donor scheme. Lines come in the scheme's order (a reader may order them by
// share, D-948). No field names an individual or holds a count of contributors (INV-75).

const CentsSchema = z.number().int().min(0);
const BasisPointsSchema = z.number().int().min(0).max(10_000);

/** One published category of a breakdown, with its share of the base; no amount where the base has none. */
export const MoneySourceLineSchema = z
  .strictObject({
    code: z.string(),
    kind: DonorCategoryKindSchema,
    name: z.string(),
    cents: CentsSchema.nullable(),
    shareBp: BasisPointsSchema,
  })
  .meta({ id: 'MoneySourceLine' });
export type MoneySourceLine = z.infer<typeof MoneySourceLineSchema>;

/**
 * One giver kind's breakdown: the published lines, the smaller categories and the not-classified part.
 * With `baseCents` null it is shares only: an amount in it, taken from another sum of the same gifts,
 * would leave what a few people gave (INV-75).
 */
export const MoneySourceBreakdownSchema = z
  .strictObject({
    givers: z.enum(['individuals', 'committees']),
    baseCents: CentsSchema.nullable(),
    lines: z.array(MoneySourceLineSchema).max(64),
    smallerCents: CentsSchema.nullable(),
    smallerShareBp: BasisPointsSchema.nullable(),
    smallerIncludesNotClassified: z.boolean(),
    notClassifiedCents: CentsSchema.nullable(),
    notClassifiedShareBp: BasisPointsSchema.nullable(),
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
