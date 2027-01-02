// Steps 5 to 8 of the bundle writer: the blocking checks. A detail names files, kinds, counts and
// keys, never a matched value.
import { officeSlugBase, personalHits } from '@citizenrun/shared';
import type { BFiling, BGeometry, BJurisdiction, BOffice, BPerson } from '@citizenrun/shared';
import {
  applyOfficeSlugTransfers,
  loadPublishedOffices,
  loadSlugRegistry,
  planOfficeSlugTransfers,
  recordedOfficeSlugTransfers,
  saveSlugRegistry,
} from '../lib/slug.ts';
import type { OfficeSlugRequest, PriorOfficeMeta, SlugKind } from '../lib/slug.ts';
import type { RunContext } from '../lib/runner.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { FULL_FILES } from './assemble.ts';
import type { AssembledRows } from './assemble.ts';
import type { BundleInputs } from './inputs.ts';
import type { PrecinctRamp } from './merge.ts';

/** A check as the manifest carries it (B-manifest `checks`). */
export type ManifestCheck = {
  readonly name: string;
  readonly passed: boolean;
  readonly detail: string;
};
/** An office whose slug fails `slug_unique`: its identity, and the identity that holds the slug. */
export type OfficeSlugClash = {
  readonly slug: string;
  readonly identity: string;
  /** Null when a registered office has another slug than its registry entry and none holds it. */
  readonly heldBy: string | null;
};
/**
 * A check's result. A failed check also carries `failures`: each failure kind with its count, for
 * the writer's `bundle.stopped` line, which logs counts (11 section 8.1), never a key or value.
 * Only `slug_unique` names what failed, in `clashes`: public offices, never a person.
 */
export type CheckResult = ManifestCheck & {
  readonly failures?: Readonly<Record<string, number>>;
  readonly clashes?: readonly OfficeSlugClash[];
};

/** The manifest's form of a check: its name, outcome and detail only. */
export function manifestCheck(check: CheckResult): ManifestCheck {
  return { name: check.name, passed: check.passed, detail: check.detail };
}

const DETAIL_MAX = 2000;
const FIRST = 5;
/** The clashing offices the `bundle.stopped` line names. */
const CLASHES_NAMED = 20;
/** From this many clashing offices on the bundle stops; fewer are left out of it. */
export const SLUG_CLASH_STOP = 50;

function cut(detail: string): string {
  const text = detail === '' ? 'none' : detail;
  return text.length <= DETAIL_MAX ? text : `${text.slice(0, DETAIL_MAX - 3)}...`;
}

/** A clash as a log line names it; with spaces for hyphens, as the logger masks a long slug. */
export function clashFields(clash: OfficeSlugClash): {
  slug: string;
  identity: string;
  held_by: string | null;
} {
  return {
    slug: clash.slug.replaceAll('-', ' '),
    identity: clash.identity.replaceAll('-', ' '),
    held_by: clash.heldBy?.replaceAll('-', ' ') ?? null,
  };
}

/**
 * Each failed check of a stopped bundle with its failure count and its failure kinds with theirs,
 * for the `bundle.stopped` line: counts, never a key, slug or value (11 section 8.1), but for the
 * first clashing offices of `slug_unique`. A stage's own check, whose counts its stage logged, has
 * `count: null`.
 */
export function failureCounts(
  failed: readonly string[],
  results: readonly CheckResult[],
): {
  check: string;
  count: number | null;
  kinds: Record<string, number>;
  offices?: ReturnType<typeof clashFields>[];
}[] {
  const byName = new Map(results.map((result) => [result.name, result]));
  return failed.map((name) => {
    const kinds = { ...(byName.get(name)?.failures ?? {}) };
    const counts = Object.values(kinds);
    const clashes = byName.get(name)?.clashes ?? [];
    return {
      check: name,
      count: counts.length === 0 ? null : counts.reduce((sum, n) => sum + n, 0),
      kinds,
      ...(clashes.length === 0
        ? {}
        : { offices: clashes.slice(0, CLASHES_NAMED).map(clashFields) }),
    };
  });
}

/** The files the loader scans whole beside those of people (PIPE-loader-gates `personal_data`). */
const SCANNED_FILES = [
  'results',
  'finance_report_deadlines',
  'campaign_links',
  'legislative_committees',
  'committee_memberships',
  'office_pay_years',
  'person_merges',
] as const;

