// Ohio: the Secretary of State's County Boards of Elections Directory. The Secretary publishes no list
// of local officeholders; the directory gives each county's board of elections with the link to the
// board's own site, which is what is read here (the page to find the board's members and director
// on, for the governing-body discovery). Its street addresses, office hours, phones, faxes and email
// links are dropped at parse (D-084). The Secretary's host answers an automated request with a
// challenge, so when the live page is refused the reader takes the Internet Archive's latest capture
// of it (the mirror path of the fetch recipes): its rows cite the capture and carry its date as
// `asOf`. The Secretary's terms could not be read for the same reason.
import { gunzipSync } from 'node:zlib';
import { WAYBACK_AVAILABLE_URL, captureFromAvailable } from '../../lib/fetch/recipes/wayback.ts';
import type { FetchClass } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { load } from 'cheerio';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchedBody } from './types.ts';

export const OH_DIRECTORY_PAGE =
  'https://www.ohiosos.gov/elections/elections-officials/county-boards-of-elections-directory/';

export const OH_SOS_BOARDS: DirectorySource = {
  key: 'oh-sos-county-boards-of-elections',
  state: 'OH',
  name: 'County Boards of Elections Directory',
  publisher: 'Ohio Secretary of State',
  url: OH_DIRECTORY_PAGE,
  hosts: ['www.ohiosos.gov', 'archive.org', 'web.archive.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-14' },
  fields: ['officeTitle', 'officePage', 'asOf'],
  notes:
    "Each county board of elections with the link to its own site; the page names no officeholder. The host challenges automated requests, so the Internet Archive's capture is read in its place and its terms were not read.",
};

const PAGE_MAX_BYTES = 3_000_000;
const INDEX_MAX_BYTES = 1_000_000;

/** A capture read in place of a refused live page. */
export type MirrorCapture = { readonly url: string; readonly capturedAt: string };

/** A body read live or, when the live host refused it, from the Internet Archive's latest capture. */
export type MirroredBody = { readonly body: FetchedBody; readonly capture: MirrorCapture | null };

const GZIP = [0x1f, 0x8b] as const;

/** A capture stored gzip-encoded without a Content-Encoding header, decoded. */
function decoded(bytes: Uint8Array, maxBytes: number): Uint8Array | null {
  if (bytes[0] !== GZIP[0] || bytes[1] !== GZIP[1]) return bytes;
  try {
    return new Uint8Array(gunzipSync(bytes, { maxOutputLength: maxBytes }));
  } catch {
    return null;
  }
}

/**
 * Fetches `url`; when the host refuses it (a challenge or a 403), asks the archive's availability
 * index for the latest capture and fetches the capture's raw bytes. Any failure on the archive keeps
 * the live refusal, so the URL still goes to the owner's local fetch.
 */
export async function fetchOrMirror(
  ctx: RunContext,
  url: string,
  opts: { readonly class: FetchClass; readonly maxBytes: number; readonly state: string },
): Promise<MirroredBody> {
  const live = await fetchBody(ctx, url, opts);
  if (live.kind !== 'refused') return { body: live, capture: null };
  const index = await fetchBody(
    ctx,
    `${WAYBACK_AVAILABLE_URL}?${new URLSearchParams({ url }).toString()}`,
    { class: 'api', maxBytes: INDEX_MAX_BYTES, state: opts.state },
  );
  if (index.kind !== 'ok') return { body: live, capture: null };
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(index.bytes).toString('utf8')) as unknown;
  } catch {
    return { body: live, capture: null };
  }
  const capture = captureFromAvailable(json, url);
  if (capture === null) return { body: live, capture: null };
  const copy = await fetchBody(ctx, capture.captureUrl, opts);
  if (copy.kind !== 'ok') return { body: live, capture: null };
  const bytes = decoded(copy.bytes, opts.maxBytes);
  if (bytes === null) return { body: live, capture: null };
  return {
    body: { ...copy, bytes },
    capture: { url: capture.captureUrl, capturedAt: capture.capturedAt },
  };
}

/** The directory: one row per county board with the link to its own site. */
export function parseBoardsDirectory(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly asOf: string | null },
): { rows: DirectoryRow[]; unread: string[] } {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  $('li.list-item-blocks__item').each((_, li) => {
    const title = words($(li).find('.list-item-blocks-grid__title').first().text());
    const county = /^(.+?) County$/u.exec(title)?.[1];
    if (county === undefined) return;
    const label = $(li)
      .find('strong')
      .filter((__, strong) => /^Website:?$/u.test(words($(strong).text())))
      .first();
    const link = label.nextAll('a[href]').first();
    const officePage = officialUrl(link.attr('href'));
    if (officePage === null) {
      unread.push(title);
      return;
    }
    rows.push(
      directoryRow({
        directory: OH_SOS_BOARDS.key,
        unit: { state: 'OH', name: county, kind: 'county', county: null },
        officeTitle: 'Board of Elections',
        officePage,
        sourceUrl: source.sourceUrl,
        quote: `${title} Website: ${words(link.text())}`,
        readOn: source.readOn,
        asOf: source.asOf,
      }),
    );
  });
  return { rows, unread };
}

/** Reads the directory through the fetcher, or its latest capture when the host refuses. */
export async function readOhioBoards(ctx: RunContext): Promise<DirectoryRead> {
  const key = OH_SOS_BOARDS.key;
  const { body, capture } = await fetchOrMirror(ctx, OH_DIRECTORY_PAGE, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'OH',
  });
  if (body.kind !== 'ok') return readFailure(key, body);
  const parsed = parseBoardsDirectory(Buffer.from(body.bytes).toString('utf8'), {
    sourceUrl: capture?.url ?? body.finalUrl,
    readOn: ctx.today,
    asOf: capture === null ? null : capture.capturedAt.slice(0, 10),
  });
  if (parsed.rows.length === 0) return { kind: 'not_found', directory: key, url: body.finalUrl };
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
