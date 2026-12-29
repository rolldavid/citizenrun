// A state's template written as a folder of family fragments (D-950, D-951): the fragment schema,
// the merge into the one template PIPE-template-schema validates, and the check of a fragment alone.
import { stringify } from 'yaml';
import { z } from 'zod';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { joinPath } from './errors.ts';
import type { TemplateError } from './errors.ts';
import {
  COUNTY_UNION_OFFICE_TYPES,
  FAMILY_OFFICE_TYPES,
  FRAGMENT_KEYS,
  FRAGMENT_ORDER,
  FULL_GOVERNMENT_KINDS,
  LOCAL_OFFICE_TYPES_ANY_FAMILY,
  STATEWIDE_ENTRY_OFFICE_TYPES_BY_STATE,
  TEMPLATE_FAMILIES,
  familyOfOfficeType,
} from './families.ts';
import type { FragmentId, TemplateFamily } from './families.ts';
import { GovernmentTypeSchema, OfficeEntrySchema, StateTemplateSchema } from './schema.ts';
import type { OfficeEntry } from './schema.ts';

const PLACEHOLDER = '<<placeholder';

/** The template's top-level keys in `StateTemplateSchema`'s order. */
export const TEMPLATE_KEYS: readonly string[] = Object.keys(StateTemplateSchema.shape);

/** The keys whose values concatenate across fragments; every other key comes from one fragment. */
const ARRAY_KEYS: ReadonlySet<string> = new Set([
  'statewide',
  'legislature',
  'calendar_pages',
  'municipal_charters',
  'parties_with_primaries',
  'eligibility_common',
  'government_types',
  'county_sets',
  'special_districts',
]);

/** Optional array keys omitted from the merged template when no fragment provides them. */
const OPTIONAL_ARRAY_KEYS: ReadonlySet<string> = new Set(['municipal_charters']);

/** Offices appended to the full government type with the same key. */
export const GovernmentTypeExtensionSchema = z.strictObject({
  key: GovernmentTypeSchema.shape.key,
  offices: z.array(OfficeEntrySchema).min(1),
});

/** A `government_types` item of a fragment: a full entry or an extension entry. */
export const FragmentGovernmentTypeSchema = z.union([
  GovernmentTypeSchema,
  GovernmentTypeExtensionSchema,
]);

/**
 * Every key a fragment can carry, each with the template schema's own field schema; only
 * `schema_version` and `state` are required, and `government_types` takes extension entries too.
 */
const AnyFragmentSchema = StateTemplateSchema.partial()
  .required({ schema_version: true, state: true })
  .extend({ government_types: z.array(FragmentGovernmentTypeSchema).optional() });

export type FragmentData = z.infer<typeof AnyFragmentSchema>;
type FragmentGovernmentType = z.infer<typeof FragmentGovernmentTypeSchema>;

function fragmentSchema(id: FragmentId): z.ZodType<FragmentData> {
  const mask: Partial<Record<keyof typeof AnyFragmentSchema.shape, true>> = {
    schema_version: true,
    state: true,
  };
  for (const key of FRAGMENT_KEYS[id]) {
    mask[key] = true;
  }
  const picked = AnyFragmentSchema.pick(mask);
  return id === 'state' ? picked.required({ name: true, rules_module: true, notes: true }) : picked;
}

/** The fragment schema of each fragment: its own keys only, strict. */
export const FRAGMENT_SCHEMAS: Readonly<Record<FragmentId, z.ZodType<FragmentData>>> = {
  state: fragmentSchema('state'),
  statewide: fragmentSchema('statewide'),
  counties: fragmentSchema('counties'),
  municipal: fragmentSchema('municipal'),
  schools: fragmentSchema('schools'),
  'special-districts': fragmentSchema('special-districts'),
  courts: fragmentSchema('courts'),
  party: fragmentSchema('party'),
};

/** The file name of a fragment: `state.yaml`, `counties.yaml`. */
export function fragmentFileName(id: FragmentId): string {
  return `${id}.yaml`;
}

/** The fragment a file name holds, or null for a file outside `FRAGMENT_ORDER`. */
export function fragmentIdOfFile(name: string): FragmentId | null {
  return FRAGMENT_ORDER.find((id) => fragmentFileName(id) === name) ?? null;
}

/** A fragment file of a folder: its name and its text. */
export type FragmentFile = { readonly file: string; readonly text: string };

type ParsedFragment = {
  readonly id: FragmentId;
  readonly file: string;
  readonly data: FragmentData;
  /** The parsed YAML before the schema, merged as written. */
  readonly raw: Readonly<Record<string, unknown>>;
};

