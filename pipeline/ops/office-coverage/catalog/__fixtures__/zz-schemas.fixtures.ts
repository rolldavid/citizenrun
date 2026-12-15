// Fixture schemas for the leaf walker: nested, optional, nullable, listed, keyed, tupled, unioned,
// extended and recursive shapes. Component ids carry a `Fixture` prefix so they never clash with a
// shared component.
import { z } from 'zod';

const ProofFixture = z
  .object({ sourceUrl: z.string().nullable(), checkedAt: z.string() })
  .meta({ id: 'FieldMeta' });

export const FixtureRefSchema = z
  .object({ id: z.string(), name: z.string() })
  .meta({ id: 'FixtureRef' });

export const FixtureBaseSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    fee: z.number().int().nullable(),
    viewer: z.object({ following: z.boolean() }),
  })
  .meta({ id: 'FixtureBase' });

const FixtureNodeSchema: z.ZodType<{ label: string; children: unknown[] }> = z.lazy(() =>
  z.object({ label: z.string(), children: z.array(FixtureNodeSchema) }),
);

export const FixtureDetailSchema = FixtureBaseSchema.extend({
  // Overrides the base's key: stays with the extended component.
  viewer: z.object({ following: z.boolean(), running: z.boolean() }),
  ref: FixtureRefSchema.nullable(),
  tracks: z.array(
    z.object({
      kind: z.enum(['a', 'b']),
      opensOn: z.string().nullable(),
      fieldMeta: z.object({ opensOn: ProofFixture.optional() }),
    }),
  ),
  tags: z.array(z.string()),
  bbox: z.tuple([z.number(), z.number()]),
  values: z.record(z.string(), z.boolean()),
  item: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('office'), ref: FixtureRefSchema }),
    z.object({ kind: z.literal('user'), handle: z.string() }),
  ]),
  either: z.union([z.string(), z.number()]).nullable(),
  tree: FixtureNodeSchema,
  note: z.string().optional(),
}).meta({ id: 'FixtureDetail' });
