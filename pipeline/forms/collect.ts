// Collection of official forms (PIPE-forms "Collection"): the per-state form list, the state kept
// between runs, the polite conditional fetch, the hand-seeded copies and the weekly rotation.
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import {
  BallotLineSchema,
  Hex64Schema,
  IsoInstantSchema,
  RefIdSchema,
  SafeUrlSchema,
  StateCodeSchema,
  text,
} from '@citizenrun/shared';
import { z } from 'zod';
import type { TermsDecision } from '../crawl/registry-schema.ts';
import { archiveCapture } from '../filings/seed.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { sourceHosts } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import { NEVER_FETCHED_HOSTS, hostIsOrUnder } from '../lib/fetch/hosts.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { dueStates } from '../stages/s06-crawl.ts';
import type { FormsLibrary } from '../stages/s12-forms.ts';
import { FORM_ID } from './field-map.ts';
import { startsWithPdfHeader } from './inspect.ts';

/** The largest form the stage stores: the fetcher's page limit. */
export const FORM_MAX_BYTES = 20_000_000;
const PDF_TYPE = 'application/pdf';
const HASH_PREFIX = 12;

/** One entry of `data/forms/<st>.yaml` (PIPE-forms). */
export const FormEntrySchema = z.strictObject({
  id: z.string().max(80).regex(FORM_ID),
  kind: z.enum(['declaration', 'petition', 'finance_registration', 'other']),
  title: text(300),
  office_types: z
    .array(RefIdSchema)
    .min(1)
    .max(40)
    .refine((types) => new Set(types).size === types.length, 'duplicate office type')
    .nullable(),
  // A petition or declaration can serve independent candidates and offices filed
  // through one common route. A null ballot line is valid only for the named subset.
  nonpartisan_office_types: z.array(RefIdSchema).min(1).max(39).optional(),
  jurisdiction_key: z
    .string()
    .regex(/^census:\d{6}$/)
    .nullable(),
  // Several explicitly named ballot lines may use the same blank. A declaration of
  // intent to be a write-in is a separate instrument, never an ordinary filing.
  ballot_line: z.union([
    BallotLineSchema.nullable(),
    z
      .array(BallotLineSchema)
      .min(2)
      .max(20)
      .refine(
        (lines) => !lines.includes('write_in') && new Set(lines).size === lines.length,
        'use distinct ordinary ballot lines, or one separate write-in declaration',
      ),
  ]),
  source_url: SafeUrlSchema.refine((url) => !url.includes('#'), 'a form URL holds no #'),
  /** Optional official listing page URL that links to this filing form, watched for new editions. */
  list_page_url: SafeUrlSchema.optional(),
  // Optional for reviewed statewide blanks without a fill map. A changed file returns to review.
  reviewed_sha256: Hex64Schema.optional(),
  // Reviewed instructions, portals and election-specific archives are evidence of a
  // process. None is a downloadable blank for a new election. A stable address may
  // instead serve an obsolete edition now and a replacement in the future.
  distribution: z.enum(['online-only', 'issued-on-request', 'past-edition']).optional(),
  past_sha256: Hex64Schema.optional(),
  field_map: z
    .string()
    .regex(/^data\/forms\/[a-z]{2}\/[a-z0-9-]+\.fieldmap\.yaml$/)
    .nullable(),
});
export type FormEntry = z.infer<typeof FormEntrySchema>;

/** The file: at most 200 entries with unique ids and unique URLs. */
export const FormsFileSchema = z
  .array(FormEntrySchema)
  .max(200)
  .superRefine((entries, ctx) => {
    const ids = new Set<string>();
    const urls = new Set<string>();
    entries.forEach((entry, index) => {
      if (
        (entry.distribution || entry.past_sha256) &&
        (entry.field_map || entry.reviewed_sha256 || (entry.distribution && entry.past_sha256))
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [index],
          message: 'a held edition cannot be active or have two holds',
        });
      }
      const nonpartisan = entry.nonpartisan_office_types;
      if (
        nonpartisan &&
        ((entry.kind !== 'petition' && entry.kind !== 'declaration') ||
          entry.ballot_line !== 'independent' ||
          entry.office_types === null ||
          nonpartisan.length >= entry.office_types.length ||
          new Set(nonpartisan).size !== nonpartisan.length ||
          !nonpartisan.every((type) => entry.office_types?.includes(type)))
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'nonpartisan_office_types'],
          message: 'expected a distinct proper subset of the independent filing’s office types',
        });
      }
      if (ids.has(entry.id)) {
        ctx.addIssue({ code: 'custom', path: [index, 'id'], message: 'duplicate form id' });
      }
      if (urls.has(entry.source_url)) {
        ctx.addIssue({ code: 'custom', path: [index, 'source_url'], message: 'duplicate URL' });
      }
      ids.add(entry.id);
      urls.add(entry.source_url);
    });
  });

