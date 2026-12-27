// The people facts stage 13 reads from the newest published `full` bundle: the people keys, each
// person's party, website, name and last name, and the current officeholders of a body's offices.
// Read with the bundle's manifest, each file checked against its SHA-256 (B-people, B-officeholders,
// B-offices). No money row and no vote is read here.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { Readable } from 'node:stream';
import {
  BundleManifestSchema,
  BundlePointerSchema,
  IsoDateSchema,
  SourceKeySchema,
} from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';

/** No `bundles/index/full.json`: a command that needs the people facts stops (`full_bundle_missing`). */
export class FullBundleMissingError extends Error {
  override readonly name = 'FullBundleMissingError';

  constructor() {
    super('no published full bundle');
  }
}

/** The pointer names a manifest or a file that is absent, invalid or differs from its manifest entry. */
export class FullBundleInvalidError extends Error {
  override readonly name = 'FullBundleInvalidError';

  constructor(what: string) {
    super(`the published full bundle is not readable: ${what}`);
  }
}

/** One officeholding in a state, with seat and jurisdiction details for disclosure matching. */
export type StateSeatHolding = {
  readonly personKey: string;
  readonly officeKey: string;
  readonly officeTypeId: string;
  readonly officeTitle: string | null;
  readonly jurisdictionKey: string;
  readonly jurisdictionName: string | null;
  readonly jurisdictionKind: string | null;
  readonly countyName: string | null;
  readonly districtKey: string | null;
  readonly seatLabel: string | null;
  readonly since: string | null;
  readonly until: string | null;
  readonly personSourceUrl: string | null;
};

export type PeopleFacts = {
  readonly fullVersion: string;
  /** People source keys of the newest published full bundle. */
  readonly known: ReadonlySet<string>;
  partyOf(personKey: string): string | null;
  websiteOf(personKey: string): string | null;
  nameOf(personKey: string): string | null;
  /** B-people last_name, for the dispute loop's text check. */
  lastNameOf(personKey: string): string | null;
  /**
   * Person key to office key: the current officeholders of offices of these types, in the state
   * (`state:<state>`) or, for a local body (`jurisdiction` set), in that jurisdiction.
   */
  currentOffices(body: {
    officeTypeIds: readonly string[];
    state: string | null;
    jurisdiction?: string | null;
  }): ReadonlyMap<string, string>;
  /** The officeholder row's `since` for this person and office; null when unknown or absent. */
  currentSince(personKey: string, officeKey: string): string | null;
  /**
   * Person key to ended service span for offices of these types, in the state (`state:<state>`) or
   * jurisdiction: read from officeholder rows whose `until` is non-null.
   */
  pastOffices?(body: {
    officeTypeIds: readonly string[];
    state: string | null;
    jurisdiction?: string | null;
  }): ReadonlyMap<
    string,
    { readonly from: string | null; readonly to: string; readonly office?: string }
  >;
  /** All current and past seat holdings in `state` (state and local offices), for statement matching. */
  stateSeatHoldings?(state: string): readonly StateSeatHolding[];
};

// Only the columns read here; the bundle's own schemas checked the rest when it was written.
export const PersonFactsRowSchema = z.looseObject({
  source_key: SourceKeySchema,
  name: z.string(),
  last_name: z.string().nullable(),
  party: z.string().nullable(),
  website: z.string().nullable(),
});
export const OfficeholderFactsRowSchema = z.looseObject({
  person_key: SourceKeySchema,
  office_key: z.string().min(1),
  seat_label: z.string().nullable().optional(),
  since: IsoDateSchema.nullable().optional(),
  until: IsoDateSchema.nullable(),
  term_end: IsoDateSchema.nullable().optional(),
  field_meta: z
    .record(z.string(), z.looseObject({ source_url: z.string().nullable().optional() }))
    .optional(),
});
export const OfficeFactsRowSchema = z.looseObject({
  source_key: z.string().min(1),
  office_type_id: z.string().min(1),
  jurisdiction_key: z.string().min(1),
  district_key: z.string().min(1).optional(),
  title: z.string().min(1).optional(),
  term_years: z.number().positive().nullable().optional(),
});
export const JurisdictionFactsRowSchema = z.looseObject({
  source_key: z.string().min(1),
  name: z.string().min(1),
  state: z.string().min(2).max(2),
  kind: z.string().min(1),
  parent_key: z.string().nullable().optional(),
});

