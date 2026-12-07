// `data/owner-saves.yaml`: the files the owner is asked to save by hand, each with its official
// page, its folder and file names, and the dataset or form it seeds (PIPE-owner-saves, D-986).
// It holds no person's name, email address, phone or street address, and no local path.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ConsumerSchema,
  EMAIL,
  OWNER_SAVE_FOLDER,
  PHONE,
  STREET_ADDRESS,
  SafeUrlSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from './paths.ts';
import { DataFileError, parseYaml, readYamlFile } from './yaml.ts';

export const OWNER_SAVES_FILE = 'owner-saves.yaml';
const SOURCES_FILE = 'sources.yaml';
/** The edition form `datasets seed` takes (SEED_EDITION of the seed command). */
export const OWNER_SEED_EDITION = /^[0-9]{4}([-0-9]{0,6})?$/;
const ITEM_ID = /^[a-z0-9][a-z0-9-]{2,80}$/;
const SAVE_AS = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,199}$/;
const DATASET_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_ITEMS = 2000;

function compiles(pattern: string): boolean {
  try {
    new RegExp(pattern, 'i');
    return true;
  } catch {
    return false;
  }
}

export const OwnerSaveSeedSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('none') }),
  z.strictObject({
    kind: z.literal('dataset'),
    dataset: z.string().max(100).regex(DATASET_ID),
    edition: z.string().regex(OWNER_SEED_EDITION),
  }),
  z.strictObject({ kind: z.literal('form'), state: StateCodeSchema }),
]);
export type OwnerSaveSeed = z.infer<typeof OwnerSaveSeedSchema>;

export const OwnerSaveItemSchema = z.strictObject({
  id: z.string().regex(ITEM_ID),
  state: StateCodeSchema,
  title: z.string().min(1).max(160),
  url: SafeUrlSchema,
  folder: z.string().regex(OWNER_SAVE_FOLDER),
  save_as: z.string().regex(SAVE_AS),
  also_named: z.array(z.string().min(1).max(200)).max(50).default([]),
  /** Matched against a saved file's name without case (ruling R4). */
  name_pattern: z.string().min(1).max(200).refine(compiles, 'not a regular expression').nullable(),
  seed: OwnerSaveSeedSchema,
  consumer: ConsumerSchema.nullable(),
  closed: z.boolean().default(false),
});
export type OwnerSaveItem = z.infer<typeof OwnerSaveItemSchema>;

/** Every string of an item, with its path, for the personal-data check. */
function strings(item: OwnerSaveItem): { path: PropertyKey[]; value: string }[] {
  const out: { path: PropertyKey[]; value: string }[] = [
    { path: ['id'], value: item.id },
    { path: ['title'], value: item.title },
    { path: ['url'], value: item.url },
    { path: ['folder'], value: item.folder },
    { path: ['save_as'], value: item.save_as },
    ...item.also_named.map((value, i) => ({ path: ['also_named', i], value })),
  ];
  if (item.name_pattern !== null) {
    out.push({ path: ['name_pattern'], value: item.name_pattern });
  }
  if (item.seed.kind === 'dataset') {
    out.push({ path: ['seed', 'dataset'], value: item.seed.dataset });
  }
  if (item.consumer !== null) {
    out.push(
      { path: ['consumer', 'workflow'], value: item.consumer.workflow },
      { path: ['consumer', 'job'], value: item.consumer.job },
    );
  }
  return out;
}

/**
 * The file's schema: ids unique, each folder's state part the item's state in lower case, no
 * string that looks like an email address, a phone number or a street address, and, when
 * `datasetIds` is given, each dataset seed naming one of them.
 */
export function ownerSavesFileSchema(datasetIds: ReadonlySet<string> | null) {
  return z
    .array(OwnerSaveItemSchema)
    .max(MAX_ITEMS)
    .superRefine((items, ctx) => {
      const seen = new Set<string>();
      items.forEach((item, i) => {
        if (seen.has(item.id)) {
          ctx.addIssue({ code: 'custom', path: [i, 'id'], message: 'duplicate id' });
        }
        seen.add(item.id);
        if (item.folder.slice(0, 2) !== item.state.toLowerCase()) {
          ctx.addIssue({
            code: 'custom',
            path: [i, 'folder'],
            message: "the folder's state part is the item's state in lower case",
          });
        }
        if (
          item.seed.kind === 'dataset' &&
          datasetIds !== null &&
          !datasetIds.has(item.seed.dataset)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: [i, 'seed', 'dataset'],
            message: 'not a dataset of data/sources.yaml',
          });
        }
        for (const { path, value } of strings(item)) {
          if (EMAIL.test(value) || PHONE.test(value) || STREET_ADDRESS.test(value)) {
            ctx.addIssue({
              code: 'custom',
              path: [i, ...path],
              message: 'looks like an email address, a phone number or a street address',
            });
          }
        }
      });
    });
}

/** The file's schema without the dataset check, which needs data/sources.yaml. */
export const OwnerSavesFileSchema = ownerSavesFileSchema(null);
export type OwnerSavesFile = z.infer<typeof OwnerSavesFileSchema>;

const LooseSourcesSchema = z.array(z.looseObject({ id: z.string(), kind: z.string() }));

/**
 * The ids of the `kind: dataset` rows of `sources.yaml` in `dir` (none when there is no such file);
 * null when the file does not parse, which its own loader reports, so the check waits for a good file.
 */
async function datasetIdsIn(dir: string): Promise<ReadonlySet<string> | null> {
  let text: string;
  try {
    text = await readFile(join(dir, SOURCES_FILE), 'utf8');
  } catch {
    return new Set();
  }
  try {
    const parsed = LooseSourcesSchema.safeParse(parseYaml(text, SOURCES_FILE));
    return parsed.success
      ? new Set(parsed.data.filter((row) => row.kind === 'dataset').map((row) => row.id))
      : null;
  } catch (error) {
    if (error instanceof DataFileError) {
      return null;
    }
    throw error;
  }
}

/**
 * Reads and validates `owner-saves.yaml` in `dir`, its dataset seeds against `sources.yaml` there.
 * A data folder without the file has no items, as a folder without `funding/` has no funding files.
 */
export async function loadOwnerSaves(dir: string = dataDir()): Promise<readonly OwnerSaveItem[]> {
  if (!existsSync(join(dir, OWNER_SAVES_FILE))) {
    return Object.freeze([]);
  }
  const schema = ownerSavesFileSchema(await datasetIdsIn(dir));
  return Object.freeze(await readYamlFile(join(dir, OWNER_SAVES_FILE), schema));
}
