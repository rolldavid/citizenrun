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
import { accessOf, formAccess, FORM_CHECKS_FILE } from '../forms/recovery.ts';
import type { Access, FormAccess } from '../forms/recovery.ts';
import { fillableEligible, inspectPdf } from '../forms/inspect.ts';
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

/**
 * Steps 1 to 7 of stage 12 for one state, with the library `load` gives; a form whose host
 * `refusals` names is never requested and is read only from a seeded copy.
 */
export async function runForms(
  ctx: RunContext,
  state: string,
  load: () => Promise<FormsLibrary>,
  opts: Pick<StageOptions, 'dryRun' | 'out'> & { readonly refusals: () => Promise<FormsRefusals> },
): Promise<StageResult> {
  let library: FormsLibrary;
  try {
    library = await load();
  } catch (error) {
    return failedLibrary(error);
  }
  const entries = library.entries.length;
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
  const hosts = new HostRegistry(ctx.bucket);
  await hosts.load();
  const records: FormStateRecord[] = [];
  const checks: FormAccess[] = [];
  const rows: BForm[] = [];
  let fillable = 0;
  let refused = 0;
  let noCopy = 0;
  for (const entry of library.entries) {
    const before = previous?.forms.find((record) => record.id === entry.id) ?? null;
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
      checks.push(receipt(false, false));
      if (wasRefused) {
        noCopy += 1;
      }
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
      checks.push(receipt(false, false, changed));
      ctx.log.info('forms.edition_held', { state, formId: entry.id, changed });
      continue;
    }
    if (
      entry.reviewed_sha256 &&
      (entry.reviewed_sha256 !== record.sha256 ||
        createHash('sha256').update(bytes).digest('hex') !== entry.reviewed_sha256)
    ) {
      checks.push(receipt(false, false, true));
      ctx.log.warn('forms.blank_review_required', {
        state,
        formId: entry.id,
        fileSha256Prefix: hashPrefix(record.sha256),
      });
      for (const row of entryRows(state, entry)) {
        rows.push(
          BFormSchema.parse({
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
          }),
        );
      }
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
    checks.push(
      receipt(
        true,
        decided.status === 'link_only' && decided.reason === 'no_map',
        decided.status === 'link_only' &&
          ['map_hash_mismatch', 'unreadable', 'map_problem'].includes(decided.reason),
      ),
    );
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
    for (const row of entryRows(state, entry)) {
      rows.push(
        BFormSchema.parse({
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
        }),
      );
      if (decided.status === 'fillable') {
        fillable += 1;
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
}): StageModule {
  return {
    id: 's12-forms',
    milestone: 4,
    blockingChecks: [FORMS_VALID],
    states: deps.states,
    run(ctx, state, opts) {
      return runForms(ctx, state, deps.library(state), {
        dryRun: opts.dryRun,
        out: opts.out,
        refusals: deps.refusals,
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
