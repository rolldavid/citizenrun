// One read per registered form. A missing body and a broken field map need different work.
// No URL supplied on the command line or from a stored queue can trigger a request.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { IsoInstantSchema } from '@citizenrun/shared';
import { localGate, readTermsRefusedHosts } from '../collect/local.ts';
import { loadSources, sourceHostRules } from '../lib/data-files.ts';
import { refusePathFromRows } from '../lib/fetch/browser.ts';
import { createManifestWriter } from '../lib/fetch/browser-manifest.ts';
import { openBrowserPath } from '../lib/fetch/browser-path.ts';
import type { PipelineFetcher } from '../lib/fetch/fetcher.ts';
import { termsUnreadSourceIds } from '../lib/fetch/fetcher.ts';
import { readHostModes } from '../lib/fetch/host-modes.ts';
import { effectiveMode, NO_MODE_RULES } from '../lib/fetch/modes.ts';
import type { BrowserPath, FetchRequest, FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import type { FormEntry, FormStateRecord, FormsRefusals, HostRefusal } from './collect.ts';
import { entryRows, readFormsState } from './collect.ts';
import { readStageMeta } from '../lib/runner.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';

export const FORM_CHECKS_FILE = 'form_access';
export const FormAccessSchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/u),
  id: z.string().max(80),
  source: z.string().regex(/^[a-f0-9]{64}$/u),
  links: z.int().positive(),
  checked_at: IsoInstantSchema.nullable(),
  attempted_at: IsoInstantSchema,
  cloud: z.boolean(),
  // Absent on the original browser reader, which could receive the PDF viewer shell.
  pdf_reader: z.enum(['original-file', 'inline-download']).optional(),
  method: z.enum(['http', 'browser', 'browser-local', 'manual', 'unavailable']),
  route: z.enum([
    'ready',
    'online-only',
    'issued-on-request',
    'past-edition',
    'field-map',
    'review-file',
    'source-policy',
    'review-terms',
    'local-browser',
    'retry-local',
    'retry-cloud',
    'owner',
    'replace-link',
  ]),
  held: z.boolean(),
  retained: z.boolean(),
});
export type FormAccess = z.infer<typeof FormAccessSchema>;
export type Access = {
  method: FormAccess['method'];
  reason: string;
  status: number | null;
};

export function accessOf(response: FetchResult, local = false): Access {
  switch (response.kind) {
    case 'ok':
      return {
        method: response.via === 'browser' ? (local ? 'browser-local' : 'browser') : 'http',
        reason: 'ok',
        status: response.status,
      };
    case 'not_modified':
      return { method: 'http', reason: 'not_modified', status: 304 };
    case 'disallowed':
      return {
        method: 'unavailable',
        reason: response.manualForm ? 'manual' : response.reason,
        status: null,
      };
    case 'challenge':
      return { method: 'unavailable', reason: 'challenge', status: response.status };
    case 'error':
      return { method: 'unavailable', reason: response.reason, status: response.status };
  }
}

export function formAccess(input: {
  state: string;
  entry: FormEntry;
  record: FormStateRecord;
  refusal: HostRefusal | null;
  access: Access | undefined;
  cloud: boolean;
  available: boolean;
  needsMap: boolean;
  review?: boolean;
}): FormAccess {
  const { state, entry, record, access, cloud, refusal, available, needsMap } = input;
  const method = record.origin === 'seeded' ? 'manual' : (access?.method ?? 'unavailable');
  const retained = available && access?.reason !== 'ok' && access?.reason !== 'not_modified';
  const reason = access?.reason;
  const route = (): FormAccess['route'] => {
    if (entry.distribution) return entry.distribution;
    if (entry.past_sha256 && record.sha256 === entry.past_sha256 && !input.review)
      return 'past-edition';
    if (input.review) return 'review-file';
    if (refusal !== null) return available ? 'owner' : 'source-policy';
    if (reason === 'terms_unread') return 'review-terms';
    if (reason === 'manual') return 'owner';
    if (reason === 'local_only' || reason === 'needs_browser') return 'local-browser';
    if (access?.status === 404 || access?.status === 410) return 'replace-link';
    if (record.last_result === 'not_pdf' || reason === 'too_large') return 'review-file';
    if (reason === 'blocked_host' || reason === 'challenge' || access?.status === 403)
      return cloud ? 'retry-local' : 'owner';
    if (
      reason === 'daily_cap' ||
      reason === 'host_cap' ||
      reason === 'retry_later' ||
      access?.status === 429
    )
      return 'retry-cloud';
    if (!available || retained)
      return access?.status === null && cloud ? 'retry-local' : 'retry-cloud';
    return needsMap ? 'field-map' : 'ready';
  };
  return FormAccessSchema.parse({
    state,
    id: entry.id,
    source: createHash('sha256').update(entry.source_url).digest('hex'),
    links: entryRows(state, entry).length,
    checked_at: available ? record.checked_at : null,
    attempted_at: record.last_attempt_at,
    cloud,
    pdf_reader: 'inline-download',
    method,
    route: route(),
    held: !available,
    retained,
  });
}

export function eligibleRecovery(row: FormAccess, now: Date, prior?: FormStateRecord) {
  const ago = now.getTime() - Date.parse(row.attempted_at);
  if (ago < 0) return false;
  // The old reader sometimes returned a Chrome viewer document instead of inline
  // PDF bytes. Retry exactly those empty browser reads once after the reader changes.
  if (
    row.pdf_reader !== 'inline-download' &&
    row.held &&
    row.route === 'review-file' &&
    (row.method === 'browser' || row.method === 'browser-local') &&
    prior?.last_result === 'not_pdf' &&
    prior.sha256 === null
  )
    return true;
  if (!['local-browser', 'retry-local'].includes(row.route)) return false;
  if (!row.held && row.checked_at && now.getTime() - Date.parse(row.checked_at) < 7 * 86400000)
    return false;
  return row.cloud || ago >= 86400000;
}

