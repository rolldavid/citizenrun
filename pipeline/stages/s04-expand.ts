// Stage 4 (PIPE-expand): reads the state's template output, stage 1's units and districts, stage
// 2's office references, the slug registry, the block table and the pay stage's rows, and writes
// the offices and elections the template gives (expandState) and the pay join's conflicts.
import { rulesFor } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  BDistrictFallbackSchema,
  BDistrictSchema,
  BGeometrySchema,
  BJurisdictionSchema,
} from '@citizenrun/shared';
import type { BDistrict, BGeometry } from '@citizenrun/shared';
import type { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { ConflictRowSchema, writeConflicts } from '../lib/conflicts.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageMeta, StageModule, StageResult } from '../lib/runner.ts';
import { assignSlugs, loadSlugRegistry } from '../lib/slug.ts';
import type { SlugRegistry } from '../lib/slug.ts';
import { loadTimezoneRegister, zoneForCounty } from '../lib/timezones.ts';
import { LISTING_DATASET, readParsedListing } from '../sources/census-gus.ts';
import type { ParsedListingRow } from '../sources/census-gus.ts';
import { BlockTableRowSchema, PL_DATASET } from '../sources/pl94171.ts';
import { readTemplateOutput } from '../templates/output.ts';
import type { StateTemplate } from '../templates/schema.ts';
import { InventoryRowSchema } from './contests/inventory.ts';
import { fallbackDistricts } from './expand/districts.ts';
import {
  PAY_CHECK,
  SLUG_UNIQUE,
  TEMPLATE_PATTERN,
  expandCheck,
  expandState,
  payCheck,
} from './expand/expand-state.ts';
import type { ExpandCheck, ExpandOutput } from './expand/expand-state.ts';
import { EligibilityTooLongError } from './expand/eligibility.ts';
import { inventoryOffices } from './expand/inventory-offices.ts';
import type { InventoryUnitOffice } from './expand/inventory-offices.ts';
import { PAY_COUNTS, readPayInputs } from './expand/pay.ts';
import { countyBlockSums } from './expand/population.ts';
import type { BlockSumInput } from './expand/population.ts';
import { referencedCountySets } from './expand/statewide.ts';
import { planUnits } from './expand/units.ts';
import type { ExpandUnit } from './expand/units.ts';
import { fallbackRow, unionRow } from './shared/geometry-rows.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
import { loadRelevanceDefaults } from './shared/reference.ts';
import { repoRoot } from './shared/repo.ts';
import { rulesFixtureInfo } from './shared/rules-fixtures.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';
import { S03_CONTESTS_FILES } from './s03-contests.ts';

/** The names given to `writeRows` for each of stage 4's files. */
export const S04_FILES = {
  offices: 'offices',
  officePowers: 'office_powers',
  elections: 'elections',
  jurisdictions: 'jurisdictions',
  districts: 'districts',
  districtFallbacks: 'district_fallbacks',
  geometry: 'geometry',
  officeRefs: OFFICE_REFS_FILE,
} as const;

export const S04_BLOCKING_CHECKS = [
  'slug_unique',
  'template_pattern',
  'eligibility_length',
] as const;

/** The counter of conflict rows the conflicts file's schema refused (kept in `field_meta` only). */
export const CONFLICT_ROWS_REFUSED = 'conflict_rows_refused';

/**
 * The rows the conflicts file accepts, and the number it refuses. A refused row's disagreement
 * stays in its field's `conflict` (D-944).
 */
export function acceptedConflicts(rows: readonly ConflictRow[]): {
  readonly rows: readonly ConflictRow[];
  readonly refused: number;
} {
  const accepted = rows.filter((row) => ConflictRowSchema.safeParse(row).success);
  return { rows: accepted, refused: rows.length - accepted.length };
}

/** An input stage 4 needs and the bucket does not hold; names the input, never a value. */
export class ExpandInputMissing extends Error {
  override readonly name = 'ExpandInputMissing';

  constructor(state: string, input: string) {
    super(`stage 4 for ${state} has no ${input}`);
  }
}

export type S04Deps = { readonly rulesFor: (state: string) => StateRules | null };

/**
 * The slug assigner of a run: the registry's assignment (PIPE-slugs), leaving out any identity whose
 * slug the registry holds for another identity, so that office fails `slug_unique`.
 */
export function registrySlugAssigner(
  registry: SlugRegistry,
): (requests: readonly { identity: string; base: string }[]) => ReadonlyMap<string, string> {
  const holders = new Map<string, Set<string>>();
  for (const [identity, slug] of registry) {
    const set = holders.get(slug) ?? new Set<string>();
    set.add(identity);
    holders.set(slug, set);
  }
  return (requests) => {
    const { assigned } = assignSlugs(registry, requests);
    const kept = new Map<string, string>();
    for (const [identity, slug] of assigned) {
      const held = holders.get(slug);
      if (held !== undefined && [...held].some((other) => other !== identity)) {
        continue;
      }
      kept.set(identity, slug);
    }
    return kept;
  };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * The block sums of the counties the referenced county sets list, from stage 1's block table, with
 * the proof stage 1 gives its own block sums; null when the table, its edition or that proof is
 * missing.
 */
async function blockSumsFor(
  ctx: RunContext,
  state: string,
  template: StateTemplate,
  meta: StageMeta,
  districts: readonly BDistrict[],
): Promise<BlockSumInput | null> {
  const ids = new Set(referencedCountySets(template));
  // Five-digit members only: a county subdivision member leaves its set's population null.
  const counties = new Set(
    template.county_sets
      .filter((set) => ids.has(set.id))
      .flatMap((set) => set.counties)
      .filter((geoid) => /^\d{5}$/.test(geoid)),
  );
  const edition = meta.datasets[PL_DATASET]?.edition;
  if (edition === undefined) {
    return null;
  }
  const proofDistrict = [...districts]
    .sort((a, b) => byteOrder(a.source_key, b.source_key))
    .find(
      (d) =>
        d.field_meta['population']?.population_source === 'pl94171-block-sum' &&
        d.field_meta['population'].source_url !== null,
    );
  const proof = proofDistrict?.field_meta['population'];
  if (proof?.source_url === null || proof?.source_url === undefined) {
    return null;
  }
  const found = await ctx.bucket.getStream(
    bucketKeys.dataset(PL_DATASET, edition, `blocks-${state}.ndjson.gz`),
  );
  if (found === null) {
    return null;
  }
  const kept: { geoid: string; p1: number; p3: number }[] = [];
  for await (const row of readNdjsonGz(found.body, BlockTableRowSchema)) {
    if (counties.has(row.geoid.slice(0, 5))) {
      kept.push({ geoid: row.geoid, p1: row.p1, p3: row.p3 });
    }
  }
  return {
    byCounty: countyBlockSums(kept, counties),
    proof: { source_url: proof.source_url, checked_at: proof.checked_at },
  };
}

/** The non-blocking check of step 3a's counts. */
export const INVENTORY_CHECK = 'inventory';
/** Step 3a's own slug check; blocking through `slug_unique` (a name followed by `:`). */
export const INVENTORY_SLUG_CHECK = `${SLUG_UNIQUE}:inventory`;
/** Step 3a's counts, in the order the `inventory` check lists them. */
export const INVENTORY_COUNTS = [
  'inventory_offices',
  'placeholder_replaced',
  'inventory_absent',
  'inventory_unit_missing',
] as const;

function bySourceKey<T extends { readonly source_key: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => byteOrder(a.source_key, b.source_key));
}

/**
 * PIPE-expand step 3a (D-942 O-B) over the offices steps 2 and 3 gave: the newest contest inventory
 * of the state turns placeholders and `placeholder: true` offices into the inventory's offices and
 * adds a body of a type the unit has no office of. Absent inventory: the output is unchanged and
 * `inventory_absent` is 1.
 */
async function applyInventory(
  ctx: RunContext,
  state: string,
  output: ExpandOutput,
  frame: {
    readonly units: readonly ExpandUnit[];
    readonly districts: readonly BDistrict[];
    readonly geometry: readonly BGeometry[];
    readonly knownRefs: readonly OfficeRefRow[];
    readonly registry: SlugRegistry;
  },
): Promise<{
  readonly output: ExpandOutput;
  readonly counts: Readonly<Record<(typeof INVENTORY_COUNTS)[number], number>>;
  readonly checks: readonly ExpandCheck[];
}> {
  const counts = {
    inventory_offices: 0,
    placeholder_replaced: 0,
    inventory_absent: 0,
    inventory_unit_missing: 0,
  };
  // A template whose patterns failed gives no office for the inventory to stand beside.
  if (output.checks.some((check) => check.name === TEMPLATE_PATTERN && !check.passed)) {
    return { output, counts, checks: [] };
  }
  const meta = await readStageMeta(ctx.bucket, 's03-contests', state);
  const rows =
    meta === null
      ? null
      : await loadStageRows(
          ctx,
          's03-contests',
          state,
          S03_CONTESTS_FILES.inventory,
          InventoryRowSchema,
        );
  if (meta === null || rows === null) {
    counts.inventory_absent = 1;
    return { output, counts, checks: [] };
  }

  const refBySlug = new Map(output.officeRefs.map((ref) => [ref.slug, ref]));
  const unitOffices = new Map<string, InventoryUnitOffice[]>();
  for (const office of output.offices) {
    const list = unitOffices.get(office.jurisdiction_key) ?? [];
    list.push({
      officeTypeId: office.office_type_id,
      placeholder: office.placeholder,
      fromPlaceholderEntry:
        office.placeholder && (refBySlug.get(office.slug)?.template_key ?? null) !== null,
      slug: office.slug,
    });
    unitOffices.set(office.jurisdiction_key, list);
  }
  // Every slug steps 2 and 3 and stage 2 gave is taken, so an inventory office never shares one.
  const taken = new Map(frame.registry);
  for (const ref of [...output.officeRefs, ...frame.knownRefs]) {
    if (!taken.has(ref.identity)) {
      taken.set(ref.identity, ref.slug);
    }
  }
  const plan = inventoryOffices({
    state,
    rows,
    units: new Map(frame.units.map((unit) => [unit.key, unit])),
    unitOffices,
    checkedAt: meta.finished_at,
    wards: new Set(
      frame.districts.map((d) => d.source_key).filter((key) => key.startsWith('ward:')),
    ),
    assignSlugs: registrySlugAssigner(taken),
  });

  const replaced = new Set(plan.replacedPlaceholders);
  const known = new Map<string, BDistrict>();
  for (const district of [...frame.districts, ...output.districts]) {
    known.set(district.source_key, district);
  }
  const geometry = new Map<string, BGeometry>();
  for (const row of [...frame.geometry, ...output.geometry]) {
    geometry.set(row.source_key, row);
  }
  const created = await fallbackDistricts({
    plans: plan.fallbackPlans.filter((p) => !known.has(p.key)),
    districts: known,
    geometry,
    fallbackRow,
  });

  const offices = bySourceKey([
    ...output.offices.filter((office) => !replaced.has(office.slug)),
    ...plan.offices,
  ]);
  const holders = new Map<string, number>();
  for (const office of offices) {
    holders.set(office.slug, (holders.get(office.slug) ?? 0) + 1);
  }
  const duplicates = [...holders.values()].filter((n) => n > 1).length;
  counts.inventory_offices = plan.offices.length;
  counts.placeholder_replaced = replaced.size;
  counts.inventory_unit_missing = plan.unitMissing;
  return {
    output: {
      ...output,
      offices,
      officePowers: output.officePowers.filter((power) => !replaced.has(power.office_key)),
      elections: output.elections.filter((election) => !replaced.has(election.office_key)),
      conflicts: output.conflicts.filter(
        (row) => !(row.table === 'offices' && replaced.has(row.row_key)),
      ),
      districts: bySourceKey([...output.districts, ...created.districts]),
      districtFallbacks: bySourceKey([...output.districtFallbacks, ...created.fallbacks]),
      geometry: bySourceKey([...output.geometry, ...created.geometry]),
      officeRefs: [
        ...output.officeRefs.filter((ref) => !replaced.has(ref.slug)),
        ...plan.refs,
      ].sort((a, b) => byteOrder(a.slug, b.slug)),
    },
    counts,
    checks: [
      {
        name: INVENTORY_SLUG_CHECK,
        passed: plan.unassigned.length === 0 && duplicates === 0,
        detail: `unassigned=${String(plan.unassigned.length)} duplicate=${String(duplicates)}`,
      },
    ],
  };
}

async function required<T>(state: string, input: string, rows: Promise<T | null>): Promise<T> {
  const value = await rows;
  if (value === null) {
    throw new ExpandInputMissing(state, input);
  }
  return value;
}

async function writeOutput(
  opts: Parameters<StageModule['run']>[2],
  output: ExpandOutput,
): Promise<StageResult['files']> {
  return [
    await opts.out.writeRows(S04_FILES.offices, output.offices),
    await opts.out.writeRows(S04_FILES.officePowers, output.officePowers),
    await opts.out.writeRows(S04_FILES.elections, output.elections),
    await opts.out.writeRows(S04_FILES.jurisdictions, output.jurisdictions),
    await opts.out.writeRows(S04_FILES.districts, output.districts),
    await opts.out.writeRows(S04_FILES.districtFallbacks, output.districtFallbacks),
    await opts.out.writeRows(S04_FILES.geometry, output.geometry),
    await opts.out.writeRows(S04_FILES.officeRefs, output.officeRefs),
  ];
}

/** Stage 4 with the rules modules `deps.rulesFor` gives. */
export function makeS04Expand(deps: S04Deps): StageModule {
  return {
    id: 's04-expand',
    milestone: 2,
    blockingChecks: [...S04_BLOCKING_CHECKS],
    states(ctx) {
      return listStageStates(ctx, 's03-templates');
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const template = await required(state, 'template output', readTemplateOutput(ctx, state));
      const meta = await required(
        state,
        'stage 1 output',
        readStageMeta(ctx.bucket, 's01-base', state),
      );
      const load = <T>(name: string, schema: z.ZodType<T>) =>
        required(state, `stage 1 ${name}`, loadStageRows(ctx, 's01-base', state, name, schema));
      const jurisdictions = await load('jurisdictions', BJurisdictionSchema);
      const districts = await load('districts', BDistrictSchema);
      const fallbacks = await load('district_fallbacks', BDistrictFallbackSchema);
      const geometryRows = await load('geometry', BGeometrySchema);

      const stateJurisdiction = jurisdictions.find((j) => j.source_key === `state:${state}`);
      const stateDistrict = districts.find(
        (d) => d.source_key.startsWith('tiger:state:') && d.jurisdiction_key === `state:${state}`,
      );
      if (stateJurisdiction === undefined || stateDistrict === undefined) {
        throw new ExpandInputMissing(state, 'state jurisdiction or district');
      }
      const listingEdition = meta.datasets[LISTING_DATASET]?.edition;
      if (listingEdition === undefined) {
        throw new ExpandInputMissing(state, 'listing edition');
      }
      const unitPid6 = new Set(
        jurisdictions
          .filter((j) => j.source_key.startsWith('census:'))
          .map((j) => j.source_key.slice('census:'.length)),
      );
      const listing = new Map<string, ParsedListingRow>();
      for await (const row of readParsedListing(ctx, listingEdition)) {
        if (unitPid6.has(row.pid6)) {
          listing.set(row.pid6, row);
        }
      }
      const { units, withoutDistrict } = planUnits(
        state,
        jurisdictions,
        districts,
        fallbacks,
        listing,
      );
      const knownRefs =
        (await loadStageRows(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ?? [];
      const registry = await loadSlugRegistry(ctx.bucket, 'offices');
      const root = repoRoot();
      const [fixtures, zones, relevanceDefaults] = await Promise.all([
        rulesFixtureInfo(root, state),
        loadTimezoneRegister(),
        loadRelevanceDefaults(root),
      ]);
      const blockSums =
        referencedCountySets(template.template).length === 0
          ? null
          : await blockSumsFor(ctx, state, template.template, meta, districts);
      const pay = await readPayInputs(ctx, state);

      const output = await expandState({
        template,
        units,
        rules: deps.rulesFor(state),
        today: ctx.today,
        now: ctx.now,
        state,
        stateFips: stateDistrict.source_key.slice('tiger:state:'.length),
        stateName: stateJurisdiction.name,
        districts,
        geometry: new Map(geometryRows.map((row) => [row.source_key, row])),
        knownRefs,
        relevanceDefaults,
        newestRetrievedOn: fixtures.newestRetrievedOn,
        assignSlugs: registrySlugAssigner(registry),
        geometryFns: { fallbackRow, unionRow },
        blockSums,
        countyZone: (geoid) => zoneForCounty(zones, state, geoid),
        pay,
      }).catch((error: unknown) => {
        if (error instanceof EligibilityTooLongError) {
          return error;
        }
        throw error;
      });
      if (output instanceof EligibilityTooLongError) {
        // A merged eligibility above 30 items fails the state, naming the office (B-offices).
        return {
          files: [],
          checks: [{ name: 'eligibility_length', passed: false, detail: output.message }],
          datasets: {},
        };
      }
      // Step 3a: offices from the contest inventory (D-942 O-B).
      const inventory = await applyInventory(ctx, state, output, {
        units,
        districts,
        geometry: geometryRows,
        knownRefs,
        registry,
      });
      const conflicts = acceptedConflicts(inventory.output.conflicts);
      const counts: Record<string, number> = {
        ...output.counts,
        unit_without_district: withoutDistrict,
        [CONFLICT_ROWS_REFUSED]: conflicts.refused,
        offices: inventory.output.offices.length,
        elections: inventory.output.elections.length,
        ...inventory.counts,
      };
      ctx.log.info('expand.inventory', { state, ...inventory.counts });
      const files = await writeOutput(opts, inventory.output);
      const blocked = [...output.checks, ...inventory.checks].some(
        (check) =>
          !check.passed &&
          S04_BLOCKING_CHECKS.some(
            (name) => check.name === name || check.name.startsWith(`${name}:`),
          ),
      );
      // The state's disagreements replace the last run's (pipeline/lib/conflicts.ts); with none
      // and no earlier file there is nothing to replace, so nothing is written.
      if (
        !blocked &&
        (conflicts.rows.length > 0 ||
          (await ctx.bucket.head(bucketKeys.conflictsReport('s04-expand', state))) !== null)
      ) {
        await writeConflicts(ctx, 's04-expand', state, conflicts.rows);
      }
      // Counts only (D-116).
      ctx.log.info('s04_expand.pay', {
        state,
        ...Object.fromEntries(PAY_COUNTS.map((name) => [name, counts[name] ?? 0])),
        conflictRows: conflicts.rows.length,
        conflictRowsRefused: conflicts.refused,
      });
      const pl = meta.datasets[PL_DATASET];
      return {
        files,
        checks: [
          ...output.checks.map((check) => {
            if (check.name === 'expand') return expandCheck(counts);
            if (check.name === PAY_CHECK) return payCheck(counts, [CONFLICT_ROWS_REFUSED]);
            return check;
          }),
          ...inventory.checks,
          {
            name: INVENTORY_CHECK,
            passed: true,
            detail: INVENTORY_COUNTS.map((name) => `${name}=${String(counts[name] ?? 0)}`).join(
              ' ',
            ),
          },
        ],
        datasets: blockSums !== null && pl !== undefined ? { [PL_DATASET]: pl } : {},
      };
    },
  };
}

/** Stage 4 with the registered rules modules. */
export const s04Expand: StageModule = makeS04Expand({ rulesFor });
