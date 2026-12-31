// State forms need different repairs at each boundary. A local copy, a staged link,
// a published document and a validated fillable form are separate observations.
// No URL, document contents, filled values or person identifiers enter this report.
import { createHash } from 'node:crypto';
import {
  BFormSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  Hex64Schema,
  IsoDateSchema,
  IsoInstantSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import type { BForm } from '@citizenrun/shared';
import { z } from 'zod';
import { readInBatches } from '../../bundle/batches.ts';
import { entryRows, readFormsState } from '../../forms/collect.ts';
import type { FormEntry, FormStateRecord, HostRefusal } from '../../forms/collect.ts';
import type { FormEditionAlarm, FormEditionAlarmReason } from '../../forms/edition-guard.ts';
import { FORM_CHECKS_FILE, FormAccessSchema } from '../../forms/recovery.ts';
import type { FormAccess } from '../../forms/recovery.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { readStageMeta } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  FORMS_FILE,
  FORMS_VALID,
  FORMS_COLLECTED,
  formsStates,
  loadFormsLibrary,
  loadFormsRefusals,
} from '../../stages/s12-forms.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import { readManifest, verifiedRows, manifestDigestNow } from '../office-coverage/report/reader.ts';
import type { Observation } from './feedback.ts';
import { formWatchLines } from './form-watch.ts';
import { bit } from './engine.ts';

const count = z.int().nonnegative();
const action = z.enum([
  'inspect-stage',
  'past-edition',
  'online-only',
  'issued-on-request',
  'refresh-copy',
  'collect',
  'retry-cloud',
  'local-browser',
  'owner',
  'source-policy',
  'review-terms',
  'replace-link',
  'review-file',
  'field-map',
  'publish',
  'monitor',
]);
const receipt = z.strictObject({
  state: StateCodeSchema,
  id: FormAccessSchema.shape.id,
  source: Hex64Schema,
  checked: IsoInstantSchema.nullable(),
  attempted: IsoInstantSchema.nullable(),
  method: FormAccessSchema.shape.method,
  cloud: z.boolean().nullable(),
  retained: z.boolean(),
  links: count,
  staged: count,
  sameFile: count,
  published: count,
  fillable: count,
  // Type and jurisdiction matches are for prioritization only. A particular ballot
  // line, form kind, filing election or party may still be inapplicable.
  offices: count,
  closing: count,
  deadline: IsoDateSchema.nullable(),
  next: action,
  movement: z.enum(['baseline', 'unchanged', 'gained', 'lost', 'replaced']),
  previousSuccess: FormAccessSchema.shape.method.nullable(),
  verifiedAt: IsoInstantSchema.nullable(),
});
export type FormEvidence = z.infer<typeof receipt>;
export const FormReportSchema = z.strictObject({
  day: IsoDateSchema,
  version: z.string().regex(/^\d{8}T\d{6}Z-full$/u),
  manifest: Hex64Schema,
  rows: z.array(receipt),
  removed: count,
});
export const FORM_REPORT = 'reports/collection/v1/form-access.json';

function index<T>(rows: readonly T[], key: (value: T) => string) {
  const map = new Map(rows.map((r) => [key(r), r]));
  if (map.size !== rows.length) throw Error('Duplicate form evidence');
  return map;
}

type OfficeMap = ReadonlyMap<string, Observation>;
type Input = {
  state: string;
  entry: FormEntry;
  record: FormStateRecord | undefined;
  check: FormAccess | undefined;
  previous: FormEvidence | undefined;
  refusal: HostRefusal | null;
  staged: ReadonlyMap<string, BForm>;
  published: ReadonlyMap<string, BForm>;
  offices: OfficeMap;
  day: string;
  complete: boolean;
  classified: boolean;
  editionAlarm?: FormEditionAlarm | null;
};

