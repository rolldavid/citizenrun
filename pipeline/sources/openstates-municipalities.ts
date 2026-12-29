// Municipal officeholders (mayors) from the openstates/people repository's
// `data/<st>/municipalities/*.yml` and `data/<st>/municipalities.yml`, read from the same tarball
// as `loadExecutives`. Only name, party, roles, links, sources and other_names are read; email,
// offices, address, phone, fax and image are dropped at parse (D-084, D-313).
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { openDatasetFile } from './dataset.ts';
import {
  MUNICIPALITIES_INDEX_PATH,
  MUNICIPALITIES_PATH,
  isCurrentRole,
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
  /** Wikidata Q-id when declared by the person file's `ids` or `other_identifiers`. */
  readonly wikidataQid?: string;
  /** Bioguide id when declared by the person file's `other_identifiers`. */
  readonly bioguideId?: string;
};

const DateValue = z
  .union([z.string(), z.date()])
  .transform((value) => (typeof value === 'string' ? value : value.toISOString().slice(0, 10)))
  .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/));

// An invalid party history makes affiliation unknown without invalidating the person's roles.
const PartyDay = DateValue.pipe(z.iso.date());
const Affiliations = z
  .array(
    z.object({
      name: z.string().max(100).trim().min(1),
      start_date: PartyDay.optional(),
      end_date: PartyDay.optional(),
    }),
  )
  .max(20)
  .catch([]);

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
  party: Affiliations.optional(),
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
  ids: z
    .object({
      wikidata: z
        .string()
        .regex(/^Q\d+$/)
        .optional(),
    })
    .optional(),
  other_identifiers: z
    .array(
      z.object({
        scheme: z.string().max(100),
        identifier: z.string().max(100),
      }),
    )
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
  const out = new Map<string, string>();
  addPlaces(text, out, new Set());
  return out;
}
function addPlaces(text: string, out: Map<string, string>, conflicts: Set<string>, state?: string) {
  let raw: unknown;
  try {
    raw = parseYaml(text, 'municipalities');
  } catch (error) {
    if (error instanceof DataFileError) {
      return;
    }
    throw error;
  }
  const parsed = MunicipalityIndexSchema.safeParse(raw);
  if (!parsed.success) {
    return;
  }
  for (const row of parsed.data) {
    const name = row.name.replace(/\s+/g, ' ').trim();
    const id = row.id.trim();
    if (
      !name ||
      conflicts.has(id) ||
      (state && !id.startsWith('ocd-jurisdiction/country:us/state:' + state + '/'))
    )
      continue;
    const prior = out.get(id);
    if (prior !== undefined && prior !== name) {
      conflicts.add(id);
      out.delete(id);
    } else out.set(id, name);
  }
}

/** Extracts the place slug from an OCD place jurisdiction id, or null. */
export function placeSlugOf(jurisdictionId: string): string | null {
  const match = PLACE_OCD.exec(jurisdictionId.trim().toLowerCase());
  return match?.[1] ?? null;
}

function partyOn(entries: z.infer<typeof Affiliations>, day: string | undefined): string | null {
  if (day !== undefined && !PartyDay.safeParse(day).success) return null;
  const active = new Set<string>();
  for (const entry of entries) {
    const startDate = entry.start_date ?? null;
    const endDate = entry.end_date ?? null;
    if (startDate && endDate && startDate > endDate) return null;
    // Standalone callers without a reference date cannot resolve a dated history.
    if (day === undefined) {
      if (startDate || endDate) return null;
    } else if (!isCurrentRole({ startDate, endDate }, day)) continue;
    active.add(entry.name.replace(/\s+/gu, ' '));
  }
  return active.size === 1 ? ([...active][0] ?? null) : null;
}

/** One municipality person YAML file, read for listed keys only; null when invalid. */
export function parseMunicipalityPerson(
  text: string,
  state: string,
  placeNames: ReadonlyMap<string, string> = new Map(),
  day?: string,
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
  const rawWikidata =
    file.ids?.wikidata ??
    file.other_identifiers?.find((entry) => entry.scheme.trim().toLowerCase() === 'wikidata')
      ?.identifier;
  const wikidataQid =
    rawWikidata !== undefined && /^Q\d+$/u.test(rawWikidata.trim())
      ? rawWikidata.trim()
      : undefined;
  const rawBioguide = file.other_identifiers?.find(
    (entry) => entry.scheme.trim().toLowerCase() === 'bioguide',
  )?.identifier;
  const bioguideId =
    rawBioguide !== undefined && /^[A-Z]\d{6}$/u.test(rawBioguide.trim())
      ? rawBioguide.trim()
      : undefined;
  return {
    id: file.id,
    state: state.toUpperCase(),
    name: file.name.replace(/\s+/g, ' ').trim(),
    givenName: blankToNull(file.given_name),
    familyName: blankToNull(file.family_name),
    party: partyOn(file.party ?? [], day),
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
    ...(wikidataQid === undefined ? {} : { wikidataQid }),
    ...(bioguideId === undefined ? {} : { bioguideId }),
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
  const conflicts = new Set<string>();
  const rawPeople: { readonly state: string; readonly text: string }[] = [];
  const entries = readTarGz(
    await openDatasetFile(ctx, executives.key),
    (path) => MUNICIPALITIES_INDEX_PATH.test(path) || MUNICIPALITIES_PATH.test(path),
  );
  for await (const entry of entries) {
    const text = Buffer.from(entry.bytes).toString('utf8');
    const indexState = MUNICIPALITIES_INDEX_PATH.exec(entry.path)?.[1];
    if (indexState) {
      addPlaces(text, placeNames, conflicts, indexState);
      continue;
    }
    const state = MUNICIPALITIES_PATH.exec(entry.path)?.[1] ?? '';
    rawPeople.push({ state, text });
  }
  const byId = new Map<string, MunicipalityPerson | null>();
  let invalid = 0;
  for (const item of rawPeople) {
    const person = parseMunicipalityPerson(item.text, item.state, placeNames, ctx.today);
    if (person === null) {
      invalid += 1;
      continue;
    }
    // One person's service in another state is not a conflicting copy of this state file.
    const key = person.state + ':' + person.id;
    const prior = byId.get(key);
    if (prior === undefined) {
      byId.set(key, person);
    } else if (prior) {
      if (!isDeepStrictEqual({ ...prior, party: null }, { ...person, party: null })) {
        byId.set(key, null);
        invalid++;
      } else if (prior.party !== person.party) byId.set(key, { ...prior, party: null });
    }
  }
  const people: MunicipalityPerson[] = [];
  for (const person of byId.values()) {
    if (!person) continue;
    // A disputed index name must not be recovered by the holder's slug fallback.
    const roles = person.roles.map((r) =>
      conflicts.has(r.jurisdictionId) ? { ...r, placeSlug: null } : r,
    );
    people.push({ ...person, roles });
  }
  people.sort((a, b) => (a.id === b.id ? a.state.localeCompare(b.state) : a.id < b.id ? -1 : 1));
  return {
    key: executives.key,
    edition: executives.edition,
    commit: executives.commit,
    people,
    invalid,
  };
}

/** Every municipality holder of `openstates/people` at `loadExecutives`'s commit, once per run id and day. */
export function loadMunicipalities(ctx: RunContext): Promise<Municipalities> {
  let runs = memo.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    memo.set(ctx.bucket, runs);
  }
  const key = ctx.runId + '|' + ctx.today;
  let pending = runs.get(key);
  if (pending === undefined) {
    const started = load(ctx);
    runs.set(key, started);
    started.catch(() => runs.delete(key));
    pending = started;
  }
  return pending;
}