export type PersonFactsRow = z.infer<typeof PersonFactsRowSchema>;
export type OfficeholderFactsRow = z.infer<typeof OfficeholderFactsRowSchema>;
export type OfficeFactsRow = z.infer<typeof OfficeFactsRowSchema>;
export type JurisdictionFactsRow = z.infer<typeof JurisdictionFactsRowSchema>;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** The people facts of one full bundle's rows (pure; readPeopleFacts reads the rows). */
export function buildPeopleFacts(input: {
  readonly fullVersion: string;
  readonly people: readonly PersonFactsRow[];
  readonly officeholders: readonly OfficeholderFactsRow[];
  readonly offices: readonly OfficeFactsRow[];
  readonly jurisdictions?: readonly JurisdictionFactsRow[];
}): PeopleFacts {
  const people = new Map<string, PersonFactsRow>();
  for (const row of input.people) {
    if (!people.has(row.source_key)) people.set(row.source_key, row);
  }
  const offices = new Map<string, OfficeFactsRow>();
  for (const row of input.offices) {
    if (!offices.has(row.source_key)) offices.set(row.source_key, row);
  }
  const jurisdictions = new Map<string, JurisdictionFactsRow>();
  for (const row of input.jurisdictions ?? []) {
    if (!jurisdictions.has(row.source_key)) jurisdictions.set(row.source_key, row);
  }
  const countyOf = (jurisdiction: JurisdictionFactsRow | undefined): string | null => {
    if (jurisdiction === undefined) return null;
    if (jurisdiction.kind === 'county') return jurisdiction.name;
    let parentKey = jurisdiction.parent_key ?? null;
    for (let depth = 0; depth < 4 && parentKey !== null; depth += 1) {
      const parent = jurisdictions.get(parentKey);
      if (parent === undefined) return null;
      if (parent.kind === 'county') return parent.name;
      parentKey = parent.parent_key ?? null;
    }
    return null;
  };
  // Resolve each pair once. A current row wins, then the latest end. Ties keep input order.
  const service = new Map<string, Map<string, OfficeholderFactsRow>>();
  for (const row of input.officeholders) {
    const terms = service.get(row.person_key) ?? new Map<string, OfficeholderFactsRow>();
    const previous = terms.get(row.office_key);
    if (
      !previous ||
      (previous.until !== null && (row.until === null || row.until > previous.until))
    ) {
      terms.set(row.office_key, row);
    }
    service.set(row.person_key, terms);
  }
  // Current holders in person-key then office-key byte order, so a person holding two offices of
  // one body's types always gives the same office.
  const current = input.officeholders
    .filter((row) => row.until === null)
    .sort((a, b) => byteOrder(a.person_key, b.person_key) || byteOrder(a.office_key, b.office_key));
  const ended = input.officeholders
    .filter((row): row is OfficeholderFactsRow & { until: string } => row.until !== null)
    .sort((a, b) => byteOrder(a.person_key, b.person_key) || byteOrder(a.office_key, b.office_key));
  const allHoldings = [...input.officeholders].sort(
    (a, b) =>
      byteOrder(a.person_key, b.person_key) ||
      byteOrder(a.office_key, b.office_key) ||
      byteOrder(a.until ?? '', b.until ?? ''),
  );
  const holdingsByState = new Map<string, StateSeatHolding[]>();
  return {
    fullVersion: input.fullVersion,
    known: new Set(people.keys()),
    partyOf: (key) => people.get(key)?.party ?? null,
    websiteOf: (key) => people.get(key)?.website ?? null,
    nameOf: (key) => people.get(key)?.name ?? null,
    lastNameOf: (key) => people.get(key)?.last_name ?? null,
    currentOffices(body) {
      const types = new Set(body.officeTypeIds);
      const local = body.jurisdiction ?? null;
      const jurisdiction = local ?? (body.state === null ? null : `state:${body.state}`);
      const out = new Map<string, string>();
      for (const holder of current) {
        const office = offices.get(holder.office_key);
        if (office === undefined || !types.has(office.office_type_id)) continue;
        if (jurisdiction !== null && office.jurisdiction_key !== jurisdiction) continue;
        if (!out.has(holder.person_key)) out.set(holder.person_key, holder.office_key);
      }
      return out;
    },
    currentSince(personKey, officeKey) {
      return service.get(personKey)?.get(officeKey)?.since ?? null;
    },
    pastOffices(body) {
      const types = new Set(body.officeTypeIds);
      const local = body.jurisdiction ?? null;
      const jurisdiction = local ?? (body.state === null ? null : `state:${body.state}`);
      const out = new Map<string, { from: string | null; to: string; office: string }>();
      for (const holder of ended) {
        const office = offices.get(holder.office_key);
        if (office === undefined || !types.has(office.office_type_id)) continue;
        if (jurisdiction !== null && office.jurisdiction_key !== jurisdiction) continue;
        const since = holder.since ?? null;
        const had = out.get(holder.person_key);
        if (had === undefined) {
          out.set(holder.person_key, { from: since, to: holder.until, office: holder.office_key });
        } else {
          const from =
            had.from === null
              ? since
              : since === null
                ? had.from
                : since < had.from
                  ? since
                  : had.from;
          const later = holder.until > had.to;
          const to = later ? holder.until : had.to;
          const officeKey = later ? holder.office_key : had.office;
          out.set(holder.person_key, { from, to, office: officeKey });
        }
      }
      return out;
    },
    stateSeatHoldings(state) {
      const cached = holdingsByState.get(state);
      if (cached !== undefined) return cached;
      const statePrefix = `${state.toLowerCase()}-`;
      const stateJurisdiction = `state:${state}`;
      const out: StateSeatHolding[] = [];
      for (const holder of allHoldings) {
        const office = offices.get(holder.office_key);
        if (office === undefined) continue;
        const jurisdiction = jurisdictions.get(office.jurisdiction_key);
        const matchesState =
          jurisdiction !== undefined
            ? jurisdiction.state === state
            : office.jurisdiction_key === stateJurisdiction ||
              office.source_key.startsWith(statePrefix);
        if (!matchesState) continue;
        out.push({
          personKey: holder.person_key,
          officeKey: holder.office_key,
          officeTypeId: office.office_type_id,
          officeTitle: office.title ?? null,
          jurisdictionKey: office.jurisdiction_key,
          jurisdictionName: jurisdiction?.name ?? null,
          jurisdictionKind: jurisdiction?.kind ?? null,
          countyName: countyOf(jurisdiction),
          districtKey: office.district_key ?? null,
          seatLabel: holder.seat_label ?? null,
          since: holder.since ?? null,
          until: holder.until,
          personSourceUrl: holder.field_meta?.person?.source_url ?? null,
        });
      }
      holdingsByState.set(state, out);
      return out;
    },
  };
}