/**
 * The file of one state: FormsFileSchema, every id starting with the state's code, every office
 * type one of `data/office-types.yaml`, and each field map at `data/forms/<st>/<id>.fieldmap.yaml`.
 */
export function formsFileSchemaFor(
  state: string,
  officeTypeIds: ReadonlySet<string>,
): z.ZodType<readonly FormEntry[]> {
  const st = state.toLowerCase();
  return FormsFileSchema.superRefine((entries, ctx) => {
    entries.forEach((entry, index) => {
      if (!entry.id.startsWith(`${st}-`)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'id'],
          message: "the id does not start with the file's state",
        });
      }
      (entry.office_types ?? []).forEach((type, at) => {
        if (!officeTypeIds.has(type)) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'office_types', at],
            message: 'not an office type of data/office-types.yaml',
          });
        }
      });
      if (
        entry.field_map !== null &&
        entry.field_map !== `data/forms/${st}/${entry.id}.fieldmap.yaml`
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'field_map'],
          message: `a field map is data/forms/${st}/<id>.fieldmap.yaml`,
        });
      }
    });
  });
}

/** One download per entry. Retain legacy row identities on single lines. On multi-line
 * entries and reviewed, line-specific blanks the scope belongs only to the key. */
export function entryRows(
  state: string,
  entry: FormEntry,
): readonly {
  officeTypeId: string | null;
  ballotLine: string | null;
  sourceUrl: string;
  sourceKey: string;
}[] {
  const types = entry.office_types ?? [null];
  const lines = entry.ballot_line;
  return types.flatMap((officeTypeId) => {
    const scope = officeTypeId !== null && types.length > 1 ? `office-type=${officeTypeId}` : '';
    if (entry.nonpartisan_office_types) {
      if (
        !officeTypeId ||
        !scope ||
        lines !== 'independent' ||
        (entry.kind !== 'petition' && entry.kind !== 'declaration')
      ) {
        throw new Error('Invalid mixed filing scope');
      }
      const ballotLine = entry.nonpartisan_office_types.includes(officeTypeId) ? null : lines;
      return [
        {
          officeTypeId,
          ballotLine,
          sourceUrl: entry.source_url,
          sourceKey: `${state}|${entry.source_url}#${scope}${ballotLine ? '&ballot-line=' + ballotLine : ''}`,
        },
      ];
    }
    if (Array.isArray(lines)) {
      return lines.map((ballotLine) => ({
        officeTypeId,
        ballotLine,
        sourceUrl: entry.source_url,
        sourceKey: `${state}|${entry.source_url}#${scope ? scope + '&' : ''}ballot-line=${ballotLine}`,
      }));
    }
    const scoped = scope ? `${entry.source_url}#${scope}` : entry.source_url;
    const sourceUrl = entry.reviewed_sha256 && lines !== null ? entry.source_url : scoped;
    return [{ officeTypeId, ballotLine: lines, sourceUrl, sourceKey: `${state}|${scoped}` }];
  });
}

export const FormStateRecordSchema = z.strictObject({
  id: z.string().max(80).regex(FORM_ID),
  source_url: SafeUrlSchema,
  sha256: Hex64Schema.nullable(),
  etag: z.string().max(1000).nullable(),
  last_modified: z.string().max(200).nullable(),
  validators: z.boolean(),
  checked_at: IsoInstantSchema.nullable(),
  origin: z.enum(['fetched', 'seeded']).nullable(),
  last_result: z.enum([
    'ok',
    'not_modified',
    'not_pdf',
    'disallowed',
    'source_only',
    'challenge',
    'error',
    'seeded',
  ]),
  last_attempt_at: IsoInstantSchema,
});
export type FormStateRecord = z.infer<typeof FormStateRecordSchema>;