/** A local browser is allowed only for the current state's exact official library URLs. */
export function checkedFormRoute(req: FetchRequest, urls: ReadonlySet<string>) {
  return (
    urls.has(req.url) &&
    req.formPdf === true &&
    req.class === 'adapter' &&
    (req.method ?? 'GET') === 'GET' &&
    req.body === undefined &&
    !req.headers &&
    req.url.startsWith('https://') &&
    new URL(req.url).username === '' &&
    new URL(req.url).password === ''
  );
}

export async function localFormsContext(
  ctx: RunContext,
  live: PipelineFetcher,
  urls: ReadonlySet<string>,
) {
  if (ctx.isCi || live.origin !== 'owner_machine')
    throw Error('Form browser recovery requires a local machine');
  const [sources, modes, refused] = await Promise.all([
    loadSources(),
    readHostModes(ctx.bucket),
    readTermsRefusedHosts(),
  ]);
  const gate = localGate({ sources, hostModes: modes, termsRefusedHosts: refused });
  const rules = sourceHostRules(sources).modeRules ?? NO_MODE_RULES;
  const unread = termsUnreadSourceIds(sources);
  let browser: BrowserPath | undefined;
  const manifest = createManifestWriter(ctx.bucket, ctx.runId, 1);
  const fetch = async (req: FetchRequest): Promise<FetchResult> => {
    if (!checkedFormRoute(req, urls)) throw Error('Unregistered form request');
    if (gate.refuses(req.url))
      return { kind: 'disallowed', reason: 'local_only', manualForm: true };
    const mode = effectiveMode(req.url, rules, modes);
    if (mode.mode !== 'browser-local') return live.fetch(req);
    const original = effectiveMode(req.url, rules, {});
    if (original.sourceId && unread.has(original.sourceId))
      return { kind: 'disallowed', reason: 'terms_unread' };
    // Reuse collect-local's visible, empty browser and route gates. Never wait out a challenge.
    browser ??= await openBrowserPath(live, ctx.log, {
      bucket: ctx.bucket,
      manifest,
      hostCap: ctx.env.PIPELINE_BROWSER_HOST_CAP ?? 0,
      runId: ctx.runId,
      headed: true,
      refusePath: refusePathFromRows(sources),
      sourceIdFor: (url) => effectiveMode(url, rules, {}).sourceId,
    });
    return browser.render(req);
  };
  const context: RunContext = {
    ...ctx,
    fetcher: { fetch, download: live.download.bind(live), stream: live.stream.bind(live) },
  };
  return {
    context,
    close: async () => {
      await browser?.close();
    },
  };
}

/** Rebuild a complete state when at least one of its *current* URLs is due. This avoids
 * replacing a published state with a partial retry. Saved locations never grant permission. */
export async function recoveryStates(
  ctx: RunContext,
  chosen: readonly string[],
  library: (state: string) => Promise<{ entries: readonly FormEntry[] }>,
  refusalOf: FormsRefusals,
) {
  if (ctx.isCi) throw Error('Local form recovery cannot run in CI');
  const states: string[] = [];
  const urls = new Set<string>();
  for (const state of chosen) {
    const prev = await readFormsState(ctx, state);
    if (!prev || prev.state !== state) continue;
    const meta = await readStageMeta(ctx.bucket, 's12-forms', state);
    const hasAccess = meta?.files.some((f) => f.name === FORM_CHECKS_FILE) ?? false;
    const rows = hasAccess
      ? await loadStageRows(ctx, 's12-forms', state, FORM_CHECKS_FILE, FormAccessSchema)
      : [];
    if (
      !rows ||
      rows.some((r) => r.state !== state) ||
      new Set(rows.map((r) => r.id)).size !== rows.length
    )
      throw Error('Inconsistent form receipts');
    const checks = new Map(rows.map((r) => [r.id, r]));
    const { entries } = await library(state);
    const due = entries.filter((entry) => {
      if (entry.distribution || refusalOf(new URL(entry.source_url).hostname)) return false;
      const old = prev.forms.find((x) => x.id === entry.id);
      if (!old) return false;
      const check = checks.get(entry.id);
      if (old.source_url !== entry.source_url) {
        // A broken transport link with no usable copy can move in the reviewed
        // register. The previous URL is proof of the failure, never a target.
        return (
          !!check &&
          check.held &&
          old.sha256 === null &&
          old.last_result === 'error' &&
          (check.route === 'retry-cloud' || check.route === 'replace-link') &&
          check.source === createHash('sha256').update(old.source_url).digest('hex') &&
          check.attempted_at === old.last_attempt_at &&
          Date.parse(check.attempted_at) <= ctx.now.getTime() &&
          entry.source_url.startsWith('https://')
        );
      }
      if (check)
        return (
          check.source === createHash('sha256').update(entry.source_url).digest('hex') &&
          check.attempted_at === old.last_attempt_at &&
          eligibleRecovery(check, ctx.now, old)
        );
      // Once per unclassified legacy failure. New receipts govern subsequent attempts.
      return (
        !hasAccess &&
        old.sha256 === null &&
        ['challenge', 'disallowed', 'error'].includes(old.last_result)
      );
    });
    if (due.length) {
      states.push(state);
      for (const item of entries) {
        if (!item.distribution && !refusalOf(new URL(item.source_url).hostname))
          urls.add(item.source_url);
      }
      ctx.log.info('forms.local_due', {
        state,
        files: due.length,
        links: due.reduce((n, entry) => n + entryRows(state, entry).length, 0),
      });
    }
  }
  return { states, urls };
}
