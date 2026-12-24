// Recheck the citations actually used in the last calendar. An identical citation can support
// many elections, but only a positive check of its own words can update its timestamp.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import {
  BElectionSchema,
  BFilingTrackSchema,
  isPastTarget,
  IsoInstantSchema,
} from '@citizenrun/shared';
import type { BElection, BFilingTrack, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { tightKey } from '../extract/grounding.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { readStageMeta, readStageRows } from '../lib/runner.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { readTemplateChecks } from './checked.ts';
import type { TemplateChecksFile } from './checked.ts';
import type { GroundItem, GroundedMark } from './ground.ts';
import { QUOTE_REASONS } from './ground.ts';
import { extensionChecks } from './rule-extension.ts';
import type { ExtendedCheck } from './rule-extension.ts';
import { MS_2027_CALENDAR } from '../lib/fetch/ms-calendar.ts';
import { calendarSource, isCurrentAct } from './calendar-source.ts';

export const RULE_CHECKS_FILE = 'calendar_rule_checks';
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
export const RuleCheckSchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/u),
  id: digest,
  reason: z.enum(QUOTE_REASONS),
  checked_at: IsoInstantSchema.nullable(),
  text_sha256: digest.nullable(),
  elections: z.int().nonnegative(),
  tracks: z.int().nonnegative(),
  fields: z.int().nonnegative(),
  // Only a transient outage can retain prior proof. It applies to these exact uses alone.
  carried_uses: z.array(digest).min(1).optional(),
});
export type RuleCheck = z.infer<typeof RuleCheckSchema>;
export type RuleChecks = ReadonlyMap<string, string>;
const proof = z.object({
  source_url: z.string().nullable(),
  quote: z.string().nullable(),
  rule_citation: z.string().nullable().optional(),
  confidence: z.enum(['low', 'medium', 'high']),
  derived: z.unknown().optional(),
  conflict: z.unknown().optional(),
  second_source_url: z.unknown().optional(),
});
type Proof = z.infer<typeof proof>;
const election = z.object({ field_meta: z.object({ election_date: proof.optional() }) });
const filing = proof.extend({ basis: z.string(), field_meta: z.record(z.string(), proof) });
type Probe = GroundItem & { elections: number; tracks: number; fields: number };
type Counter = 'elections' | 'tracks' | 'fields';

function identity(state: string, val: Proof): string | null {
  if (
    !val.source_url ||
    !val.quote ||
    !val.rule_citation ||
    val.confidence === 'low' ||
    val.derived !== undefined ||
    val.second_source_url !== undefined ||
    val.conflict !== undefined
  )
    return null;
  return createHash('sha256')
    .update(
      JSON.stringify([state, calendarSource(state, val.source_url), val.quote, val.rule_citation]),
    )
    .digest('hex');
}

/** Florida compiles its annual Florida Statutes after session, so the prior year's edition remains current into the new year. */
const FL_STATUTE_PATH =
  /^\/Laws\/Statutes\/((?:19|20)\d{2})\/(?:Chapter)?[0-9]+(?:\.[0-9A-Za-z]+)?$/u;

function isCurrentFloridaStatute(state: string, url: URL, year: number): boolean {
  if (state !== 'FL' || url.origin !== 'https://www.flsenate.gov' || url.search || url.hash) {
    return false;
  }
  const match = FL_STATUTE_PATH.exec(url.pathname);
  return match !== null && Number(match[1]) >= year - 1;
}

function currentUrl(state: string, raw: string, year: number): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    /(?:^|[./_-])(?:archive[ds]?|historical|snapshot|wayback)(?:[./_-]|$)/iu.test(raw)
  )
    return null;
  if (isCurrentAct(state, raw)) return url;
  // The final segment on this 2027 calendar is its December 2026 publication date.
  if (state === 'MS' && year === 2027 && raw === MS_2027_CALENDAR) return url;
  if (isCurrentFloridaStatute(state, url, year)) return url;
  // Re-reading a dated past edition cannot establish that the law remains in force.
  for (const match of (url.pathname + url.search).matchAll(
    /(?:^|[/=_\-.])((?:19|20)\d{2})(?=[/_.&-]|$)/gu,
  )) {
    if (Number(match[1]) < year) return null;
  }
  return url;
}