export function assessForm(input: Input): FormEvidence {
  const { entry, state, record, previous, check } = input;
  const source = createHash('sha256').update(entry.source_url).digest('hex');
  const scope = entryRows(state, entry);
  const same = previous?.source === source && previous.state === state && previous.id === entry.id;
  const current = record?.id === entry.id && record.source_url === entry.source_url;
  const digest = current ? record.sha256 : null;
  const stamp = current ? record.checked_at : null;
  const matched = !!(
    check &&
    current &&
    check.state === state &&
    check.id === entry.id &&
    check.source === source &&
    check.links === scope.length &&
    check.attempted_at === record.last_attempt_at &&
    (check.held || check.checked_at === stamp)
  );
  let staged = 0,
    sameFile = 0,
    published = 0,
    fillable = 0,
    offices = 0,
    closing = 0;
  let deadline: string | null = null;
  let disagreement = false;
  const editionHold =
    input.editionAlarm !== undefined && input.editionAlarm !== null
      ? input.editionAlarm.reason === 'stale_edition'
        ? ('past-edition' as const)
        : ('review-file' as const)
      : null;
  const held =
    entry.distribution ??
    (entry.past_sha256 ? (entry.past_sha256 === digest ? 'past-edition' : 'review-file') : null) ??
    editionHold;
  const withdraw = !!held && scope.some((t) => input.published.has(t.sourceKey));
  for (const target of scope) {
    const row = input.staged.get(target.sourceKey);
    if (!row) continue;
    if (
      held ||
      !digest ||
      !stamp ||
      row.state !== state ||
      row.kind !== entry.kind ||
      row.ballot_line !== target.ballotLine ||
      row.office_type_id !== target.officeTypeId ||
      row.jurisdiction_key !== entry.jurisdiction_key ||
      row.source_url !== target.sourceUrl ||
      row.checked_at !== stamp ||
      row.sha256 !== digest ||
      row.asset !== '../../' + bucketKeys.asset('forms', digest, 'pdf') ||
      (entry.reviewed_sha256 && digest !== entry.reviewed_sha256) ||
      row.checked_at.slice(0, 10) > input.day
    ) {
      disagreement = true;
      continue;
    }
    staged++;
    const pub = input.published.get(row.source_key);
    if (
      pub &&
      pub.state === state &&
      pub.kind === row.kind &&
      pub.ballot_line === row.ballot_line &&
      pub.source_url === row.source_url &&
      pub.jurisdiction_key === row.jurisdiction_key &&
      pub.office_type_id === row.office_type_id &&
      pub.asset === row.asset &&
      pub.sha256 === row.sha256
    ) {
      sameFile++;
      if (
        pub.title === row.title &&
        pub.check_by_hand === row.check_by_hand &&
        pub.status === row.status &&
        pub.checked_at === row.checked_at &&
        JSON.stringify(pub.field_map) === JSON.stringify(row.field_map)
      ) {
        published++;
        if (pub.status === 'fillable') fillable++;
      }
    }
  }
  for (const o of input.offices.values()) {
    if (
      !(o.hits & bit('nonPlaceholder')) ||
      (entry.office_types !== null && !entry.office_types.includes(o.type)) ||
      (entry.jurisdiction_key !== null && entry.jurisdiction_key !== o.unit)
    )
      continue;
    offices++;
    if (o.due && o.due >= input.day) {
      closing++;
      if (deadline === null || o.due < deadline) deadline = o.due;
    }
  }
  const inconsistent =
    !input.complete ||
    disagreement ||
    (input.classified && !matched) ||
    (staged !== 0 && staged !== scope.length) ||
    (matched && check.held !== (staged === 0));
  function route(): FormEvidence['next'] {
    if (input.refusal && !staged) return 'source-policy';
    if (inconsistent) return 'inspect-stage';
    if (withdraw) return 'publish';
    if (held) return matched && check.route === 'review-file' ? 'review-file' : held;
    if (matched) {
      if (check.route === 'owner' && staged && check.retained) return 'refresh-copy';
      if (check.route === 'retry-local' || check.route === 'local-browser') return 'local-browser';
      if (check.route !== 'ready' && check.route !== 'field-map') return check.route;
    }
    if (!staged) return 'collect';
    if (published < staged) return 'publish';
    if (matched && check.route === 'field-map') return 'field-map';
    return 'monitor';
  }
  const verified =
    matched &&
    !inconsistent &&
    !check.retained &&
    !check.held &&
    check.method !== 'unavailable' &&
    published === scope.length &&
    (check.route === 'ready' || check.route === 'field-map');
  const movement = !previous
    ? 'baseline'
    : !same
      ? 'replaced'
      : sameFile > previous.sameFile
        ? 'gained'
        : sameFile < previous.sameFile
          ? 'lost'
          : 'unchanged';
  return receipt.parse({
    state,
    id: entry.id,
    source,
    checked: stamp,
    attempted: current ? record.last_attempt_at : null,
    method: matched ? check.method : 'unavailable',
    cloud: matched ? check.cloud : null,
    retained: matched && check.retained,
    links: scope.length,
    staged,
    sameFile,
    published,
    fillable,
    offices,
    closing,
    deadline,
    next: route(),
    movement,
    previousSuccess: verified ? check.method : same ? previous.previousSuccess : null,
    verifiedAt: verified ? stamp : same ? previous.verifiedAt : null,
  });
}