/** `pipeline-state/forms/<ST>.json`: one record per form, kept between runs. */
export const FormsStateSchema = z.strictObject({
  state: StateCodeSchema,
  updated_at: IsoInstantSchema,
  forms: z.array(FormStateRecordSchema).max(200),
});
export type FormsState = z.infer<typeof FormsStateSchema>;

/** The state's records; an object that fails the schema reads as absent. */
export function readFormsState(ctx: RunContext, state: string): Promise<FormsState | null> {
  return ctx.bucket.readIndexFile(bucketKeys.formsState(state), FormsStateSchema);
}

/**
 * `forms/manual/<ST>/<sha256>.json`, beside the seeded PDF: no local path and no file name. A copy
 * taken from a web archive also records the capture: `archive_url`, and `fetched_at`, the instant
 * the archive captured the publisher's file, which is the copy's as-of date in place of `seeded_at`.
 */
export const ManualSeedSchema = z.strictObject({
  state: StateCodeSchema,
  source_url: SafeUrlSchema,
  sha256: Hex64Schema,
  bytes: z.int().min(1).max(FORM_MAX_BYTES),
  seeded_at: IsoInstantSchema,
  fetched_at: IsoInstantSchema.optional(),
  archive_url: z.string().min(1).max(4096).optional(),
});
export type ManualSeed = z.infer<typeof ManualSeedSchema>;

/** The instant a seeded copy is as of: the archive's capture when it has one, else when it was seeded. */
export function seedAsOf(seed: ManualSeed): string {
  return seed.fetched_at ?? seed.seeded_at;
}

function manualPrefix(state: string): string {
  const key = bucketKeys.formsManual(state, '0'.repeat(64), 'json');
  return key.slice(0, key.lastIndexOf('/') + 1);
}

/** The newest manual seed of this URL in the state, or null. */
async function newestSeed(ctx: RunContext, state: string, url: string): Promise<ManualSeed | null> {
  let newest: ManualSeed | null = null;
  for await (const object of ctx.bucket.list(manualPrefix(state))) {
    if (!object.key.endsWith('.json')) {
      continue;
    }
    const seed = await ctx.bucket.readIndexFile(object.key, ManualSeedSchema);
    if (seed?.source_url === url && (newest === null || seedAsOf(seed) > seedAsOf(newest))) {
      newest = seed;
    }
  }
  return newest;
}

/** The first 12 hex characters of a hash: all a log line carries of it. */
export function hashPrefix(sha256: string): string {
  return sha256.slice(0, HASH_PREFIX);
}

/** Writes `assets/forms/<sha256>.pdf` when a HEAD finds it absent: assets are never rewritten (D-497). */
async function storeAsset(ctx: RunContext, sha256: string, bytes: Uint8Array): Promise<void> {
  const key = bucketKeys.asset('forms', sha256, 'pdf');
  if ((await ctx.bucket.head(key)) === null) {
    await ctx.bucket.putBytes(key, bytes, PDF_TYPE);
  }
}

async function assetBytes(ctx: RunContext, sha256: string): Promise<Uint8Array | null> {
  return ctx.bucket.getBytes(bucketKeys.asset('forms', sha256, 'pdf'));
}

/**
 * Why the stage never requests a host: a forbidden source of `data/sources.yaml` (or a never-fetched
 * host), a link-only source, or a host a terms decision refuses (D-331, D-989).
 */
export type HostRefusal = 'forbidden' | 'link_only' | 'terms';

/** The refusal of a host, or null when the stage may request it. */
export type FormsRefusals = (host: string) => HostRefusal | null;

/**
 * The refusals of the source register and the terms decisions: a forbidden or link-only source
 * refuses its hosts and their subdomains, as the fetcher does; a terms decision refuses its host.
 */
