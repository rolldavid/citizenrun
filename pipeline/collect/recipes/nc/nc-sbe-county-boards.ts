// North Carolina's county boards of elections (the State Board's "County BOE Information"
// application). The page is a search application to a visitor, but the server writes every
// county's office, addresses, hours and website into the page as one inline JSON array
// (`window.boeinfoCountyData`), so one plain read gives all 100 boards and no browser is needed.
// The array is copied as JSON to collected/ for the stage that authors the election authorities;
// it is parsed as data, never run, and it is never logged.
import { z } from 'zod';
import { bucketKeys } from '../../../lib/bucket.ts';
import { BrowserManifestRowSchema } from '../../../lib/fetch/browser-manifest.ts';
import { PAGE_MAX_BYTES } from '../../../lib/fetch/fetcher.ts';
import { readInMemory } from '../../../lib/fetch/recipes/index.ts';
import type { InMemoryAnswer } from '../../../lib/fetch/recipes/index.ts';
import { storeUntrusted } from '../../../lib/fetch/untrusted.ts';
import type { BrowserManifestRow } from '../../../lib/fetch/types.ts';
import type { CollectContext, CollectOutcome, CollectRecipe } from '../../types.ts';

export const NC_BOE_SOURCE_ID = 'nc-sbe-county-boards';
export const NC_BOE_RECIPE_ID = 'nc-sbe-county-boards';
export const NC_BOE_URL = 'https://vt.ncsbe.gov/BOEInfo/';
export const NC_BOE_HOST = 'vt.ncsbe.gov';
/** The script variable the server sets to the counties' array. */
export const NC_BOE_VARIABLE = 'window.boeinfoCountyData';

/** One county board as the page carries it; fields beyond these are kept as they are. */
export const NcCountyBoardSchema = z.looseObject({
  ID: z.int().min(1),
  Name: z.string().min(1),
  OfficeName: z.string().min(1),
  WebsiteAddr: z.string(),
});
export const NcCountyBoardsSchema = z.array(NcCountyBoardSchema).min(1);
export type NcCountyBoard = z.infer<typeof NcCountyBoardSchema>;

/**
 * The JSON text of the array assigned to `variable` in `html`: from its `[` to the matching `]`,
 * strings and escapes respected. Null when the page has no such assignment or the array does not
 * close.
 */
export function embeddedArrayText(html: string, variable: string): string | null {
  const at = html.indexOf(variable);
  if (at === -1) {
    return null;
  }
  const assign = /^\s*=\s*\[/u.exec(html.slice(at + variable.length));
  if (assign === null) {
    return null;
  }
  const start = at + variable.length + assign[0].length - 1;
  let depth = 0;
  let inString = false;
  for (let i = start; i < html.length; i++) {
    const char = html[i];
    if (inString) {
      if (char === '\\') {
        i++;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '[' || char === '{') {
      depth++;
    } else if (char === ']' || char === '}') {
      depth--;
      if (depth === 0) {
        return html.slice(start, i + 1);
      }
    }
  }
  return null;
}

/** The county boards the page carries, or why they could not be read. */
export function readCountyBoards(
  html: string,
):
  | { readonly kind: 'ok'; readonly boards: readonly NcCountyBoard[] }
  | { readonly kind: 'format'; readonly reason: string } {
  const text = embeddedArrayText(html, NC_BOE_VARIABLE);
  if (text === null) {
    return { kind: 'format', reason: 'no_county_data' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: 'format', reason: 'county_data_not_json' };
  }
  const boards = NcCountyBoardsSchema.safeParse(parsed);
  return boards.success
    ? { kind: 'ok', boards: boards.data }
    : { kind: 'format', reason: 'county_data_shape' };
}

function notRead(answer: Exclude<InMemoryAnswer, { kind: 'read' }>): CollectOutcome {
  switch (answer.kind) {
    case 'challenge':
      return { result: 'challenge', host: NC_BOE_HOST, marker: answer.marker ?? null };
    case 'disallowed':
      return { result: 'disallowed', reason: answer.reason };
    case 'error':
      return { result: 'error', reason: answer.reason };
    case 'not_modified':
      return { result: 'unchanged', files: [], rows: null };
  }
}

/** `YYYYMMDDTHHMMSSZ` of the run's start, the stamp of a collected copy. */
export function collectStamp(now: Date): string {
  return `${now.toISOString().slice(0, 19).replaceAll('-', '').replaceAll(':', '')}Z`;
}

/**
 * Reads the page through the fetcher into memory, takes the counties' array out of it, and stores
 * the array as `collected/nc-sbe-county-boards/<stamp>.json` through the untrusted-bytes checks,
 * with its manifest row as the sidecar and in the run's manifest.
 */
export async function runNcCountyBoards(ctx: CollectContext): Promise<CollectOutcome> {
  const { run } = ctx;
  const page = await readInMemory(
    ctx.fetcher,
    { url: NC_BOE_URL, class: 'adapter', method: 'GET', state: 'NC' },
    PAGE_MAX_BYTES,
  );
  if (page.kind !== 'read') {
    return notRead(page);
  }
  const read = readCountyBoards(Buffer.from(page.bytes).toString('utf8'));
  if (read.kind === 'format') {
    run.log.warn('collect.format', { host: NC_BOE_HOST, reason: read.reason });
    return { result: 'error', reason: `format:${read.reason}` };
  }
  const stamp = collectStamp(run.now);
  const stored = await storeUntrusted(run.bucket, run.log, {
    key: bucketKeys.collected(NC_BOE_SOURCE_ID, stamp, 'json'),
    bytes: new Uint8Array(Buffer.from(JSON.stringify(read.boards), 'utf8')),
    contentType: 'application/json',
    host: NC_BOE_HOST,
  });
  if (stored.kind === 'refused') {
    return stored.reason === 'voter_file'
      ? { result: 'disallowed', reason: 'voter_file' }
      : { result: 'error', reason: stored.reason };
  }
  const fetchedAt = run.now.toISOString();
  const row: BrowserManifestRow = {
    source_id: NC_BOE_SOURCE_ID,
    url: NC_BOE_URL,
    final_url: page.finalUrl,
    fetched_at: fetchedAt,
    via: 'http',
    user_agent: ctx.fetcher.userAgent,
    status: page.status,
    sha256: stored.sha256,
    bytes: stored.bytes,
    content_type: stored.contentType,
    key: stored.key,
    capture: null,
    run_id: run.runId,
  };
  await run.bucket.putJson(
    bucketKeys.collectedMeta(NC_BOE_SOURCE_ID, stamp),
    row,
    BrowserManifestRowSchema,
  );
  ctx.manifest.add(row);
  return {
    result: 'saved',
    files: [
      {
        key: stored.key,
        sha256: stored.sha256,
        bytes: stored.bytes,
        contentType: stored.contentType,
        url: NC_BOE_URL,
        finalUrl: page.finalUrl,
        fetchedAt,
        via: 'http',
        capture: null,
      },
    ],
    rows: read.boards.length,
  };
}

/** The collect recipe of North Carolina's county boards: one plain read, a JSON copy to collected/. */
export const ncSbeCountyBoards: CollectRecipe = {
  id: NC_BOE_RECIPE_ID,
  sourceId: NC_BOE_SOURCE_ID,
  state: 'NC',
  kind: 'json',
  hosts: [NC_BOE_HOST],
  sink: 'collected',
  run: runNcCountyBoards,
};
