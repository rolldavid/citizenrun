// Test-only: one family fragment as a whole template, so a family's tests run before its state's
// folder has state.yaml (D-951). Imported only by tests.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { stringify } from 'yaml';
import { z } from 'zod';
import { parseYaml } from '../lib/yaml.ts';
import { FULL_GOVERNMENT_KINDS, TEMPLATE_FAMILIES } from './families.ts';
import type { TemplateFamily } from './families.ts';
import {
  FragmentGovernmentTypeSchema,
  fragmentFileName,
  fragmentIdOfFile,
  mergeFragments,
  serializeTemplate,
} from './fragments.ts';
import type { FragmentFile } from './fragments.ts';
import { GovernmentTypeSchema, StateTemplateSchema } from './schema.ts';
import type { GovernmentType, StateTemplate } from './schema.ts';
import { STATES_WITHOUT_SLDL } from './validate.ts';

/** The keys the template schema fills with null when a file leaves them out (O-D, O-E). */
const NULL_DEFAULT_KEYS: ReadonlySet<string> = new Set(['term_start', 'retention']);

/**
 * A parsed template value as its file wrote it: every `term_start` and `retention` the schema set to
 * null because the file left it out is removed, at any depth, so it compares with the file's text.
 */
export function asWritten<T>(value: T): T {
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node.map(strip);
    }
    if (typeof node === 'object' && node !== null) {
      return Object.fromEntries(
        Object.entries(node)
          .filter(([key, child]) => !(NULL_DEFAULT_KEYS.has(key) && child === null))
          .map(([key, child]) => [key, strip(child)]),
      );
    }
    return node;
  };
  return strip(value) as T; // the same value with defaulted keys removed
}

const ZZ_TEMPLATE = join(import.meta.dirname, '__fixtures__', 'zz-template.yaml');
const FRAGMENT_FIXTURES = join(import.meta.dirname, '__fixtures__', 'fragments');
/** Hand-written fixture files carry this prefix, which keeps them apart from saved samples. */
const FIXTURE_PREFIX = 'zz-';

/**
 * The files of the fragment fixture folder `name` (`__fixtures__/fragments/<name>/`) under their
 * fragment file names, each stored with the `zz-` prefix of hand-written fixtures.
 */
export async function fragmentFixtureFiles(name: string): Promise<readonly FragmentFile[]> {
  const dir = join(FRAGMENT_FIXTURES, name);
  const out: FragmentFile[] = [];
  for (const stored of (await readdir(dir)).sort()) {
    if (!stored.startsWith(FIXTURE_PREFIX)) {
      throw new Error(`${name}/${stored} lacks the ${FIXTURE_PREFIX} prefix of a fixture`);
    }
    out.push({
      file: stored.slice(FIXTURE_PREFIX.length),
      text: await readFile(join(dir, stored), 'utf8'),
    });
  }
  return out;
}

/** The fragment fixture folder `name` written to the folder `dest` as a template folder. */
export async function copyFragmentFixture(name: string, dest: string): Promise<string> {
  await mkdir(dest, { recursive: true });
  for (const { file, text } of await fragmentFixtureFiles(name)) {
    await writeFile(join(dest, file), text);
  }
  return dest;
}
const HEADER_KEYS: ReadonlySet<string> = new Set([
  'schema_version',
  'state',
  'name',
  'rules_module',
  'notes',
]);

export type FragmentTemplate = {
  /** The whole template as YAML, keys in `StateTemplateSchema`'s order. */
  readonly text: string;
  readonly template: StateTemplate;
  /**
   * The keys taken from the fixture template, and `government_types:<key>` for each full entry
   * added so an extension entry of the fragment has its government type.
   */
  readonly stubbed: readonly string[];
};

const FragmentHeadSchema = z.looseObject({
  state: z.string().regex(/^[A-Z]{2}$/),
  government_types: z.array(FragmentGovernmentTypeSchema).optional(),
  statewide: z.array(z.looseObject({ key: z.string() })).optional(),
  special_districts: z
    .array(z.looseObject({ statewide_seats: z.array(z.string()).optional() }))
    .optional(),
});

/** Every string `ZZ`, `zz` or `zz_…` of a fixture value as the state's code. */
function withState<T>(value: T, state: string): T {
  const lower = state.toLowerCase();
  const swap = (item: unknown): unknown => {
    if (typeof item === 'string') {
      if (item === 'ZZ') return state;
      if (item === 'zz') return lower;
      return item.startsWith('zz_') ? `${lower}_${item.slice(3)}` : item;
    }
    if (Array.isArray(item)) return item.map(swap);
    if (typeof item === 'object' && item !== null) {
      return Object.fromEntries(Object.entries(item).map(([key, child]) => [key, swap(child)]));
    }
    return item;
  };
  return swap(value) as T; // swap rebuilds the same shape and changes only strings
}

/** The smallest schema-valid section of the fixture template for each required key. */
function smallestSections(zz: StateTemplate, state: string): Record<string, unknown> {
  const township = zz.government_types.find((type) => type.key === 'township');
  const legislature = STATES_WITHOUT_SLDL.has(state)
    ? zz.legislature.filter((chamber) => chamber.office_type === 'state-senate')
    : zz.legislature;
  return withState(
    {
      county_pay: zz.county_pay,
      calendar_pages: [],
      parties_with_primaries: [],
      government_types: township === undefined ? [] : [township],
      statewide: [],
      legislature,
      federal: zz.federal,
      county_sets: [],
      special_districts: [],
      party_committee: zz.party_committee,
      eligibility_common: [],
    },
    state,
  );
}