export function formsRefusals(
  sources: readonly SourceEntry[],
  termsDecisions: readonly Pick<TermsDecision, 'host' | 'decision'>[],
): FormsRefusals {
  const forbidden = [
    ...sources.filter((e) => e.forbidden).flatMap(sourceHosts),
    ...NEVER_FETCHED_HOSTS,
  ];
  const linkOnly = sources.filter((e) => e.link_only === true).flatMap(sourceHosts);
  const terms = new Set(
    termsDecisions.filter((row) => row.decision === 'refuse').map((row) => row.host.toLowerCase()),
  );
  return (host) => {
    const lower = host.toLowerCase();
    if (forbidden.some((listed) => hostIsOrUnder(lower, listed))) {
      return 'forbidden';
    }
    if (linkOnly.some((listed) => hostIsOrUnder(lower, listed))) {
      return 'link_only';
    }
    return terms.has(lower) ? 'terms' : null;
  };
}

export type CollectResult = {
  /** The record to keep for the form. */
  readonly record: FormStateRecord;
  /** The bytes of the record's file, or null when the form has no file yet. */
  readonly bytes: Uint8Array | null;
  /** What this run's request came to. */
  readonly result: FormStateRecord['last_result'];
  /** Why no request was made, when the host is refused; null when the form's host was requested. */
  readonly refusal: HostRefusal | null;
};

type Refusal =
  Extract<FetchResult, { kind: 'disallowed' | 'challenge' | 'error' }>['kind'] | 'not_pdf';

/**
 * A request that brought no new file: the last good record stands unless the owner seeded a copy
 * of the URL after it was fetched; with none, or when the last good one was itself a seed, the
 * newest hand-seeded copy of the URL; with neither, no file.
 */
async function withoutNewFile(
  ctx: RunContext,
  state: string,
  entry: FormEntry,
  previous: FormStateRecord | null,
  kind: Refusal,
): Promise<CollectResult> {
  const now = ctx.now.toISOString();
  const seed = await newestSeed(ctx, state, entry.source_url);
  if (previous !== null && previous.sha256 !== null && previous.origin === 'fetched') {
    // ISO instants compare as strings.
    const seededLater =
      seed !== null && (previous.checked_at === null || seedAsOf(seed) > previous.checked_at);
    if (!seededLater) {
      const record = { ...previous, last_result: kind, last_attempt_at: now };
      return {
        record,
        bytes: await assetBytes(ctx, previous.sha256),
        result: kind,
        refusal: null,
      };
    }
  }
  if (seed !== null) {
    const record: FormStateRecord = {
      id: entry.id,
      source_url: entry.source_url,
      sha256: seed.sha256,
      etag: null,
      last_modified: null,
      validators: false,
      checked_at: seedAsOf(seed),
      origin: 'seeded',
      last_result: 'seeded',
      last_attempt_at: now,
    };
    return { record, bytes: await assetBytes(ctx, seed.sha256), result: kind, refusal: null };
  }
  const record: FormStateRecord = {
    id: entry.id,
    source_url: entry.source_url,
    sha256: null,
    etag: null,
    last_modified: null,
    validators: false,
    checked_at: null,
    origin: null,
    last_result: kind,
    last_attempt_at: now,
  };
  return { record, bytes: null, result: kind, refusal: null };
}

/**
 * A form whose host is refused: no request is made. The newest copy the owner seeded of the URL is
 * used, as of its sidecar (the capture or save instant, D-990); a file fetched before the host was
 * refused is never used (D-987 item 3). With no seed the form has no file and stays a link.
 */
async function fromSeedOnly(
  ctx: RunContext,
  state: string,
  entry: FormEntry,
  refusal: HostRefusal,
): Promise<CollectResult> {
  const now = ctx.now.toISOString();
  const seed = await newestSeed(ctx, state, entry.source_url);
  ctx.log.info('forms.host_refused', { state, formId: entry.id, refusal, seeded: seed !== null });
  if (seed !== null) {
    const record: FormStateRecord = {
      id: entry.id,
      source_url: entry.source_url,
      sha256: seed.sha256,
      etag: null,
      last_modified: null,
      validators: false,
      checked_at: seedAsOf(seed),
      origin: 'seeded',
      last_result: 'seeded',
      last_attempt_at: now,
    };
    return { record, bytes: await assetBytes(ctx, seed.sha256), result: 'seeded', refusal };
  }
  const record: FormStateRecord = {
    id: entry.id,
    source_url: entry.source_url,
    sha256: null,
    etag: null,
    last_modified: null,
    validators: false,
    checked_at: null,
    origin: null,
    last_result: 'disallowed',
    last_attempt_at: now,
  };
  return { record, bytes: null, result: 'disallowed', refusal };
}