export async function formReport(
  ctx: RunContext,
  version: string,
  day: string,
  fullDigest: string,
  offices: ReadonlyMap<string, OfficeMap>,
) {
  const { bucket } = ctx;
  const pin = await readManifest(bucket, version, BundleManifestSchema, 'full:manifest');
  if (pin.manifest.kind !== 'full' || pin.sha256 !== fullDigest)
    throw Error('Form publication changed');
  const files = pin.manifest.files.filter((file) => file.name === 'forms');
  if (!files.length || new Set(files.map((file) => file.path)).size !== files.length)
    throw Error('Missing form publication');
  const all: BForm[] = [];
  for (const file of files) {
    let seen = 0;
    for await (const row of verifiedRows(
      bucket,
      pin.key,
      { ...file, part: file.state ?? '' },
      BFormSchema,
      'forms',
    )) {
      if (file.state && row.state !== file.state) throw Error('Misplaced form');
      all.push(row);
      seen++;
    }
    if (seen !== file.rows) throw Error('Incomplete published forms');
  }
  const published = index(all, (f) => f.source_key);
  const prior = await bucket.getJson(FORM_REPORT, FormReportSchema);
  if (prior && (prior.day > day || prior.version > version)) throw Error('Stale form assessment');
  const previous = index(prior?.rows ?? [], (r) => r.state + '|' + r.id);
  const [states, refusalOf] = await Promise.all([formsStates(), loadFormsRefusals()]);
  if (!states.length || new Set(states).size !== states.length)
    throw Error('Missing form libraries');
  const groups = await readInBatches(states, async (state) => {
    const [library, saved, meta] = await Promise.all([
      loadFormsLibrary(state),
      readFormsState(ctx, state),
      readStageMeta(bucket, 's12-forms', state),
    ]);
    if (
      (saved && saved.state !== state) ||
      (meta && (meta.state !== state || meta.stage !== 's12-forms'))
    )
      throw Error('Wrong form scope');
    const complete =
      !!meta &&
      [FORMS_VALID, FORMS_COLLECTED].every((name) =>
        meta.checks.some((c) => c.name === name && c.passed),
      ) &&
      meta.checks.every((c) => c.passed);
    const classified = meta?.files.some((f) => f.name === FORM_CHECKS_FILE) ?? false;
    const [stage, access] = meta
      ? await Promise.all([
          loadStageRows(ctx, 's12-forms', state, FORMS_FILE, BFormSchema, meta),
          loadStageRows(ctx, 's12-forms', state, FORM_CHECKS_FILE, FormAccessSchema, meta),
        ])
      : [null, null];
    if (stage?.some((row) => row.state !== state) || access?.some((row) => row.state !== state))
      throw Error('Cross-state form');
    const records = index(saved?.forms ?? [], (r) => r.id),
      checks = index(access ?? [], (r) => r.id),
      staged = index(stage ?? [], (r) => r.source_key);
    return library.entries.map((entry) =>
      assessForm({
        state,
        entry,
        record: records.get(entry.id),
        check: checks.get(entry.id),
        previous: previous.get(state + '|' + entry.id),
        refusal: refusalOf(new URL(entry.source_url).hostname),
        staged,
        published,
        offices: offices.get(state) ?? new Map(),
        day,
        complete: complete && stage !== null,
        classified,
      }),
    );
  });
  const rows = groups.flat();
  const current = index(rows, (r) => r.state + '|' + r.id);
  const removed = [...previous.keys()].filter((k) => !current.has(k)).length;
  const pointer = await bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema);
  if (
    pointer?.kind !== 'full' ||
    pointer.version !== version ||
    (await manifestDigestNow(bucket, pin.key)) !== fullDigest
  )
    throw Error('Form publication changed');
  return FormReportSchema.parse({ day, version, manifest: fullDigest, rows, removed });
}

