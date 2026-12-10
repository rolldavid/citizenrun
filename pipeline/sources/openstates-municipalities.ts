// Municipal officeholders (mayors) from the openstates/people repository's
// `data/<st>/municipalities/*.yml` and `data/<st>/municipalities.yml`, read from the same tarball
// as `loadExecutives`. Only name, party, roles, links, sources and other_names are read; email,
// offices, address, phone, fax and image are dropped at parse (D-084, D-313).
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { openDatasetFile } from './dataset.ts';
import {
  MUNICIPALITIES_INDEX_PATH,
  MUNICIPALITIES_PATH,
  loadExecutives,
  readTarGz,
} from './openstates-executive.ts';

export type MunicipalityRole = {
  readonly type: string;
  readonly jurisdictionId: string;
  readonly placeSlug: string | null;
  readonly placeName: string | null;
  readonly startDate: string | null;
  readonly endDate: string | null;
};

export type MunicipalityPerson = {
  readonly id: string;
  readonly state: string;
  readonly name: string;
  readonly givenName: string | null;
  readonly familyName: string | null;
  readonly party: string | null;
  readonly roles: readonly MunicipalityRole[];
  readonly links: readonly string[];
  readonly sources: readonly string[];
  readonly otherNames: readonly string[];
};

const DateValue = z
  .union([z.string(), z.date()])
  .transform((value) => (typeof value === 'string' ? value : value.toISOString().slice(0, 10)))
  .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));

const UrlList = z.array(z.object({ url: z.string().max(2000) })).max(100);

const MunicipalityIndexSchema = z
  .array(
    z.object({
      id: z.string().min(1).max(300),
      name: z.string().min(1).max(200),
    }),
  )
  .max(5000);

// z.object, not strictObject: email, offices, image and every other unrequested key are dropped.
const MunicipalityFileSchema = z.object({
  id: z.string().regex(/^ocd-person\/[0-9a-f-]{36}$/),
  name: z.string().min(1).max(200),
  given_name: z.string().max(100).optional(),
  family_name: z.string().max(100).optional(),
  party: z
    .array(z.object({ name: z.string().max(100), end_date: DateValue.optional() }))
    .max(20)
    .optional(),
  roles: z
    .array(
      z.object({
        type: z.string().min(1).max(100),
        jurisdiction: z.string().min(1).max(300),
        start_date: DateValue.optional(),
        end_date: DateValue.optional(),
      }),
    )
    .max(50)
    .optional(),
  links: UrlList.optional(),
  sources: UrlList.optional(),
  other_names: z
    .array(z.object({ name: z.string().min(1).max(200) }))
    .max(50)
    .optional(),
});

const PLACE_OCD =
  /^ocd-jurisdiction\/country:us\/state:[a-z]{2}\/place:([a-z0-9_~.-]+)\/government$/;

const blankToNull = (value: string | undefined): string | null => {
  const trimmed = value?.replace(/\s+/g, ' ').trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

/** Parses `data/<st>/municipalities.yml` into a map from OCD jurisdiction id to place name. */
export function parseMunicipalityIndex(text: string): ReadonlyMap<string, string> {
  let raw: unknown;
  try {
    raw = parseYaml(text, 'municipalities');
  } catch (error) {
    if (error instanceof DataFileError) {
      return new Map();
    }
    throw error;
  }
  const parsed = MunicipalityIndexSchema.safeParse(raw);
  if (!parsed.success) {
    return new Map();
  }
  const out = new Map<string, string>();
  for (const row of parsed.data) {
    const name = row.name.replace(/\s+/g, ' ').trim();
    if (name !== '') {
      out.set(row.id.trim(), name);
    }
  }
  return out;
}

/** Extracts the place slug from an OCD place jurisdiction id, or null. */
export function placeSlugOf(jurisdictionId: string): string | null {
  const match = PLACE_OCD.exec(jurisdictionId.trim().toLowerCase());
  return match?.[1] ?? null;
}

/** One municipality person YAML file, read for listed keys only; null when invalid. */
export function parseMunicipalityPerson(
  text: string,
  state: string,
  placeNames: ReadonlyMap<string, string> = new Map(),
): MunicipalityPerson | null {
  let raw: unknown;
  try {
    raw = parseYaml(text, 'municipality');
  } catch (error) {
    if (error instanceof DataFileError) {
      return null;
    }
    throw error;
  }
  const parsed = MunicipalityFileSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const file = parsed.data;
  const party = file.party?.find((entry) => entry.end_date === undefined)?.name;
  return {
    id: file.id,
    state: state.toUpperCase(),
    name: file.name.replace(/\s+/g, ' ').trim(),
    givenName: blankToNull(file.given_name),
    familyName: blankToNull(file.family_name),
    party: blankToNull(party),
    roles: (file.roles ?? []).map((role) => {
      const jurisdictionId = role.jurisdiction.trim();
      const placeSlug = placeSlugOf(jurisdictionId);
      return {
        type: role.type.trim().toLowerCase(),
        jurisdictionId,
        placeSlug,
        placeName: placeNames.get(jurisdictionId) ?? null,
        startDate: role.start_date ?? null,
        endDate: role.end_date ?? null,
      };
    }),
    links: (file.links ?? []).map((link) => link.url),
    sources: (file.sources ?? []).map((source) => source.url),
    otherNames: (file.other_names ?? [])
      .map((entry) => entry.name.replace(/\s+/g, ' ').trim())
      .filter((entry) => entry !== ''),
  };
}

export type Municipalities = {
  readonly key: string;
  readonly edition: string;
  readonly commit: string;
  readonly people: readonly MunicipalityPerson[];
  readonly invalid: number;
};

const memo = new WeakMap<object, Map<string, Promise<Municipalities>>>();

async function load(ctx: RunContext): Promise<Municipalities> {
  const executives = await loadExecutives(ctx);
  const placeNames = new Map<string, string>();
  const rawPeople: { readonly state: string; readonly text: string }[] = [];
  const entries = readTarGz(
    await openDatasetFile(ctx, executives.key),
    (path) => MUNICIPALITIES_INDEX_PATH.test(path) || MUNICIPALITIES_PATH.test(path),
  );
  for await (const entry of entries) {
    const text = Buffer.from(entry.bytes).toString('utf8');
    if (MUNICIPALITIES_INDEX_PATH.test(entry.path)) {
      for (const [id, name] of parseMunicipalityIndex(text)) {
        placeNames.set(id, name);
      }
      continue;
    }
    const state = MUNICIPALITIES_PATH.exec(entry.path)?.[1] ?? '';
    rawPeople.push({ state, text });
  }
  const byId = new Map<string, MunicipalityPerson>();
  let invalid = 0;
  for (const item of rawPeople) {
    const person = parseMunicipalityPerson(item.text, item.state, placeNames);
    if (person === null || byId.has(person.id)) {
      invalid += 1;
    } else {
      byId.set(person.id, person);
    }
  }
  const people = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    key: executives.key,
    edition: executives.edition,
    commit: executives.commit,
    people,
    invalid,
  };
}

/** Every municipality holder of `openstates/people` at `loadExecutives`'s commit, once per run id. */
export function loadMunicipalities(ctx: RunContext): Promise<Municipalities> {
  let runs = memo.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    memo.set(ctx.bucket, runs);
  }
  let pending = runs.get(ctx.runId);
  if (pending === undefined) {
    const started = load(ctx);
    runs.set(ctx.runId, started);
    started.catch(() => runs.delete(ctx.runId));
    pending = started;
  }
  return pending;
}