/**
 * One form's conditional GET through the fetcher (`adapter` class): a new PDF is stored by its
 * hash, a 304 keeps the hash, and a refusal keeps the last good record or falls back to a seed.
 * A form on a refused host (`refusal`, or a redirect the fetcher refuses) is read only from a seed.
 */
export async function collectForm(
  ctx: RunContext,
  state: string,
  entry: FormEntry,
  previous: FormStateRecord | null,
  refusal: HostRefusal | null,
  observed?: (response: FetchResult) => void,
): Promise<CollectResult> {
  if (entry.distribution) {
    // Do not let an old download or even a manual upload convert an instruction
    // page, online transaction or past election document into an active form.
    const record: FormStateRecord = {
      id: entry.id,
      source_url: entry.source_url,
      sha256: null,
      etag: null,
      last_modified: null,
      validators: false,
      checked_at: null,
      origin: null,
      last_result: 'source_only',
      last_attempt_at: ctx.now.toISOString(),
    };
    return { record, bytes: null, result: 'source_only', refusal };
  }
  if (refusal !== null) {
    return fromSeedOnly(ctx, state, entry, refusal);
  }
  const now = ctx.now.toISOString();
  const usable = previous !== null && previous.source_url === entry.source_url ? previous : null;
  const fetched = usable?.origin === 'fetched' && usable.sha256 !== null ? usable : null;
  let response: FetchResult;
  try {
    response = await ctx.fetcher.fetch({
      url: entry.source_url,
      class: 'adapter',
      formPdf: true,
      ...(fetched === null
        ? {}
        : { conditional: { etag: fetched.etag, lastModified: fetched.last_modified } }),
      maxBytes: FORM_MAX_BYTES,
      state,
    });
  } catch (error) {
    // The fetcher refuses a forbidden host before any request to it, a redirect hop included.
    if (error instanceof ForbiddenHostError) {
      return fromSeedOnly(ctx, state, entry, 'forbidden');
    }
    throw error;
  }
  observed?.(response);
  switch (response.kind) {
    case 'ok': {
      const bytes = await ctx.bucket.getBytes(response.cacheKey);
      if (bytes === null || !startsWithPdfHeader(bytes)) {
        return withoutNewFile(ctx, state, entry, usable, 'not_pdf');
      }
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      await storeAsset(ctx, sha256, bytes);
      const record: FormStateRecord = {
        id: entry.id,
        source_url: entry.source_url,
        sha256,
        etag: response.etag,
        last_modified: response.lastModified,
        validators: response.etag !== null || response.lastModified !== null,
        checked_at: now,
        origin: 'fetched',
        last_result: 'ok',
        last_attempt_at: now,
      };
      return { record, bytes, result: 'ok', refusal: null };
    }
    case 'not_modified': {
      const sha256 = fetched?.sha256 ?? null;
      if (fetched === null || sha256 === null) {
        return withoutNewFile(ctx, state, entry, usable, 'error');
      }
      const record: FormStateRecord = {
        ...fetched,
        checked_at: now,
        last_result: 'not_modified',
        last_attempt_at: now,
      };
      return {
        record,
        bytes: await assetBytes(ctx, sha256),
        result: 'not_modified',
        refusal: null,
      };
    }
    case 'disallowed':
    case 'challenge':
    case 'error':
      ctx.log.warn('forms.refused', { state, formId: entry.id, result: response.kind });
      return withoutNewFile(ctx, state, entry, usable, response.kind);
  }
}

