// Stage 12, forms (PIPE-forms): each listed official form collected politely, stored by its hash,
// inspected, and written as a B-forms row, `fillable` only when a field map written for these
// exact bytes passes the structural check (D-334); a changed hash drops the form to `link_only`.
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { BFormSchema } from '@citizenrun/shared';
import type { BForm } from '@citizenrun/shared';
import { loadCrawlRegistries } from '../crawl/registry-schema.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { loadSources } from '../lib/data-files.ts';
import { HostRegistry } from '../lib/fetch/hosts.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext, StageModule, StageOptions, StageResult } from '../lib/runner.ts';
import { DataFileError, readYamlFile } from '../lib/yaml.ts';
import {
  FormsStateSchema,
  collectForm,
  entryRows,
  formsFileSchemaFor,
  formsRefusals,
  hashPrefix,
  readFormsState,
} from '../forms/collect.ts';
import type { FormEntry, FormStateRecord, FormsRefusals } from '../forms/collect.ts';
import { checkFieldMap, loadFieldMap, toRowFieldMap } from '../forms/field-map.ts';
import type { FieldMapFile } from '../forms/field-map.ts';
import { evaluateFormEditionGuardFromPdf } from '../forms/edition-guard.ts';
import type { FormEditionAlarm } from '../forms/edition-guard.ts';
import { accessOf, formAccess, FORM_CHECKS_FILE } from '../forms/recovery.ts';
import type { Access, FormAccess } from '../forms/recovery.ts';
import { fillableEligible, inspectPdf } from '../forms/inspect.ts';
import { orderFormEntries, readFormCheckpoint, writeFormCheckpoint } from '../forms/plan.ts';
import type { FormCheckpoint, FormCheckpointEntry } from '../forms/plan.ts';
import { loadReferenceIds } from './shared/reference.ts';

/** A state's form list and the field maps it names, by form id. */
export type FormsLibrary = {
  readonly entries: readonly FormEntry[];
  readonly maps: ReadonlyMap<string, FieldMapFile>;
};

export const FORMS_FILE = 'forms';
export const FORMS_VALID = 'forms_valid';
export const FORMS_COLLECTED = 'forms_collected';

const FORMS_FILE_NAME = /^([a-z]{2})\.yaml$/;

function formsDir(root: string): string {
  return join(root, 'data', 'forms');
}

/** The states with a `data/forms/<st>.yaml`, upper-case and sorted. */
export async function formsStates(root: string = repoRoot()): Promise<readonly string[]> {
  let names: string[];
  try {
    names = await readdir(formsDir(root));
  } catch {
    return [];
  }
  return names
    .map((name) => FORMS_FILE_NAME.exec(name)?.[1]?.toUpperCase())
    .filter((code): code is string => code !== undefined)
    .sort();
}

/** The repository's library of a state: `data/forms/<st>.yaml` and its map files. Throws DataFileError. */
export async function loadFormsLibrary(
  state: string,
  root: string = repoRoot(),
): Promise<FormsLibrary> {
  const { officeTypeIds } = await loadReferenceIds(root);
  const entries = await readYamlFile(
    join(formsDir(root), `${state.toLowerCase()}.yaml`),
    formsFileSchemaFor(state, officeTypeIds),
  );
  const maps = new Map<string, FieldMapFile>();
  for (const entry of entries) {
    if (entry.field_map !== null) {
      maps.set(entry.id, await loadFieldMap(entry.field_map));
    }
  }
  return { entries, maps };
}

/**
 * The hosts the stage never requests: the forbidden and link-only sources of `data/sources.yaml`
 * and the refusing terms decisions. Throws DataFileError.
 */
export async function loadFormsRefusals(root: string = repoRoot()): Promise<FormsRefusals> {
  const data = join(root, 'data');
  const [sources, registries] = await Promise.all([
    loadSources(data),
    loadCrawlRegistries(join(data, 'crawl-registries')),
  ]);
  return formsRefusals(sources, registries.termsDecisions);
}

type Reason =
  | 'no_map'
  | 'map_hash_mismatch'
  | 'map_problem'
  | 'no_fields'
  | 'user_password'
  | 'xfa_only'
  | 'unreadable';