/**
 * The offices a bundle leaves out to pass `slug_unique`: every clashing one when fewer than
 * SLUG_CLASH_STOP clash and no person's slug does; otherwise none, and the bundle stops.
 */
export function clashesToLeaveOut(check: CheckResult): readonly OfficeSlugClash[] {
  const clashes = check.clashes ?? [];
  const failures = Object.values(check.failures ?? {}).reduce((sum, n) => sum + n, 0);
  return failures === clashes.length && clashes.length < SLUG_CLASH_STOP ? clashes : [];
}

/**
 * D-084: the loader's own scan (`personalHits`) over every file it reads, with every string of a
 * person, alias or officeholder row, nested ones included. `where_to_file` is on offices and tracks
 * and is not scanned. The writer has taken out what it found before this, so a match is a fault.
 */
export function personalDataCheck(
  rows: Pick<AssembledRows, 'people' | 'person_aliases' | 'officeholders'> &
    Partial<Pick<AssembledRows, (typeof SCANNED_FILES)[number]>> & {
      readonly filings?: readonly BFiling[];
    },
): CheckResult {
  const matches: string[] = [];
  const kinds: Record<string, number> = {};
  const match = (kind: string, key: string): void => {
    matches.push(`${kind}:${key}`);
    kinds[kind] = (kinds[kind] ?? 0) + 1;
  };
  for (const file of ['people', 'person_aliases', 'officeholders', ...SCANNED_FILES] as const) {
    for (const row of rows[file] ?? []) {
      if (personalHits(file, row, { everyString: true }).length > 0) match(file, row.source_key);
    }
  }
  // Every string of every filings row, `raw` included (B-filings). A filing's key holds a
  // candidate's name, so only its position is named.
  (rows.filings ?? []).forEach((row, index) => {
    if (personalHits('filings', row).length > 0) match('filings', `#${String(index)}`);
  });
  return {
    name: 'personal_data',
    passed: matches.length === 0,
    detail: cut(
      matches.length === 0
        ? 'matches=0'
        : `matches=${String(matches.length)} first: ${matches.slice(0, FIRST).join(', ')}`,
    ),
    ...(matches.length === 0 ? {} : { failures: kinds }),
  };
}

class Failures {
  private readonly kinds = new Map<string, string[]>();

  add(kind: string, key: string): void {
    const list = this.kinds.get(kind) ?? [];
    list.push(key);
    this.kinds.set(kind, list);
  }

  get size(): number {
    return this.kinds.size;
  }

  /** Each kind with its count. */
  counts(): Record<string, number> {
    return Object.fromEntries([...this.kinds.entries()].map(([kind, keys]) => [kind, keys.length]));
  }

  detail(): string {
    if (this.kinds.size === 0) return 'failures=0';
    return [...this.kinds.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([kind, keys]) => `${kind}=${String(keys.length)} (${keys.slice(0, FIRST).join(', ')})`)
      .join('; ');
  }
}

/**
 * Every key resolves to a row of the bundle, every fallback runs through an exact district, every
 * district has a geometry row with its `geom_hash` and the WKB its quality calls for, and no
 * `source_key` repeats within a file. With `officeTypeIds` (the ids of data/office-types.yaml),
 * every form's `office_type_id` is one of them.
 */