/** A manifest path resolved against its bundle folder; it never leaves `bundles/`. */
function bundleKey(version: string, path: string): string {
  const key = posix.normalize(posix.join(`bundles/${version}`, path));
  if (!key.startsWith(`bundles/${version}/`) || key.split('/').includes('..')) {
    throw new FullBundleInvalidError('a manifest path leaves bundles/');
  }
  return key;
}

/** Every row of the manifest's files of one name, each file checked against its entry. */
async function readRows<T>(
  ctx: RunContext,
  manifest: BundleManifest,
  name: 'people' | 'officeholders' | 'offices' | 'jurisdictions',
  schema: z.ZodType<T>,
): Promise<T[]> {
  const rows: T[] = [];
  const parts = manifest.files.filter((file) => file.name === name);
  if (parts.length === 0) throw new FullBundleInvalidError(`the ${name} entry is absent`);
  const seen = new Set<string>();
  for (const entry of parts) {
    const key = bundleKey(manifest.version, entry.path);
    if (seen.has(key)) throw new FullBundleInvalidError(`the ${name} file is repeated`);
    seen.add(key);
    const before = rows.length;
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes === null) throw new FullBundleInvalidError(`the ${name} file is absent`);
    if (
      bytes.byteLength !== entry.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== entry.sha256
    ) {
      throw new FullBundleInvalidError(`the ${name} file differs from its manifest entry`);
    }
    for await (const row of readNdjsonGz(Readable.from([Buffer.from(bytes)]), schema)) {
      rows.push(row);
    }
    if (rows.length - before !== entry.rows)
      throw new FullBundleInvalidError(`the ${name} count differs from its manifest entry`);
  }
  return rows;
}

/**
 * The people facts of the full bundle `bundles/index/full.json` names. FullBundleMissingError when
 * the pointer is absent; FullBundleInvalidError when its manifest or a file cannot be read.
 */
export async function readPeopleRows(ctx: RunContext) {
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null) throw new FullBundleMissingError();
  const manifest = await ctx.bucket.getJson(pointer.manifest, BundleManifestSchema);
  if (manifest === null) throw new FullBundleInvalidError('the manifest is absent');
  if (pointer.kind !== 'full' || manifest.kind !== 'full' || manifest.version !== pointer.version)
    throw new FullBundleInvalidError('the manifest differs from the full pointer');
  return {
    fullVersion: manifest.version,
    legislatureEdition: manifest.datasets['openstates-people']?.edition,
    people: await readRows(ctx, manifest, 'people', z.object(PersonFactsRowSchema.shape)),
    officeholders: await readRows(
      ctx,
      manifest,
      'officeholders',
      z.object(OfficeholderFactsRowSchema.shape),
    ),
    offices: await readRows(ctx, manifest, 'offices', z.object(OfficeFactsRowSchema.shape)),
    jurisdictions: manifest.files.some((file) => file.name === 'jurisdictions')
      ? await readRows(ctx, manifest, 'jurisdictions', z.object(JurisdictionFactsRowSchema.shape))
      : [],
  };
}

export async function readPeopleFacts(ctx: RunContext): Promise<PeopleFacts> {
  return buildPeopleFacts(await readPeopleRows(ctx));
}