/** `fillable` with its row map, or `link_only` with the reason (PIPE-forms "Status"). */
async function decideStatus(
  ctx: RunContext,
  state: string,
  entry: FormEntry,
  map: FieldMapFile | undefined,
  sha256: string,
  bytes: Uint8Array,
): Promise<
  { status: 'fillable'; fieldMap: BForm['field_map'] } | { status: 'link_only'; reason: Reason }
> {
  if (map !== undefined && map.sha256 !== sha256) {
    // The change guard: the file is not the one the map was written for.
    ctx.log.info('forms.changed', {
      state,
      formId: entry.id,
      mapSha256Prefix: hashPrefix(map.sha256),
      fileSha256Prefix: hashPrefix(sha256),
    });
  }
  const inspection = await inspectPdf(bytes);
  if (!inspection.readable) {
    return { status: 'link_only', reason: 'unreadable' };
  }
  if (!fillableEligible(inspection)) {
    const reason: Reason = inspection.needsUserPassword
      ? 'user_password'
      : inspection.xfaOnly
        ? 'xfa_only'
        : 'no_fields';
    return { status: 'link_only', reason };
  }
  if (map === undefined) {
    return { status: 'link_only', reason: 'no_map' };
  }
  if (map.sha256 !== sha256) {
    return { status: 'link_only', reason: 'map_hash_mismatch' };
  }
  if (map.form_id !== entry.id || (await checkFieldMap(bytes, map)).length > 0) {
    return { status: 'link_only', reason: 'map_problem' };
  }
  return { status: 'fillable', fieldMap: toRowFieldMap(map) };
}