export function integrityCheck(
  rows: AssembledRows,
  geometry: ReadonlyMap<string, BGeometry>,
  officeTypeIds: ReadonlySet<string> | null = null,
): CheckResult {
  const failures = new Failures();
  const keys = (list: readonly { source_key: string }[]) => new Set(list.map((r) => r.source_key));
  const jurisdictions = keys(rows.jurisdictions);
  const districts = new Map(rows.districts.map((d) => [d.source_key, d]));
  const offices = keys(rows.offices);
  const elections = keys(rows.elections);
  const people = keys(rows.people);
  const need = (
    kind: string,
    value: string | null,
    set: { has(key: string): boolean },
    key: string,
  ) => {
    if (value !== null && !set.has(value)) failures.add(kind, key);
  };
  for (const row of rows.jurisdictions)
    need('jurisdictions.parent_key', row.parent_key, jurisdictions, row.source_key);
  for (const row of rows.districts)
    need('districts.jurisdiction_key', row.jurisdiction_key, jurisdictions, row.source_key);
  for (const row of rows.district_fallbacks) {
    need('district_fallbacks.district_key', row.district_key, districts, row.source_key);
    need('district_fallbacks.via_district_key', row.via_district_key, districts, row.source_key);
    const via = districts.get(row.via_district_key);
    if (via !== undefined && via.geometry_quality !== 'exact') {
      failures.add('district_fallbacks.via_not_exact', row.source_key);
    }
  }
  for (const row of rows.offices) {
    need('offices.jurisdiction_key', row.jurisdiction_key, jurisdictions, row.source_key);
    need('offices.district_key', row.district_key, districts, row.source_key);
  }
  for (const row of rows.office_pay_years)
    need('office_pay_years.office_key', row.office_key, offices, row.source_key);
  for (const row of rows.office_powers)
    need('office_powers.office_key', row.office_key, offices, row.source_key);
  for (const row of rows.elections)
    need('elections.office_key', row.office_key, offices, row.source_key);
  for (const row of rows.filing_tracks)
    need('filing_tracks.election_key', row.election_key, elections, row.source_key);
  for (const row of rows.officeholders) {
    need('officeholders.office_key', row.office_key, offices, row.source_key);
    need('officeholders.person_key', row.person_key, people, row.source_key);
  }
  for (const row of rows.person_aliases)
    need('person_aliases.person_key', row.person_key, people, row.source_key);
  for (const row of rows.forms) {
    need('forms.jurisdiction_key', row.jurisdiction_key, jurisdictions, row.source_key);
    if (officeTypeIds !== null) {
      need('forms.office_type_id', row.office_type_id, officeTypeIds, row.source_key);
    }
  }
  const officeSlugs = new Set(rows.offices.map((row) => row.slug));
  for (const row of rows.results) {
    need('results.office_key', row.office_key, officeSlugs, row.source_key);
    need('results.election_key', row.election_key, elections, row.source_key);
  }
  for (const district of rows.districts) {
    const shape = geometry.get(district.source_key);
    if (shape === undefined) {
      failures.add('geometry.missing', district.source_key);
      continue;
    }
    if (shape.geom_hash !== district.geom_hash) {
      failures.add('geometry.geom_hash', district.source_key);
    }
    const hasWkb = shape.lookup_wkb !== null && shape.display_wkb !== null;
    const anyWkb = shape.lookup_wkb !== null || shape.display_wkb !== null;
    if (district.geometry_quality === 'exact' ? !hasWkb : anyWkb) {
      failures.add('geometry.wkb', district.source_key);
    }
  }
  for (const row of rows.district_registrations ?? [])
    need('district_registrations.district_key', row.district_key, districts, row.source_key);
  for (const row of rows.contact_points ?? []) {
    if (row.owner_kind === 'unit') {
      need('contact_points.owner_key', row.owner_key, jurisdictions, row.source_key);
    } else if (row.owner_kind === 'body') {
      const [unitKey = '', bodyType = ''] = row.owner_key.split('|');
      need('contact_points.owner_key', unitKey, jurisdictions, row.source_key);
      if (officeTypeIds !== null) {
        need('contact_points.office_type_id', bodyType, officeTypeIds, row.source_key);
      }
    } else {
      need('contact_points.owner_key', row.owner_key, officeSlugs, row.source_key);
    }
  }
  for (const row of rows.person_merges ?? []) {
    if (people.has(row.old_key)) {
      failures.add('person_merges.old_key_still_listed', row.source_key);
    }
    need('person_merges.new_key', row.new_key, people, row.source_key);
  }
  for (const file of [
    ...FULL_FILES,
    'district_registrations',
    'office_pay_years',
    'contact_points',
    'person_merges',
  ] as const) {
    const seen = new Set<string>();
    for (const row of rows[file] ?? []) {
      if (seen.has(row.source_key)) failures.add(`duplicate.${file}`, row.source_key);
      seen.add(row.source_key);
    }
  }
  return {
    name: 'referential_integrity',
    passed: failures.size === 0,
    detail: cut(failures.detail()),
    ...(failures.size === 0 ? {} : { failures: failures.counts() }),
  };
}

/** The name of the precinct ramp's check (PIPE-bundle-writer step 4). */
export const PRECINCT_RAMP_CHECK = 'precinct_ramp';

/**
 * The non-blocking `precinct_ramp` check: P, the previous full bundle's precinct offices, the
 * bundle's own, and the rollout states held back (`none` when none is).
 */