/** Only prior computed proofs on an HTTPS origin in the state's existing template host group. */
export async function previousRules(
  ctx: RunContext,
  state: string,
  templates: readonly GroundItem[],
): Promise<Probe[]> {
  const origins = new Set(templates.map((t) => new URL(t.node.source_url).origin));
  const probes = new Map<string, Probe>();
  const year = ctx.now.getUTCFullYear();
  const ignored = new Set<string>();
  const add = (val: Proof | undefined, field: Counter) => {
    if (!val) return;
    const path = identity(state, val);
    if (!path || ignored.has(path) || !val.source_url || !val.quote || !val.rule_citation) return;
    let probe = probes.get(path);
    if (!probe) {
      const target = calendarSource(state, val.source_url);
      const url = currentUrl(state, target, year);
      if (
        !url ||
        !origins.has(url.origin) ||
        val.quote.replace(/[^\p{L}\p{N}]/gu, '').length < 20 ||
        /\(deadline\)\. .*\(signatures\)/u.test(val.rule_citation)
      ) {
        ignored.add(path);
        return;
      }
      probe = {
        path,
        node: { source_url: target, quote: val.quote, citation: val.rule_citation },
        elections: 0,
        tracks: 0,
        fields: 0,
      };
      probes.set(path, probe);
    }
    probe[field]++;
  };
  // Read only after checking that the stage carries the table. Never fetch a page suggested by
  // a partial or corrupt table. readStageRows checks the file's digest after its last row.
  const read = async <T>(
    stage: 's04-expand' | 's05-deadlines',
    file: string,
    schema: z.ZodType<T>,
    visit: (row: T) => void,
  ) => {
    const meta = await readStageMeta(ctx.bucket, stage, state);
    const entry = meta?.files.find((f) => f.name === file);
    if (!meta || !entry) return;
    let count = 0;
    for await (const row of readStageRows(ctx.bucket, stage, state, file, schema)) {
      visit(row);
      count++;
    }
    const after = await readStageMeta(ctx.bucket, stage, state);
    if (
      count !== entry.rows ||
      meta.run_id !== after?.run_id ||
      entry.sha256 !== after.files.find((f) => f.name === file)?.sha256
    )
      throw Error('Calendar inputs changed');
  };
  try {
    await read('s04-expand', 'elections', election, (r) => {
      add(r.field_meta.election_date, 'elections');
    });
    await read('s05-deadlines', 'filing_tracks', filing, (r) => {
      if (r.basis !== 'computed') return;
      add(r, 'tracks');
      for (const v of Object.values(r.field_meta)) add(v, 'fields');
    });
  } catch {
    ctx.log.warn('templates.calendar_input_unavailable', { state });
    return [];
  }
  return [...probes.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** Never store names, source text or URLs in stage receipts. Captures are available by digest. */
export function ruleReceipts(
  state: string,
  probes: readonly Probe[],
  marks: Readonly<Record<string, GroundedMark>>,
  now: Date,
  browserRules?: ReadonlyMap<GroundItem, GroundedMark>,
): RuleCheck[] {
  return probes.map((probe) => {
    const { path, elections, tracks, fields } = probe;
    const mark = marks[path];
    // A local browser captured the original document at its own time.
    // Require the exact probe and mark just checked against that document
    // in this run. Keep the capture time through the deadline reader.
    const age = mark?.checked_at ? now.getTime() - Date.parse(mark.checked_at) : NaN;
    const directBrowser =
      state === 'NV' && browserRules?.get(probe) === mark && age >= 0 && age < 7 * 86400000;
    const ok =
      mark?.grounded === true &&
      mark.reason === 'grounded' &&
      (mark.checked_at === now.toISOString() || directBrowser) &&
      mark.text_sha256 !== null;
    return RuleCheckSchema.parse({
      id: path,
      state,
      elections,
      tracks,
      fields,
      reason: ok
        ? 'grounded'
        : mark?.reason === 'grounded'
          ? 'refused'
          : (mark?.reason ?? 'fetch_error'),
      checked_at: ok ? mark.checked_at : null,
      text_sha256: ok ? mark.text_sha256 : null,
    });
  });
}

function usage(id: string, row: BElection | BFilingTrack, field: string, proof: Proof): string {
  // Bind the whole computed result. The same statute can authorize many different amounts.
  const result =
    'election_date' in row
      ? [
          row.office_key,
          row.kind,
          row.party,
          row.election_date,
          row.turnout_class,
          row.elects_outright,
          row.deadline_conflict,
        ]
      : [
          row.election_key,
          row.basis,
          row.track,
          row.opens_on,
          row.closes_on,
          row.closes_time,
          row.petition_opens,
          row.petition_due,
          row.fee_cents,
          row.signatures,
          row.where_to_file,
          Object.keys(row.field_meta).sort(),
        ];
  return createHash('sha256')
    .update(JSON.stringify([id, proof.source_url, proof.confidence, row.source_key, field, result]))
    .digest('hex');
}

function currentCheck(checked: string, now: Date): boolean {
  return (
    Date.parse(checked) <= now.getTime() &&
    !isPastTarget('official_pages', checked, now, { windowOpen: false, inSession: null })
  );
}

function changedPages(templateChecks: TemplateChecksFile | null) {
  const changed = new Map<string, string>();
  for (const [url, page] of Object.entries(templateChecks?.pages ?? {})) {
    if (!page.unchanged) changed.set(url, page.checked_at);
  }
  for (const entry of Object.values(templateChecks?.nodes ?? {})) {
    if (entry.source_changed && (changed.get(entry.source_url) ?? '') < entry.checked_at)
      changed.set(entry.source_url, entry.checked_at);
  }

  return changed;
}

async function priorReceipts(ctx: RunContext, state: string, pin?: StageMeta) {
  const rows = await loadStageRows(
    ctx,
    's03-templates',
    state,
    RULE_CHECKS_FILE,
    RuleCheckSchema,
    pin,
  );
  const byId = new Map<string, RuleCheck>();
  for (const row of rows ?? []) {
    if (row.state !== state || byId.has(row.id)) throw Error('Inconsistent calendar check');
    byId.set(row.id, row);
  }
  return byId;
}

/** Keep the original clock only for an exact proof actually used by the last calendar.
 * A new or changed computation still needs a fresh check, even for the same citation. */
export async function preserveRuleChecks(
  ctx: RunContext,
  state: string,
  probes: readonly GroundItem[],
  receipts: RuleCheck[],
  outages: ReadonlySet<string>,
  templateChecks: TemplateChecksFile | null = null,
): Promise<RuleCheck[]> {
  if (!outages.size) return receipts;
  try {
    const prior = await priorReceipts(ctx, state);
    const candidates = new Map<
      string,
      { prior: RuleCheck; allowed: Set<string> | null; uses: Set<string> }
    >();
    const targets = new Map(probes.map(({ path, node }) => [path, node]));
    const texts = new Map<string, string>();
    const changed = changedPages(templateChecks);
    for (const row of receipts) {
      const previous = prior.get(row.id),
        node = targets.get(row.id);
      if (
        !outages.has(row.id) ||
        row.reason !== 'fetch_error' ||
        !node ||
        !previous?.checked_at ||
        !previous.text_sha256 ||
        (changed.get(node.source_url) ?? '') >= previous.checked_at ||
        !currentCheck(previous.checked_at, ctx.now) ||
        !currentUrl(state, node.source_url, ctx.now.getUTCFullYear()) ||
        !(
          (previous.reason === 'grounded' && !previous.carried_uses) ||
          (previous.reason === 'carried' && previous.carried_uses)
        )
      )
        continue;
      const sha = previous.text_sha256;
      let text = texts.get(sha);
      if (text === undefined) {
        const bytes = await ctx.bucket.getBytes(bucketKeys.textCache(sha));
        if (!bytes) continue;
        const raw = gunzipSync(bytes, { maxOutputLength: 32 * 1024 * 1024 });
        if (createHash('sha256').update(raw).digest('hex') !== sha) continue;
        text = tightKey(raw.toString('utf8'));
        // A long outage may cover many statute pages. Bound the decoded strings kept at once.
        if (texts.size >= 4) texts.clear();
        texts.set(sha, text);
      }
      if (text.includes(tightKey(node.quote)))
        candidates.set(row.id, {
          prior: previous,
          allowed: previous.carried_uses ? new Set(previous.carried_uses) : null,
          uses: new Set(),
        });
    }
    if (!candidates.size) return receipts;
    const retain = (
      row: BElection | BFilingTrack,
      field: string,
      proof: FieldMetaRow | BFilingTrack | undefined,
    ) => {
      if (!proof) return;
      const id = identity(state, proof);
      if (!id) return;
      const item = candidates.get(id);
      if (
        !item ||
        proof.checked_at !== item.prior.checked_at ||
        proof.source_url !== targets.get(id)?.source_url
      )
        return;
      const hash = usage(id, row, field, proof);
      if (!item.allowed || item.allowed.has(hash)) item.uses.add(hash);
    };
    if (receipts.some((r) => candidates.has(r.id) && r.elections)) {
      for await (const row of readStageRows(
        ctx.bucket,
        's04-expand',
        state,
        'elections',
        BElectionSchema,
      )) {
        if (!row.deadline_conflict) retain(row, 'election_date', row.field_meta.election_date);
      }
    }
    if (receipts.some((r) => candidates.has(r.id) && (r.tracks || r.fields))) {
      for await (const row of readStageRows(
        ctx.bucket,
        's05-deadlines',
        state,
        'filing_tracks',
        BFilingTrackSchema,
      )) {
        if (row.basis !== 'computed') continue;
        retain(row, 'track', row);
        for (const [key, v] of Object.entries(row.field_meta)) retain(row, key, v);
      }
    }
    return receipts.map((row) => {
      const item = candidates.get(row.id);
      if (!item?.uses.size) return row;
      return {
        ...row,
        reason: 'carried',
        checked_at: item.prior.checked_at,
        text_sha256: item.prior.text_sha256,
        carried_uses: [...item.uses].sort(),
      };
    });
  } catch {
    ctx.log.warn('templates.calendar_prior_unavailable', { state });
    return receipts;
  }
}

export async function readRuleChecks(
  ctx: RunContext,
  state: string,
  next?: {
    readonly elections?: readonly BElection[];
    readonly tracks?: readonly BFilingTrack[];
    readonly receipts: ExtendedCheck[];
    readonly input?: { sha256?: string };
  },
): Promise<RuleChecks> {
  try {
    const checked = new Map<string, string>();
    const meta = next?.input ? await readStageMeta(ctx.bucket, 's03-templates', state) : null;
    if (next?.input && !meta) return checked;
    const prior = await priorReceipts(ctx, state, meta ?? undefined);
    const input = meta?.files.find((file) => file.name === RULE_CHECKS_FILE);
    if (next?.input && input && prior.size === input.rows) next.input.sha256 = input.sha256;
    for (const row of prior.values()) {
      if (
        row.reason === 'carried' &&
        row.checked_at &&
        row.text_sha256 &&
        row.carried_uses &&
        currentCheck(row.checked_at, ctx.now)
      ) {
        for (const hash of row.carried_uses) checked.set(row.id + ':' + hash, row.checked_at);
      }
      if (
        row.reason === 'grounded' &&
        !row.carried_uses &&
        row.checked_at &&
        row.text_sha256 &&
        Date.parse(row.checked_at) <= ctx.now.getTime()
      )
        checked.set(row.id, row.checked_at);
    }
    if (next && prior.size && checked.size && state !== 'NY') {
      // An extension can be checked against the same download. A failure here must not
      // take away a direct proof, or bypass New York's independent disagreement check.
      try {
        const items = await extensionChecks(ctx, state, next, prior, {
          identity,
          current: (url) => Boolean(currentUrl(state, url, ctx.now.getUTCFullYear())),
          currentCheck,
          changed: async () => changedPages(await readTemplateChecks(ctx, state)),
        });
        for (const item of items) {
          checked.set(item.id, item.checked_at);
          next.receipts.push(item);
        }
      } catch {
        ctx.log.warn('templates.calendar_extension_unavailable', { state });
      }
    }
    return checked;
  } catch {
    ctx.log.warn('templates.calendar_checks_unavailable', { state });
    return new Map();
  }
}

function fresh<T extends Proof & { checked_at: string }>(
  state: string,
  val: T,
  checks: RuleChecks,
  row: BElection | BFilingTrack,
  field: string,
): T {
  const id = identity(state, val);
  const checked =
    id === null ? undefined : (checks.get(id) ?? checks.get(id + ':' + usage(id, row, field, val)));
  if (!checked || Date.parse(checked) <= Date.parse(val.checked_at)) return val;
  // A successful check of a legislative PDF must show the actual document and must not present
  // a same-publisher republication as independent corroboration.
  if (val.source_url) {
    const url = calendarSource(state, val.source_url);
    if (url !== val.source_url)
      return { ...val, checked_at: checked, source_url: url, confidence: 'medium' };
  }
  return { ...val, checked_at: checked };
}

export function electionCheck(state: string, row: BElection, checks: RuleChecks): BElection {
  const old = row.field_meta.election_date;
  if (!old || !checks.size) return row;
  const next = fresh(state, old, checks, row, 'election_date');
  return next === old ? row : { ...row, field_meta: { ...row.field_meta, election_date: next } };
}

export function trackCheck(state: string, track: BFilingTrack, checks: RuleChecks): BFilingTrack {
  if (track.basis !== 'computed' || !checks.size) return track;
  const row = fresh(state, track, checks, track, 'track');
  let updated: Record<string, FieldMetaRow> | undefined;
  for (const [key, meta] of Object.entries(row.field_meta)) {
    const value = fresh(state, meta, checks, track, key);
    if (value !== meta) {
      updated ??= { ...row.field_meta };
      updated[key] = value;
    }
  }
  return updated ? { ...row, field_meta: updated } : row;
}

/** Only direct checks (including an exact, re-grounded extension) can acknowledge a
 * scheduled source check. Retained outage evidence has a usage suffix and cannot. */
export function checkedCalendarSource(
  state: string,
  value: FieldMetaRow | BFilingTrack | undefined,
  checks: RuleChecks,
  now: Date,
): boolean {
  if (
    !value?.source_url ||
    calendarSource(state, value.source_url) !== value.source_url ||
    !currentUrl(state, value.source_url, now.getUTCFullYear()) ||
    !currentCheck(value.checked_at, now)
  )
    return false;
  const id = identity(state, value);
  return id !== null && checks.get(id) === value.checked_at;
}