function compareBytes(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function failedLibrary(error: unknown): StageResult {
  // The YAML path of the first problem; a problem line never carries a value from the file.
  const detail =
    error instanceof DataFileError
      ? (error.problems[0] ?? 'invalid').split(' (line')[0]
      : error instanceof Error
        ? error.name
        : 'invalid';
  return {
    files: [],
    checks: [{ name: FORMS_VALID, passed: false, detail: (detail ?? 'invalid').slice(0, 2000) }],
    datasets: {},
  };
}

export type RunFormsOptions = Pick<StageOptions, 'dryRun' | 'out'> & {
  readonly refusals: () => Promise<FormsRefusals>;
  /** Plan identifier used to persist and resume per-form checkpoints across shard retries. */
  readonly planId?: string;
  /** Optional subset of form IDs to execute (when low-urgency entries rotate weekly). */
  readonly formIds?: ReadonlySet<string>;
  /** Optional per-form filing close date map (YYYY-MM-DD) for nearest-close-first ordering. */
  readonly closeByFormId?: ReadonlyMap<string, string | null>;
  /** Optional next election year per form id for stale-edition detection. */
  readonly nextElectionYearByFormId?: ReadonlyMap<string, number>;
  /** Optional default next election year for forms not listed in `nextElectionYearByFormId`. */
  readonly defaultNextElectionYear?: number;
  /** Optional expected county name keyed by `jurisdiction_key` for foreign-county guard checks. */
  readonly expectedCountyByJurisdiction?: ReadonlyMap<string, string>;
  /** Optional list-page anchor/line text keyed by form id for edition & scope guard checks. */
  readonly listPageTextByFormId?: ReadonlyMap<string, string>;
  /** Optional callback invoked when the edition guard holds a stale or wrong-scope paper. */
  readonly onEditionAlarm?: (alarm: FormEditionAlarm) => void | Promise<void>;
  /** Optional sink array collecting all emitted `FormEditionAlarm` records for this run. */
  readonly editionAlarmsOut?: FormEditionAlarm[];
  /** Optional callback invoked immediately after each form's checkpoint is persisted. */
  readonly onFormCheckpoint?: (formId: string) => void | Promise<void>;
};

/**
 * Steps 1 to 7 of stage 12 for one state, with the library `load` gives; a form whose host
 * `refusals` names is never requested and is read only from a seeded copy.
 * Supports per-form checkpointing so an interrupted shard resumes without repeating completed forms.
 */
export async function runForms(
  ctx: RunContext,
  state: string,
  load: () => Promise<FormsLibrary>,
  opts: RunFormsOptions,
): Promise<StageResult> {
  let library: FormsLibrary;
  try {
    library = await load();
  } catch (error) {
    return failedLibrary(error);
  }
  const activeEntries =
    opts.formIds === undefined
      ? library.entries
      : library.entries.filter((entry) => opts.formIds?.has(entry.id) === true);
  const entries = activeEntries.length;
  const maps = library.maps.size;
  if (opts.dryRun) {
    ctx.log.info('forms.dry_run', { state, entries, maps });
    return {
      files: [],
      checks: [
        { name: FORMS_VALID, passed: true, detail: `entries ${String(entries)}` },
        {
          name: FORMS_COLLECTED,
          passed: true,
          detail: `dry_run=1 entries=${String(entries)} maps=${String(maps)}`,
        },
      ],
      datasets: {},
    };
  }

  let refusalOf: FormsRefusals;
  try {
    refusalOf = await opts.refusals();
  } catch (error) {
    return failedLibrary(error);
  }
  const previous = await readFormsState(ctx, state);
  const previousById = new Map((previous?.forms ?? []).map((record) => [record.id, record]));
  const orderedEntries =
    opts.planId !== undefined || opts.formIds !== undefined || opts.closeByFormId !== undefined
      ? orderFormEntries(activeEntries, previousById, opts.closeByFormId)
      : activeEntries;
  const priorCheckpoint: FormCheckpoint | null =
    opts.planId !== undefined ? await readFormCheckpoint(ctx.bucket, state, opts.planId) : null;
  const checkpointEntries: Record<string, FormCheckpointEntry> = {
    ...(priorCheckpoint?.entries ?? {}),
  };

  const hosts = new HostRegistry(ctx.bucket);
  await hosts.load();
  const records: FormStateRecord[] = [];
  const checks: FormAccess[] = [];
  const rows: BForm[] = [];
  let fillable = 0;
  let refused = 0;
  let noCopy = 0;

  const persistCheckpoint = async (
    entry: FormEntry,
    record: FormStateRecord,
    check: FormAccess,
    entryBForms: BForm[],
    wasRefused: boolean,
    hadNoCopy: boolean,
    entryFillable: number,
  ): Promise<void> => {
    if (opts.planId === undefined) return;
    checkpointEntries[entry.id] = {
      form_id: entry.id,
      source_url: entry.source_url,
      record,
      check,
      rows: entryBForms,
      refused: wasRefused,
      no_copy: hadNoCopy,
      fillable: entryFillable,
      completed_at: ctx.now.toISOString(),
    };
    await writeFormCheckpoint(ctx.bucket, {
      version: 1,
      plan_id: opts.planId,
      state,
      updated_at: ctx.now.toISOString(),
      completed_state: false,
      entries: checkpointEntries,
    });
    await opts.onFormCheckpoint?.(entry.id);
  };

  for (const entry of orderedEntries) {
    const resumed = checkpointEntries[entry.id];
    if (resumed !== undefined && resumed.source_url === entry.source_url) {
      records.push(resumed.record);
      checks.push(resumed.check);
      rows.push(...resumed.rows);
      if (resumed.refused) refused += 1;
      if (resumed.no_copy) noCopy += 1;
      fillable += resumed.fillable;
      ctx.log.info('forms.form_resumed', {
        state,
        formId: entry.id,
        planId: opts.planId,
      });
      continue;
    }

    const before = previousById.get(entry.id) ?? null;
    const host = new URL(entry.source_url).hostname;
    let access: Access | undefined;
    const { record, bytes, result, refusal } = await collectForm(
      ctx,
      state,
      entry,
      before,
      refusalOf(host),
      (answer) => {
        access = accessOf(answer, !ctx.isCi);
      },
    );
    const receipt = (available: boolean, needsMap: boolean, review = false) =>
      formAccess({
        state,
        entry,
        record,
        refusal,
        access,
        cloud: ctx.isCi,
        available,
        needsMap,
        review,
      });
    records.push(record);
    const wasRefused =
      refusal !== null || result === 'disallowed' || result === 'challenge' || result === 'error';
    if (wasRefused) {
      refused += 1;
    }
    if (bytes === null || record.sha256 === null || record.checked_at === null) {
      const accessRow = receipt(false, false);
      checks.push(accessRow);
      if (wasRefused) {
        noCopy += 1;
      }
      await persistCheckpoint(entry, record, accessRow, [], wasRefused, wasRefused, 0);
      // A refused host with no seeded copy: the form stays a link to its page, with the reason.
      ctx.log.info('forms.form_done', {
        state,
        formId: entry.id,
        result,
        status: refusal === null ? 'absent' : 'link_only',
        reason: refusal,
      });
      continue;
    }
    if (entry.past_sha256) {
      // Generic URLs can change in place. Fetch and inspect the hash on every
      // scheduled run. A different edition needs review before it can be used.
      const current = createHash('sha256').update(bytes).digest('hex');
      const changed = current !== entry.past_sha256 || record.sha256 !== current;
      const accessRow = receipt(false, false, changed);
      checks.push(accessRow);
      await persistCheckpoint(entry, record, accessRow, [], wasRefused, false, 0);
      ctx.log.info('forms.edition_held', { state, formId: entry.id, changed });
      continue;
    }
    const nextElectionYear =
      opts.nextElectionYearByFormId?.get(entry.id) ?? opts.defaultNextElectionYear ?? null;
    const expectedCountyName =
      entry.jurisdiction_key !== null
        ? (opts.expectedCountyByJurisdiction?.get(entry.jurisdiction_key) ?? null)
        : null;
    const editionGuard = await evaluateFormEditionGuardFromPdf({
      state,
      entry,
      pdfBytes: bytes,
      nextElectionYear,
      listPageText: opts.listPageTextByFormId?.get(entry.id) ?? null,
      expectedCountyName,
    });
    if (editionGuard.hold) {
      for (const alarm of editionGuard.alarms) {
        opts.editionAlarmsOut?.push(alarm);
        await opts.onEditionAlarm?.(alarm);
        ctx.log.warn('forms.edition_guard_held', {
          state,
          formId: entry.id,
          reason: alarm.reason,
          detectedYear: alarm.detectedYear,
          nextElectionYear: alarm.nextElectionYear,
        });
      }
      const accessRow = receipt(false, false, true);
      checks.push(accessRow);
      await persistCheckpoint(entry, record, accessRow, [], wasRefused, false, 0);
      continue;
    }
    if (
      entry.reviewed_sha256 &&
      (entry.reviewed_sha256 !== record.sha256 ||
        createHash('sha256').update(bytes).digest('hex') !== entry.reviewed_sha256)
    ) {
      const accessRow = receipt(false, false, true);
      checks.push(accessRow);
      ctx.log.warn('forms.blank_review_required', {
        state,
        formId: entry.id,
        fileSha256Prefix: hashPrefix(record.sha256),
      });
      const entryBForms: BForm[] = [];
      for (const row of entryRows(state, entry)) {
        const parsedRow = BFormSchema.parse({
          source_key: row.sourceKey,
          state,
          office_type_id: row.officeTypeId,
          jurisdiction_key: entry.jurisdiction_key,
          kind: entry.kind,
          ballot_line: row.ballotLine,
          title: entry.title,
          source_url: row.sourceUrl,
          asset: `../../${bucketKeys.asset('forms', record.sha256, 'pdf')}`,
          sha256: record.sha256,
          field_map: null,
          status: 'link_only',
          check_by_hand: true,
          checked_at: record.checked_at,
        });
        entryBForms.push(parsedRow);
        rows.push(parsedRow);
      }
      await persistCheckpoint(entry, record, accessRow, entryBForms, wasRefused, false, 0);
      continue;
    }
    const decided = await decideStatus(
      ctx,
      state,
      entry,
      library.maps.get(entry.id),
      record.sha256,
      bytes,
    );
    const accessRow = receipt(
      true,
      decided.status === 'link_only' && decided.reason === 'no_map',
      decided.status === 'link_only' &&
        ['map_hash_mismatch', 'unreadable', 'map_problem'].includes(decided.reason),
    );
    checks.push(accessRow);
    ctx.log.info('forms.form_done', {
      state,
      formId: entry.id,
      result,
      status: decided.status,
      reason: decided.status === 'link_only' ? decided.reason : null,
    });
    const checkByHand =
      record.origin === 'seeded' ||
      !record.validators ||
      hosts.entry(host)?.status === 'blocked_from_ci';
    const entryBForms: BForm[] = [];
    let entryFillable = 0;
    for (const row of entryRows(state, entry)) {
      const parsedRow = BFormSchema.parse({
        source_key: row.sourceKey,
        state,
        office_type_id: row.officeTypeId,
        jurisdiction_key: entry.jurisdiction_key,
        kind: entry.kind,
        ballot_line: row.ballotLine,
        title: entry.title,
        source_url: row.sourceUrl,
        asset: `../../${bucketKeys.asset('forms', record.sha256, 'pdf')}`,
        sha256: record.sha256,
        field_map: decided.status === 'fillable' ? decided.fieldMap : null,
        status: decided.status,
        check_by_hand: checkByHand,
        checked_at: record.checked_at,
      });
      entryBForms.push(parsedRow);
      rows.push(parsedRow);
      if (decided.status === 'fillable') {
        fillable += 1;
        entryFillable += 1;
      }
    }
    await persistCheckpoint(
      entry,
      record,
      accessRow,
      entryBForms,
      wasRefused,
      false,
      entryFillable,
    );
  }
  // Carry forward prior records for any explicitly rotated low-urgency forms not in this run's subset.
  if (opts.formIds !== undefined && previous !== null) {
    const writtenIds = new Set(records.map((r) => r.id));
    for (const priorRecord of previous.forms) {
      if (!writtenIds.has(priorRecord.id)) {
        records.push(priorRecord);
      }
    }
  }
  rows.sort((a, b) => compareBytes(a.source_key, b.source_key));
  const file = await opts.out.writeRows(FORMS_FILE, rows);
  const accessFile = await opts.out.writeRows(FORM_CHECKS_FILE, checks);
  const routes = new Map<string, number>();
  for (const action of checks) routes.set(action.route, (routes.get(action.route) ?? 0) + 1);
  ctx.log.info('forms.next_steps', {
    state,
    files: checks.length,
    byRoute: Object.fromEntries(routes),
  });
  // The record is written after the output, and it names only hashes already stored as assets.
  await ctx.bucket.putJson(
    bucketKeys.formsState(state),
    { state, updated_at: ctx.now.toISOString(), forms: records },
    FormsStateSchema,
  );
  if (opts.planId !== undefined) {
    await writeFormCheckpoint(ctx.bucket, {
      version: 1,
      plan_id: opts.planId,
      state,
      updated_at: ctx.now.toISOString(),
      completed_state: true,
      entries: checkpointEntries,
    });
  }
  ctx.log.info('forms.state_done', {
    state,
    entries,
    rows: rows.length,
    fillable,
    refused,
    noCopy,
  });
  return {
    files: [file, accessFile],
    checks: [
      { name: FORMS_VALID, passed: true, detail: `entries ${String(entries)}` },
      {
        name: FORMS_COLLECTED,
        passed: true,
        detail: `rows ${String(rows.length)}, fillable ${String(fillable)}, refused ${String(refused)}, no copy ${String(noCopy)}`,
      },
    ],
    datasets: {},
  };
}

/** Stage 12 over the library each state's `load` gives; the repository's is `s12Forms`. */
export function makeS12Forms(deps: {
  states: (ctx: RunContext) => Promise<readonly string[]>;
  library: (state: string) => () => Promise<FormsLibrary>;
  refusals: () => Promise<FormsRefusals>;
  planId?: string;
  formIdsByState?: ReadonlyMap<string, ReadonlySet<string>>;
  closeByState?: ReadonlyMap<string, ReadonlyMap<string, string | null>>;
  onFormCheckpoint?: (state: string, formId: string) => void | Promise<void>;
}): StageModule {
  return {
    id: 's12-forms',
    milestone: 4,
    blockingChecks: [FORMS_VALID],
    states: deps.states,
    run(ctx, state, opts) {
      const formIds = deps.formIdsByState?.get(state);
      const closeByFormId = deps.closeByState?.get(state);
      return runForms(ctx, state, deps.library(state), {
        dryRun: opts.dryRun,
        out: opts.out,
        refusals: deps.refusals,
        ...(deps.planId === undefined ? {} : { planId: deps.planId }),
        ...(formIds === undefined ? {} : { formIds }),
        ...(closeByFormId === undefined ? {} : { closeByFormId }),
        ...(deps.onFormCheckpoint === undefined
          ? {}
          : {
              onFormCheckpoint: (formId: string) => deps.onFormCheckpoint?.(state, formId),
            }),
      });
    },
  };
}

let repositoryRefusals: Promise<FormsRefusals> | null = null;

export const s12Forms: StageModule = makeS12Forms({
  states: () => formsStates(),
  library: (state) => () => loadFormsLibrary(state),
  // The registers are read once per process, on the first state that needs them.
  refusals: () => (repositoryRefusals ??= loadFormsRefusals()),
});