export function precinctRampCheck(
  ramp: Pick<PrecinctRamp, 'previous' | 'bundle' | 'held'>,
): ManifestCheck {
  return {
    name: PRECINCT_RAMP_CHECK,
    passed: true,
    detail: cut(
      `previous=${String(ramp.previous)} bundle=${String(ramp.bundle)} held=${
        ramp.held.length === 0 ? 'none' : ramp.held.join(',')
      }`,
    ),
  };
}

function matches(name: string, check: string): boolean {
  return name === check || name.startsWith(`${check}:`);
}

/**
 * Stage 1's checks for the manifest: for each state of the bundle, the newer of its `_meta.json`
 * and its newest failure record decides; `listing_header`, `unit_counts` and `join_rate` pass when
 * every such state's newest result passed, and each gets `geometry_valid:<ST>`. A state with no
 * complete output is left out of the bundle and listed in the coverage's `missing_states`, so its
 * failure does not stop the bundle.
 */
export function copyStage1Checks(inputs: BundleInputs): readonly CheckResult[] {
  const failing = new Map<string, readonly string[]>();
  for (const state of inputs.states) {
    const { meta, failure } = state.base;
    failing.set(
      state.state,
      failure !== null && failure.finishedAt > meta.finished_at
        ? failure.failedChecks
        : meta.checks.filter((check) => !check.passed).map((check) => check.name),
    );
  }
  const states = [...failing.keys()].sort();
  const national = ['listing_header', 'unit_counts', 'join_rate'].map((name): CheckResult => {
    const bad = states.filter((state) => (failing.get(state) ?? []).some((n) => matches(n, name)));
    return {
      name,
      passed: bad.length === 0,
      detail: cut(`states=${String(states.length)} failing=${bad.join(',')}`),
      ...(bad.length === 0 ? {} : { failures: { states: bad.length } }),
    };
  });
  const geometry = inputs.states.map((state): CheckResult => {
    const bad = (failing.get(state.state) ?? []).some((n) => matches(n, 'geometry_valid'));
    return {
      name: `geometry_valid:${state.state}`,
      passed: !bad,
      detail: bad ? 'the newest stage 1 run failed geometry_valid' : 'passed',
      ...(bad ? { failures: { stage1_runs: 1 } } : {}),
    };
  });
  return [...national, ...geometry];
}

export type UpdateSlugRegistriesOptions = {
  readonly offices?: readonly Pick<BOffice, 'slug' | 'title'>[];
  readonly jurisdictions?: readonly Pick<BJurisdiction, 'source_key' | 'name' | 'state'>[];
  readonly priorOffices?: ReadonlyMap<string, PriorOfficeMeta> | null;
};

/**
 * PIPE-slugs, step 8: a registered identity keeps its slug, and a new identity's slug is held by no
 * registry entry (retired ones included) and by no other identity of the bundle — except when a
 * unit replaces exactly one office with one compatible office on the same land, which transfers
 * the old slug and retires the old identity's claim; people by `source_key` the same way. Stage 4
 * plans and records these transfers; they are only replayed here, and planned here only for a
 * reference without a record that claims a held slug. On a pass, and unless `dryRun`, both
 * registries are written. A failure counts each slug kind (`offices`, `people`) by why it failed:
 * `changed`, a registered identity whose slug differs from its registry entry; `taken`, a new
 * identity whose slug another holds; and names each office that failed.
 */