type ParseResult =
  | { readonly ok: true; readonly fragment: ParsedFragment }
  | { readonly ok: false; readonly errors: readonly TemplateError[] };

export type MergeResult =
  | {
      readonly ok: true;
      /** The merged template object, keys in `StateTemplateSchema`'s order. */
      readonly template: Readonly<Record<string, unknown>>;
      /** Each merged path prefix (`government_types.2.offices.7`) to `<file>: <path in the file>`. */
      readonly provenance: ReadonlyMap<string, string>;
    }
  | { readonly ok: false; readonly errors: readonly TemplateError[] };

function at(file: string, path: string): string {
  return `${file}: ${path === '' ? '(root)' : path}`;
}

const PROBLEM_LINE = /: line (\d+): (.+)$/;

function issueErrors(
  file: string,
  id: FragmentId,
  issues: readonly z.core.$ZodIssue[],
  prefix: readonly PropertyKey[] = [],
): TemplateError[] {
  return issues.flatMap((issue): TemplateError[] => {
    const path = [...prefix, ...issue.path];
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({
        path: at(file, joinPath([...path, key])),
        message: path.length === 0 ? `the ${id} fragment may not carry this key` : 'unknown key',
      }));
    }
    if (issue.code === 'invalid_union' && issue.errors.length > 0) {
      // The branch the item came closest to: a full entry or an extension entry.
      const best = issue.errors.reduce((a, b) => (b.length < a.length ? b : a));
      return issueErrors(file, id, best, path);
    }
    return [{ path: at(file, joinPath(path)), message: issue.message }];
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses one fragment file and checks it against its fragment schema. */
function parseFragment(file: string, text: string): ParseResult {
  const id = fragmentIdOfFile(file);
  if (id === null) {
    return {
      ok: false,
      errors: [
        {
          path: at(file, 'file'),
          message: 'a template folder holds only state.yaml and the family fragments',
        },
      ],
    };
  }
  let raw: unknown;
  try {
    raw = parseYaml(text, file);
  } catch (error) {
    if (error instanceof DataFileError) {
      return {
        ok: false,
        errors: error.problems.map((problem) => {
          const match = PROBLEM_LINE.exec(problem);
          return {
            path: at(file, `line ${match?.[1] ?? '1'}`),
            message: match?.[2] ?? 'the file does not parse',
          };
        }),
      };
    }
    throw error;
  }
  const result = FRAGMENT_SCHEMAS[id].safeParse(raw);
  if (!result.success || !isRecord(raw)) {
    return {
      ok: false,
      errors: result.success
        ? [{ path: at(file, ''), message: 'a fragment is a mapping' }]
        : issueErrors(file, id, result.error.issues),
    };
  }
  return { ok: true, fragment: { id, file, data: result.data, raw } };
}

function isFull(
  entry: FragmentGovernmentType,
): entry is Extract<FragmentGovernmentType, { kind: unknown }> {
  return 'kind' in entry;
}

type FragmentOffice = {
  readonly path: string;
  readonly entry: OfficeEntry;
  readonly inGovernmentType: boolean;
};

/** Every office entry of a fragment with its path inside the fragment. */
function fragmentOffices(data: FragmentData): FragmentOffice[] {
  const out: FragmentOffice[] = [];
  (data.government_types ?? []).forEach((type, i) => {
    type.offices.forEach((entry, j) => {
      out.push({
        path: `government_types.${String(i)}.offices.${String(j)}`,
        entry,
        inGovernmentType: true,
      });
    });
  });
  (data.special_districts ?? []).forEach((block, i) => {
    block.offices.forEach((entry, j) => {
      out.push({
        path: `special_districts.${String(i)}.offices.${String(j)}`,
        entry,
        inGovernmentType: false,
      });
    });
  });
  (data.statewide ?? []).forEach((entry, i) => {
    out.push({ path: `statewide.${String(i)}`, entry, inGovernmentType: false });
  });
  (data.party_committee?.offices ?? []).forEach((entry, j) => {
    out.push({ path: `party_committee.offices.${String(j)}`, entry, inGovernmentType: false });
  });
  return out;
}

function ownerOfKind(kind: string): TemplateFamily | null {
  return (
    TEMPLATE_FAMILIES.find((family) =>
      (FULL_GOVERNMENT_KINDS[family] ?? []).some((owned) => owned === kind),
    ) ?? null
  );
}

/**
 * The family rules of one fragment (D-951): a full government type only
 * in the family owning its kind, and every office type in the fragment's family (or, for a
 * `statewide` entry on a county union, in the family's `COUNTY_UNION_OFFICE_TYPES`; for the
 * statewide fragment's own `statewide` entries, in its state's
 * `STATEWIDE_ENTRY_OFFICE_TYPES_BY_STATE`); the counties fragment's `statewide` entries stand only
 * on its own county sets, with its `COUNTY_UNION_OFFICE_TYPES`. With
 * `officeTypeIds`, a type `data/office-types.yaml` lacks is an unknown office type.
 */
function familyErrors(
  fragment: ParsedFragment,
  officeTypeIds: ReadonlySet<string> | null,
): TemplateError[] {
  const { id, file, data } = fragment;
  const errors: TemplateError[] = [];
  (data.government_types ?? []).forEach((type, i) => {
    if (!isFull(type)) {
      return;
    }
    const owned = id === 'state' ? [] : (FULL_GOVERNMENT_KINDS[id] ?? []);
    if (!owned.includes(type.kind)) {
      const owner = ownerOfKind(type.kind) ?? 'no';
      errors.push({
        path: at(file, `government_types.${String(i)}.kind`),
        message: `a full ${type.kind} entry belongs to the ${owner} fragment`,
      });
    }
  });
  if (id === 'state') {
    return errors;
  }
  for (const { path, entry, inGovernmentType } of fragmentOffices(data)) {
    const type = entry.office_type;
    if (officeTypeIds !== null && !officeTypeIds.has(type)) {
      errors.push({ path: at(file, `${path}.office_type`), message: 'unknown office type' });
      continue;
    }
    const onCountyUnion = path.startsWith('statewide.') && entry.district !== null;
    const stateWide = path.startsWith('statewide.') && entry.district === null;
    const allowed =
      FAMILY_OFFICE_TYPES[id].includes(type) ||
      (inGovernmentType && LOCAL_OFFICE_TYPES_ANY_FAMILY.includes(type)) ||
      (onCountyUnion && (COUNTY_UNION_OFFICE_TYPES[id] ?? []).includes(type)) ||
      (stateWide &&
        id === 'statewide' &&
        (STATEWIDE_ENTRY_OFFICE_TYPES_BY_STATE[data.state] ?? []).includes(type));
    if (!allowed) {
      const family = familyOfOfficeType(type);
      errors.push({
        path: at(file, `${path}.office_type`),
        message:
          family === null
            ? `office type ${type} is in no family`
            : `office type ${type} belongs to the ${family} family, not the ${id} family`,
      });
      continue;
    }
    if (id === 'counties' && path.startsWith('statewide.')) {
      errors.push(...countiesStatewideErrors(fragment, path, entry));
    }
  }
  return errors;
}

/**
 * A `statewide` entry of the counties fragment (D-997 item 1): one of the family's
 * `COUNTY_UNION_OFFICE_TYPES`, on a county union of a county set the fragment itself writes.
 */
function countiesStatewideErrors(
  fragment: ParsedFragment,
  path: string,
  entry: OfficeEntry,
): TemplateError[] {
  const types = COUNTY_UNION_OFFICE_TYPES.counties ?? [];
  if (!types.includes(entry.office_type)) {
    return [
      {
        path: at(fragment.file, `${path}.office_type`),
        message: `a statewide entry of the counties fragment has one of the types ${types.join(', ')}`,
      },
    ];
  }
  if (entry.district === null) {
    return [
      {
        path: at(fragment.file, `${path}.district`),
        message: 'a statewide entry of the counties fragment stands on a county union',
      },
    ];
  }
  const union = entry.district.county_union;
  if (!(fragment.data.county_sets ?? []).some((set) => set.id === union)) {
    return [
      {
        path: at(fragment.file, `${path}.district.county_union`),
        message: 'a statewide entry of the counties fragment stands on a county set it writes',
      },
    ];
  }
  return [];
}

/**
 * Key uniqueness over fragments in merge order, each duplicate at its later place: full government
 * types, office keys, county sets and special-district blocks; with `extensions`, an extension
 * entry whose key no full entry has.
 */
function uniquenessErrors(
  fragments: readonly ParsedFragment[],
  extensions: boolean,
): TemplateError[] {
  const errors: TemplateError[] = [];
  const fullKeys = new Set<string>();
  const officeKeys = new Set<string>();
  const setIds = new Set<string>();
  const districtKeys = new Set<string>();
  for (const { file, data } of fragments) {
    (data.government_types ?? []).forEach((type, i) => {
      if (isFull(type)) {
        if (fullKeys.has(type.key)) {
          errors.push({
            path: at(file, `government_types.${String(i)}.key`),
            message: 'duplicate government type key',
          });
        }
        fullKeys.add(type.key);
      }
    });
    for (const { path, entry } of fragmentOffices(data)) {
      if (officeKeys.has(entry.key)) {
        errors.push({ path: at(file, `${path}.key`), message: 'duplicate office key' });
      }
      officeKeys.add(entry.key);
    }
    (data.county_sets ?? []).forEach((set, i) => {
      if (setIds.has(set.id)) {
        errors.push({
          path: at(file, `county_sets.${String(i)}.id`),
          message: 'duplicate county set id',
        });
      }
      setIds.add(set.id);
    });
    (data.special_districts ?? []).forEach((block, i) => {
      if (districtKeys.has(block.key)) {
        errors.push({
          path: at(file, `special_districts.${String(i)}.key`),
          message: 'duplicate special district key',
        });
      }
      districtKeys.add(block.key);
    });
  }
  if (extensions) {
    const statewideKeys = new Set(
      fragments.flatMap(({ data }) => (data.statewide ?? []).map((entry) => entry.key)),
    );
    for (const { file, data } of fragments) {
      (data.government_types ?? []).forEach((type, i) => {
        if (!isFull(type) && !fullKeys.has(type.key)) {
          errors.push({
            path: at(file, `government_types.${String(i)}.key`),
            message: 'no full government type has this key',
          });
        }
      });
      (data.special_districts ?? []).forEach((block, i) => {
        (block.statewide_seats ?? []).forEach((key, j) => {
          if (!statewideKeys.has(key)) {
            errors.push({
              path: at(file, `special_districts.${String(i)}.statewide_seats.${String(j)}`),
              message: 'no statewide entry has this key',
            });
          }
        });
      });
    }
  }
  return errors;
}

function rawArray(raw: Readonly<Record<string, unknown>>, key: string): readonly unknown[] | null {
  const value = raw[key];
  return Array.isArray(value) ? value : null;
}

function mergeGovernmentTypes(
  fragments: readonly ParsedFragment[],
  provenance: Map<string, string>,
): Record<string, unknown>[] {
  const types: Record<string, unknown>[] = [];
  const offices = new Map<string, unknown[]>();
  const indexOf = new Map<string, number>();
  for (const { file, raw } of fragments) {
    (rawArray(raw, 'government_types') ?? []).forEach((item, j) => {
      if (isRecord(item) && 'kind' in item && typeof item['key'] === 'string') {
        const own = [...(rawArray(item, 'offices') ?? [])];
        indexOf.set(item['key'], types.length);
        offices.set(item['key'], own);
        provenance.set(
          `government_types.${String(types.length)}`,
          `${file}: government_types.${String(j)}`,
        );
        types.push({ ...item, offices: own });
      }
    });
  }
  for (const { file, raw } of fragments) {
    (rawArray(raw, 'government_types') ?? []).forEach((item, j) => {
      if (!isRecord(item) || 'kind' in item || typeof item['key'] !== 'string') {
        return;
      }
      const index = indexOf.get(item['key']);
      const target = offices.get(item['key']);
      if (index === undefined || target === undefined) {
        return; // reported by uniquenessErrors
      }
      (rawArray(item, 'offices') ?? []).forEach((office, m) => {
        provenance.set(
          `government_types.${String(index)}.offices.${String(target.length)}`,
          `${file}: government_types.${String(j)}.offices.${String(m)}`,
        );
        target.push(office);
      });
    });
  }
  return types;
}

/**
 * Merges a template folder's fragments (D-951): `state.yaml`, then the families in
 * `FRAGMENT_ORDER`; array keys concatenate in that order (an absent one is empty), an object or
 * scalar key comes from the one fragment that may carry it, and extension entries append their
 * offices to the full entry with the same key. Every error names the fragment file and the path
 * inside it.
 */
export function mergeFragments(files: readonly FragmentFile[]): MergeResult {
  const errors: TemplateError[] = [];
  const parsed: ParsedFragment[] = [];
  for (const { file, text } of files) {
    const result = parseFragment(file, text);
    if (result.ok) {
      parsed.push(result.fragment);
    } else {
      errors.push(...result.errors);
    }
  }
  const ordered = FRAGMENT_ORDER.flatMap((id) => parsed.filter((fragment) => fragment.id === id));
  const header = ordered.find((fragment) => fragment.id === 'state');
  if (header === undefined) {
    if (!files.some(({ file }) => file === fragmentFileName('state'))) {
      errors.push({
        path: at(fragmentFileName('state'), 'file'),
        message: 'the folder has no state.yaml',
      });
    }
    return { ok: false, errors };
  }
  for (const fragment of ordered) {
    if (fragment.data.state !== header.data.state) {
      errors.push({
        path: at(fragment.file, 'state'),
        message: "the state differs from state.yaml's",
      });
    }
    errors.push(...familyErrors(fragment, null));
  }
  errors.push(...uniquenessErrors(ordered, true));
  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const template: Record<string, unknown> = {};
  const provenance = new Map<string, string>();
  for (const key of TEMPLATE_KEYS) {
    if (key === 'government_types') {
      template[key] = mergeGovernmentTypes(ordered, provenance);
      const carriers = ordered.filter((fragment) => fragment.raw[key] !== undefined);
      if (carriers.length === 1 && carriers[0] !== undefined) {
        provenance.set(key, at(carriers[0].file, key));
      }
      continue;
    }
    if (ARRAY_KEYS.has(key)) {
      const items: unknown[] = [];
      const carriers: string[] = [];
      for (const { file, raw } of ordered) {
        const value = rawArray(raw, key);
        if (value === null) {
          continue;
        }
        carriers.push(file);
        value.forEach((item, j) => {
          provenance.set(`${key}.${String(items.length)}`, at(file, `${key}.${String(j)}`));
          items.push(item);
        });
      }
      if (carriers.length === 0 && OPTIONAL_ARRAY_KEYS.has(key)) {
        continue;
      }
      template[key] = items;
      if (carriers.length === 1 && carriers[0] !== undefined) {
        provenance.set(key, at(carriers[0], key));
      }
      continue;
    }
    const carrier = ordered.find((fragment) => fragment.raw[key] !== undefined);
    if (carrier !== undefined) {
      template[key] = carrier.raw[key];
      provenance.set(key, at(carrier.file, key));
    }
  }
  return { ok: true, template, provenance };
}

/**
 * A validator path of the merged template as the fragment path it comes from, through the longest
 * provenance prefix; a path no fragment owns alone (`government_types`, `line 3`) is unchanged.
 */
export function fragmentPath(path: string, provenance: ReadonlyMap<string, string>): string {
  let prefix = path;
  for (;;) {
    const mapped = provenance.get(prefix);
    if (mapped !== undefined) {
      return `${mapped}${path.slice(prefix.length)}`;
    }
    const cut = prefix.lastIndexOf('.');
    if (cut < 0) {
      return path;
    }
    prefix = prefix.slice(0, cut);
  }
}

/** The merged template as YAML, top-level keys in `StateTemplateSchema`'s order. */
export function serializeTemplate(template: Readonly<Record<string, unknown>>): string {
  const ordered: Record<string, unknown> = {};
  for (const key of TEMPLATE_KEYS) {
    if (template[key] !== undefined) {
      ordered[key] = template[key];
    }
  }
  return stringify(ordered, { aliasDuplicateObjects: false, lineWidth: 0 });
}

/** Each line of a fragment's text that holds a placeholder (PIPE-templates step 2). */
export function placeholderErrors(file: string, text: string): TemplateError[] {
  const errors: TemplateError[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.includes(PLACEHOLDER)) {
      errors.push({ path: at(file, `line ${String(index + 1)}`), message: 'placeholder' });
    }
  });
  return errors;
}