export async function publishFormReport(
  ctx: RunContext,
  version: string,
  day: string,
  fullDigest: string,
  offices: ReadonlyMap<string, OfficeMap>,
) {
  const report = await formReport(ctx, version, day, fullDigest, offices);
  await ctx.bucket.putJson(FORM_REPORT, report, FormReportSchema);
  const rows = report.rows,
    counts = action.options.map(
      (name) => [name, rows.filter((r) => r.next === name).length] as const,
    );
  return [
    '### Filing forms',
    '',
    'Of ' +
      String(rows.length) +
      ' registered files, ' +
      String(rows.filter((r) => r.staged === r.links).length) +
      ' have all intended links staged. ' +
      String(rows.filter((r) => r.sameFile === r.links).length) +
      ' have those same document bytes and targets in the full edition. ' +
      String(rows.filter((r) => r.published === r.links).length) +
      ' have identical links and checked copies in the full edition. ' +
      String(rows.filter((r) => r.fillable === r.links).length) +
      ' are fillable there. These counts do not establish applicability to a specific ballot route.',
    '',
    '| Next step | Files |',
    '|---|---:|',
    ...counts.filter(([, n]) => n > 0).map(([name, n]) => '| ' + name + ' | ' + String(n) + ' |'),
    '',
    'Registration removals since last review ' +
      String(report.removed) +
      '. Publications losing matches ' +
      String(rows.filter((r) => r.movement === 'lost').length) +
      '.',
    ...formWatchLines(report.day),
  ].join('\n');
}

/** Sort only already-due state runs. A receipt cannot make a new host, URL, date,
 * or collection method eligible. A single high-risk form does not multiply by
 * every office served by the same template. */
export function rankFormRun(
  states: readonly string[],
  rows: readonly FormEvidence[],
  local: boolean,
) {
  const priorities = new Map<
    string,
    { first: string; loss: number; known: number; pending: number }
  >();
  for (const row of rows) {
    const applicable = local
      ? row.next === 'local-browser'
      : row.next === 'retry-cloud' || row.next === 'collect';
    if (!applicable) continue;
    const key = priorities.get(row.state) ?? { first: '9999-12-31', loss: 0, known: 0, pending: 0 };
    if (row.deadline && row.deadline < key.first) key.first = row.deadline;
    key.loss += Number(row.movement === 'lost');
    key.known += Number(
      local
        ? row.previousSuccess === 'browser-local'
        : row.previousSuccess === 'browser' || row.previousSuccess === 'http',
    );
    key.pending += row.links - row.staged;
    priorities.set(row.state, key);
  }
  return [...states].sort((a, b) => {
    const x = priorities.get(a),
      y = priorities.get(b);
    if (!x || !y) return Number(!!y) - Number(!!x);
    return x.first === y.first
      ? y.loss - x.loss || y.known - x.known || y.pending - x.pending
      : x.first < y.first
        ? -1
        : 1;
  });
}

/** Summarizes zero-PII form edition-guard alarms into Markdown lines for collection feedback. */
export function formEditionAlarmLines(alarms: readonly FormEditionAlarm[]): string[] {
  if (alarms.length === 0) return [];
  const byReason: Record<FormEditionAlarmReason, number> = {
    stale_edition: 0,
    party_committee_scope: 0,
    foreign_county: 0,
  };
  for (const alarm of alarms) {
    byReason[alarm.reason] += 1;
  }
  return [
    '',
    '#### Held filing forms (edition & scope guard)',
    '',
    `- Totals: stale_edition=${String(byReason.stale_edition)}, party_committee_scope=${String(byReason.party_committee_scope)}, foreign_county=${String(byReason.foreign_county)}`,
    '| State | Form | Reason | Detected year | Next election year |',
    '|---|---|---|---:|---:|',
    ...alarms.map(
      (a) =>
        `| ${a.state} | ${a.formId} | ${a.reason} | ${a.detectedYear === null ? 'none' : String(a.detectedYear)} | ${a.nextElectionYear === null ? 'none' : String(a.nextElectionYear)} |`,
    ),
  ];
}

export async function orderFormRun(ctx: RunContext, states: readonly string[], local: boolean) {
  if (states.length < 2) return states;
  try {
    const report = await ctx.bucket.getJson(FORM_REPORT, FormReportSchema);
    if (
      !report ||
      report.day > ctx.today ||
      Date.parse(ctx.today) - Date.parse(report.day) > 7 * 86400000
    )
      return states;
    const pin = await ctx.bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema);
    if (
      pin?.kind !== 'full' ||
      pin.version !== report.version ||
      (await manifestDigestNow(ctx.bucket, bucketKeys.bundleFile(pin.version, 'manifest.json'))) !==
        report.manifest
    )
      return states;
    return rankFormRun(states, report.rows, local);
  } catch {
    ctx.log.warn('forms.order_unavailable');
    return states;
  }
}