/** PIPE-wf-crawl's weekly rotation (dueStates of the crawl), with no open window. */
export function formsDueWeekly(state: string, today: string): boolean {
  return dueStates([state], new Set(), new Date(`${today}T12:00:00Z`)).includes(state);
}

/** Every state when `weekly` is false; otherwise the states due on `today`'s weekday. */
export function statesForFormsRun(
  states: readonly string[],
  today: string,
  weekly: boolean,
): { due: string[]; notDue: string[] } {
  const due: string[] = [];
  const notDue: string[] = [];
  for (const state of states) {
    if (!weekly || formsDueWeekly(state, today)) {
      due.push(state);
    } else {
      notDue.push(state);
    }
  }
  return { due, notDue };
}

export type FormsSeedCode =
  | 'forms_seed.unknown_url'
  | 'forms_seed.not_pdf'
  | 'forms_seed.too_large'
  | 'forms_seed.archive_mismatch'
  | 'forms_seed.bad_fetched_at';

/** A seed the command refuses before anything is written. */
export class FormsSeedError extends Error {
  override readonly name = 'FormsSeedError';
  readonly code: FormsSeedCode;

  constructor(code: FormsSeedCode) {
    super(code);
    this.code = code;
  }
}

/**
 * `forms seed`: a file the owner saved by hand from a URL of the state's list. Stored at
 * `forms/manual/<ST>/<sha256>.pdf` with its `.json`, and as the form's asset when absent.
 */
export async function seedForm(
  ctx: RunContext,
  input: {
    file: string;
    sourceUrl: string;
    state: string;
    archiveUrl?: string;
    /** The instant the owner saved a live copy (not an archive capture). */
    fetchedAt?: string;
  },
  load: () => Promise<FormsLibrary>,
): Promise<{ sha256: string }> {
  const library = await load();
  const entry = library.entries.find((candidate) => candidate.source_url === input.sourceUrl);
  if (entry === undefined) {
    throw new FormsSeedError('forms_seed.unknown_url');
  }
  // An archive copy must be a capture of the entry's own URL; its capture instant is its as-of date.
  const fetchedAt =
    input.archiveUrl === undefined ? null : archiveCapture(input.archiveUrl, entry.source_url);
  if (input.archiveUrl !== undefined && (fetchedAt === null || fetchedAt > ctx.now.toISOString())) {
    throw new FormsSeedError('forms_seed.archive_mismatch');
  }
  // A live copy's save instant is its as-of date: a real instant, not after the run, never with a capture.
  if (
    input.fetchedAt !== undefined &&
    (input.archiveUrl !== undefined ||
      !IsoInstantSchema.safeParse(input.fetchedAt).success ||
      input.fetchedAt > ctx.now.toISOString())
  ) {
    throw new FormsSeedError('forms_seed.bad_fetched_at');
  }
  if ((await stat(input.file)).size > FORM_MAX_BYTES) {
    throw new FormsSeedError('forms_seed.too_large');
  }
  const bytes = new Uint8Array(await readFile(input.file));
  if (bytes.byteLength > FORM_MAX_BYTES) {
    throw new FormsSeedError('forms_seed.too_large');
  }
  if (!startsWithPdfHeader(bytes)) {
    throw new FormsSeedError('forms_seed.not_pdf');
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const seed: ManualSeed = {
    state: input.state,
    source_url: entry.source_url,
    sha256,
    bytes: bytes.byteLength,
    seeded_at: ctx.now.toISOString(),
    ...(fetchedAt === null || input.archiveUrl === undefined
      ? {}
      : { fetched_at: fetchedAt, archive_url: input.archiveUrl }),
    ...(input.fetchedAt === undefined ? {} : { fetched_at: input.fetchedAt }),
  };
  await ctx.bucket.putBytes(bucketKeys.formsManual(input.state, sha256, 'pdf'), bytes, PDF_TYPE);
  await ctx.bucket.putJson(
    bucketKeys.formsManual(input.state, sha256, 'json'),
    seed,
    ManualSeedSchema,
  );
  await storeAsset(ctx, sha256, bytes);
  ctx.log.info('forms.seeded', {
    state: input.state,
    formId: entry.id,
    sha256Prefix: hashPrefix(sha256),
  });
  return { sha256 };
}