export type FragmentCheck =
  { readonly ok: true } | { readonly ok: false; readonly errors: readonly TemplateError[] };

/**
 * Checks one fragment of a folder that is not yet a state (D-951): its keys, the shape of
 * each value with the template schema's own entry schemas, every cited value's form (its
 * `source_url`, `quote` and `citation` by those schemas, and no placeholder outside fixtures), its
 * office types against `data/office-types.yaml` and the family table, and key uniqueness inside
 * the fragment. With `state`, the fragment's `state` must be that code.
 */
export function checkFragment(
  text: string,
  family: TemplateFamily,
  reference: { readonly officeTypeIds: ReadonlySet<string> },
  options: { readonly state?: string; readonly isFixture?: boolean } = {},
): FragmentCheck {
  const file = fragmentFileName(family);
  if (options.isFixture !== true) {
    const placeholders = placeholderErrors(file, text);
    if (placeholders.length > 0) {
      return { ok: false, errors: placeholders };
    }
  }
  const parsed = parseFragment(file, text);
  if (!parsed.ok) {
    return { ok: false, errors: parsed.errors };
  }
  const errors: TemplateError[] = [];
  if (options.state !== undefined && parsed.fragment.data.state !== options.state) {
    errors.push({ path: at(file, 'state'), message: 'the state differs from the folder name' });
  }
  errors.push(...familyErrors(parsed.fragment, reference.officeTypeIds));
  errors.push(...uniquenessErrors([parsed.fragment], false));
  return errors.length > 0 ? { ok: false, errors } : { ok: true };
}