/** The family that writes the full entry of a government-type kind. */
function ownerOf(kind: GovernmentType['kind']): TemplateFamily {
  const owner = TEMPLATE_FAMILIES.find((family) =>
    (FULL_GOVERNMENT_KINDS[family] ?? []).includes(kind),
  );
  if (owner === undefined) {
    throw new Error(`no family writes the ${kind} government type`);
  }
  return owner;
}

/**
 * A full entry for an extension key with no full entry in the fragment: the fixture's county
 * entry with that key, its kind the one `stubKinds` gives the key, else read from the key
 * (`county`, `city`, `township`, `school-district`), matching every unit of the kind and holding
 * no office of its own.
 */
function stubGovernmentType(
  zz: StateTemplate,
  key: string,
  state: string,
  stubKinds: Readonly<Record<string, GovernmentType['kind']>>,
): GovernmentType {
  const kind = GovernmentTypeSchema.shape.kind.safeParse(
    Object.hasOwn(stubKinds, key) ? stubKinds[key] : key.replaceAll('-', '_'),
  );
  const county = zz.government_types.find((type) => type.kind === 'county');
  if (!kind.success || county === undefined) {
    throw new Error(`fragmentTemplateForTest cannot stub the government type ${key}`);
  }
  return withState(
    { ...county, key, kind: kind.data, unit_type_codes: null, school_levels: null, offices: [] },
    state,
  );
}

export type FragmentTemplateOptions = {
  /**
   * The kind of each government type an extension entry names whose key is not a kind's name
   * (`municipality: 'city'`), for the stub that stands in for the full entry another family writes.
   */
  readonly stubKinds?: Readonly<Record<string, GovernmentType['kind']>>;
};

/**
 * The fragment at `fragmentPath` as a whole template: merged with a header for its state and,
 * for every key the schema requires that the fragment lacks, the smallest schema-valid section of
 * `__fixtures__/zz-template.yaml` with its state code replaced; with the keys it stubbed. An
 * extension entry whose key is not a kind's name needs its kind in `options.stubKinds`. A test of
 * one family asserts only on its own offices.
 */
export async function fragmentTemplateForTest(
  fragmentPath: string,
  options: FragmentTemplateOptions = {},
): Promise<FragmentTemplate> {
  const file = basename(fragmentPath);
  const id = fragmentIdOfFile(file);
  if (id === null) {
    throw new Error(`${file} is not a template fragment`);
  }
  const text = await readFile(fragmentPath, 'utf8');
  const head = FragmentHeadSchema.parse(parseYaml(text, file));
  const state = head.state;
  const zz = StateTemplateSchema.parse(parseYaml(await readFile(ZZ_TEMPLATE, 'utf8'), 'zz'));
  const own = new Set(Object.keys(head));
  const stubbed: string[] = [];

  const files: FragmentFile[] = [{ file, text }];
  if (id !== 'state') {
    files.push({
      file: fragmentFileName('state'),
      text: stringify({
        schema_version: 1,
        state,
        name: state,
        rules_module: state.toLowerCase(),
        notes: null,
      }),
    });
  }

  // An extension entry needs the full entry of its key, written by the family owning the kind.
  const types = head.government_types ?? [];
  const fullKeys = new Set(types.flatMap((type) => ('kind' in type ? [type.key] : [])));
  const added = new Map<TemplateFamily, GovernmentType[]>();
  for (const type of types) {
    if ('kind' in type || fullKeys.has(type.key)) {
      continue;
    }
    const full = stubGovernmentType(zz, type.key, state, options.stubKinds ?? {});
    const owner = ownerOf(full.kind);
    if (owner === id) {
      throw new Error(`${file} extends ${type.key} without its full entry`);
    }
    added.set(owner, [...(added.get(owner) ?? []), full]);
    fullKeys.add(type.key);
    stubbed.push(`government_types:${type.key}`);
  }
  for (const [owner, entries] of added) {
    files.push({
      file: fragmentFileName(owner),
      text: stringify({ schema_version: 1, state, government_types: entries }),
    });
  }

  // A special-district block whose seats are another fragment's `statewide` entries (D-993 item 4)
  // needs entries with those keys to merge: stand-ins copied from the fixture's first statewide
  // entry, which the smallest `statewide` section replaces after the merge.
  const ownStatewide = new Set((head.statewide ?? []).map((entry) => entry.key));
  const seatKeys = (head.special_districts ?? [])
    .flatMap((block) => block.statewide_seats ?? [])
    .filter((key) => !ownStatewide.has(key));
  const sample = zz.statewide[0];
  if (seatKeys.length > 0 && sample !== undefined && id !== 'statewide') {
    files.push({
      file: fragmentFileName('statewide'),
      text: stringify({
        schema_version: 1,
        state,
        statewide: seatKeys.map((key) => ({ ...withState(sample, state), key })),
      }),
    });
    stubbed.push(...seatKeys.map((key) => `statewide:${key}`));
  }

  const merged = mergeFragments(files);
  if (!merged.ok) {
    throw new Error(
      `${file} does not merge: ${merged.errors.map((e) => `${e.path} ${e.message}`).join('; ')}`,
    );
  }
  const template: Record<string, unknown> = { ...merged.template };
  const sections = smallestSections(zz, state);
  for (const [key, section] of Object.entries(sections)) {
    if (!own.has(key) && !HEADER_KEYS.has(key)) {
      template[key] = section;
      stubbed.push(key);
    }
  }
  const out = serializeTemplate(template);
  return { text: out, template: StateTemplateSchema.parse(parseYaml(out, file)), stubbed };
}
