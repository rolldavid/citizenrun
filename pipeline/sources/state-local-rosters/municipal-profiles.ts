import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

export type LeagueTarget = { city: string; county: string; place: string; kind?: 'city' | 'town' };
const reject =
  /\b(?:interim|acting|former|elect|deputy|assistant|vacan\w*|pending|tbd|appointed|appointment|resigned|open|mayor|city|council|clerk|office|contact|email|address|phone|fax|manager|deceased|retired|unknown|none|unfilled|term|candidate|street|road|box|board|county)\b/i;

export function mayorName(name: string) {
  const holder = holderName(name);
  return holder && holder.full === name && !hasUnsafeComma(name, holder) && !reject.test(name)
    ? holder
    : null;
}
export async function municipalPage(
  state: 'IA' | 'SC',
  profile: boolean,
  ctx: RunContext,
  directory: string,
  url: string,
): Promise<string | DirectoryRead | null> {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state,
      transientStream: true,
      maxBytes: 1_500_000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (
    result.kind === 'error' &&
    (result.status === 401 || result.status === 403 || result.status === 429)
  )
    return { kind: 'refused', directory, url, status: result.status };
  if (
    profile &&
    result.kind === 'error' &&
    (result.status === 404 ||
      result.status === 410 ||
      result.reason === 'network' ||
      result.reason === 'timeout')
  )
    return null;
  if (result.kind === 'disallowed' && result.reason === 'terms_unread')
    return { kind: 'refused', directory, url, status: null };
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.status !== 200 || result.aborted || result.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  return Buffer.concat(chunks).toString('utf8');
}

export async function municipalProfiles(
  ctx: RunContext,
  state: 'IA' | 'SC',
  directory: string,
  profiles: readonly { target: LeagueTarget; url: string }[],
  parse: (
    html: string,
    t: LeagueTarget,
    url: string,
    day: string,
  ) => DirectoryRow | readonly DirectoryRow[] | null,
  pages: number,
  index: string,
  expired: () => boolean = () => false,
): Promise<DirectoryRead> {
  const format = { kind: 'format', directory, url: index } as const;
  const rows: DirectoryRow[] = [],
    failed: string[] = [];
  let consecutive = 0;
  let parsedProfiles = 0;
  for (const { target, url } of profiles) {
    if (expired()) return { kind: 'deferred', directory };
    const body = await municipalPage(state, true, ctx, directory, url);
    if (typeof body !== 'string') {
      if (body) return body;
      if (++consecutive >= 3) return { kind: 'fetch_error', directory, url };
      failed.push(url);
      continue;
    }
    consecutive = 0;
    const parsed = parse(body, target, url, ctx.today);
    const items: readonly DirectoryRow[] =
      parsed === null ? [] : Array.isArray(parsed) ? parsed : [parsed as DirectoryRow];
    if (items.length > 0) {
      parsedProfiles++;
      rows.push(...items);
    }
  }
  if (!parsedProfiles || parsedProfiles < profiles.length / 2) return format;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(
      rows,
      pages + profiles.length - failed.length,
      0,
      profiles.length - failed.length - parsedProfiles,
    ),
    failed,
    refused: [],
    unreadLines: [],
  };
}