export async function updateSlugRegistries(
  ctx: RunContext,
  refs: ReadonlyMap<string, OfficeRefRow>,
  people: readonly BPerson[],
  dryRun: boolean,
  options: UpdateSlugRegistriesOptions = {},
): Promise<CheckResult> {
  const collisions = new Set<string>();
  const kinds: Record<string, number> = {};
  const clashes: OfficeSlugClash[] = [];
  const check = (
    kind: SlugKind,
    registry: ReadonlyMap<string, string>,
    wanted: readonly { identity: string; slug: string }[],
  ): Map<string, string> => {
    const fail = (identity: string, slug: string, why: 'changed' | 'taken'): void => {
      collisions.add(slug);
      kinds[`${kind}.${why}`] = (kinds[`${kind}.${why}`] ?? 0) + 1;
      if (kind === 'offices') clashes.push({ slug, identity, heldBy: held.get(slug) ?? null });
    };
    const next = new Map(registry);
    const held = new Map<string, string>();
    for (const [identity, slug] of registry) held.set(slug, identity);
    for (const { identity, slug } of wanted) {
      const registered = registry.get(identity);
      if (registered !== undefined) {
        if (registered !== slug) fail(identity, slug, 'changed');
        continue;
      }
      const holder = held.get(slug);
      if (holder !== undefined && holder !== identity) {
        fail(identity, slug, 'taken');
        continue;
      }
      held.set(slug, identity);
      next.set(identity, slug);
    }
    held.clear();
    return next;
  };
  let offices: Map<string, string>;
  {
    const officeRegistry = await loadSlugRegistry(ctx.bucket, 'offices');
    const refList = [...refs.values()];
    const replayedRegistry = applyOfficeSlugTransfers(
      officeRegistry,
      recordedOfficeSlugTransfers(officeRegistry, refList),
    );
    // Stage 4 gives a held slug to a new office only by a transfer, so a claim without a record names
    // the one successor, however many other new offices the land has. Only load the previous full
    // bundle's offices and build slug-base requests when an unregistered office actually claims a
    // held slug, avoiding multi-gigabyte heap spikes during nationwide bundle assembly.
    const held = new Set(replayedRegistry.values());
    const claimRefs = refList.filter(
      (ref) =>
        ref.slug_from === undefined && !replayedRegistry.has(ref.identity) && held.has(ref.slug),
    );
    let effectiveOfficeRegistry = replayedRegistry;
    if (claimRefs.length > 0) {
      const claimSlugs = new Set(claimRefs.map((ref) => ref.slug));
      const claimUnitKeys = new Set(claimRefs.map((ref) => ref.jurisdiction_key));
      const priorOffices =
        options.priorOffices !== undefined
          ? options.priorOffices
          : await loadPublishedOffices(ctx.bucket, undefined, claimUnitKeys);
      const officeBySlug = new Map<string, Pick<BOffice, 'slug' | 'title'>>();
      for (const office of options.offices ?? []) {
        if (claimSlugs.has(office.slug)) officeBySlug.set(office.slug, office);
      }
      const jurisdictionByKey = new Map<
        string,
        Pick<BJurisdiction, 'source_key' | 'state' | 'name'>
      >();
      for (const unit of options.jurisdictions ?? []) {
        if (claimUnitKeys.has(unit.source_key)) jurisdictionByKey.set(unit.source_key, unit);
      }
      const refByIdentity = new Map(claimRefs.map((ref) => [ref.identity, ref]));
      const claims: OfficeSlugRequest[] = claimRefs.map((ref) => {
        const office = officeBySlug.get(ref.slug);
        const unit = jurisdictionByKey.get(ref.jurisdiction_key);
        const base =
          office !== undefined && unit !== undefined
            ? officeSlugBase(unit.state, unit.name, office.title)
            : '';
        return {
          identity: ref.identity,
          base,
          officeTypeId: ref.office_type_id,
          jurisdictionKey: ref.jurisdiction_key,
          jurisdictionKind: ref.jurisdiction_kind,
          districtKey: ref.district_key,
        };
      });
      const acceptedTransfers = planOfficeSlugTransfers(replayedRegistry, claims, {
        activeIdentities: new Set(refList.map((ref) => ref.identity)),
        priorOffices,
      }).filter((transfer) => refByIdentity.get(transfer.toIdentity)?.slug === transfer.slug);
      effectiveOfficeRegistry = applyOfficeSlugTransfers(replayedRegistry, acceptedTransfers);
    }
    held.clear();
    offices = check(
      'offices',
      effectiveOfficeRegistry,
      refList.map((ref) => ({ identity: ref.identity, slug: ref.slug })),
    );
  }
  const persons = check(
    'people',
    await loadSlugRegistry(ctx.bucket, 'people'),
    people.map((person) => ({ identity: person.source_key, slug: person.slug })),
  );
  if (collisions.size > 0) {
    return {
      name: 'slug_unique',
      passed: false,
      detail: cut(
        `collisions=${String(collisions.size)} first: ${[...collisions].sort().slice(0, FIRST).join(', ')}`,
      ),
      failures: kinds,
      ...(clashes.length === 0 ? {} : { clashes }),
    };
  }
  if (!dryRun) {
    await saveSlugRegistry(ctx.bucket, 'offices', offices);
    await saveSlugRegistry(ctx.bucket, 'people', persons);
  }
  return { name: 'slug_unique', passed: true, detail: 'collisions=0' };
}
