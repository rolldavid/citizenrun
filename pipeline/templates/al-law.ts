// The Alabama Legislature publishes Code of Alabama sections at
// https://alaleg.gov/code-of-alabama?section=<id> (and redirects the older
// alison.legislature.state.al.us host there). The HTML shell loads section text
// from the Legislature's public GraphQL endpoint; this reader queries that
// endpoint directly, retries once on transient empty or server failures, and
// extracts the plain text of the current section.
import { z } from 'zod';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { FetchRequest, FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';

export const AL_GRAPHQL_URL = 'https://alaleg.gov/graphql';
export const AL_GRAPHQL_MAX_ATTEMPTS = 2;

const AL_CODE_HOSTS: ReadonlySet<string> = new Set([
  'alison.legislature.state.al.us',
  'alaleg.gov',
]);

const SECTION_ID = /^[0-9]+[A-Za-z]?-[0-9]+[A-Za-z]?-[0-9]+[A-Za-z]?(?:\.[0-9A-Za-z]+)?$/u;

const SECTION_QUERY = `query codeOfAlabamaSection($displayId: String!) {
  codesOfAlabama(where: { type: { eq: Section }, displayId: { eq: $displayId } }) {
    data {
      displayId
      title
      content
      history
    }
  }
}`;

const SectionResponseSchema = z.object({
  data: z.object({
    codesOfAlabama: z.object({
      data: z.array(
        z.object({
          displayId: z.string(),
          title: z.string().nullish(),
          content: z.string().nullish(),
          history: z.string().nullish(),
        }),
      ),
    }),
  }),
});

export type AlabamaSectionText =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'none'; readonly reason: 'fetch_error' | 'unsupported_type' };

export type AlabamaSectionFetch = {
  readonly result: FetchResult;
  readonly page: AlabamaSectionText | null;
};

/** The Code of Alabama section identifier for a cited code page URL, or null. */
export function alabamaCodeSection(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (!AL_CODE_HOSTS.has(url.hostname.toLowerCase())) return null;
  if (url.pathname !== '/code-of-alabama') return null;
  const section = url.searchParams.get('section')?.trim() ?? '';
  if (!SECTION_ID.test(section)) return null;
  return section;
}

/** The public GraphQL request for one Code of Alabama section. */
export function alabamaSectionRequest(section: string, state: string | null): FetchRequest {
  const payload = JSON.stringify({
    query: SECTION_QUERY,
    variables: { displayId: section },
  });
  return {
    url: AL_GRAPHQL_URL,
    class: 'api',
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-requested-with': 'XMLHttpRequest',
    },
    body: new TextEncoder().encode(payload),
    followRedirect: () => false,
    ...(state === null ? {} : { state }),
  };
}

/** Extracts plain text for `section` from a GraphQL JSON response body. */
export function extractAlabamaSectionText(
  section: string,
  body: Uint8Array,
  contentType: string | null,
): AlabamaSectionText {
  const media = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (media !== 'application/json') {
    return { kind: 'none', reason: 'unsupported_type' };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as unknown;
  } catch {
    return { kind: 'none', reason: 'fetch_error' };
  }
  const parsed = SectionResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return { kind: 'none', reason: 'fetch_error' };
  }
  const matching = parsed.data.data.codesOfAlabama.data.filter((row) => row.displayId === section);
  if (matching.length === 0) {
    return { kind: 'none', reason: 'fetch_error' };
  }
  const hasBody = matching.some(
    (row) => (row.content ?? '').trim().length > 0 || (row.title ?? '').trim().length > 0,
  );
  if (!hasBody) {
    return { kind: 'none', reason: 'fetch_error' };
  }
  const html = matching
    .flatMap((row) => [row.title ?? '', row.content ?? '', row.history ?? ''])
    .filter((part) => part.trim().length > 0)
    .join('\n');
  const text = extractHtmlText(html);
  if (text.length === 0) {
    return { kind: 'none', reason: 'fetch_error' };
  }
  return { kind: 'text', text };
}

function isRetryableOutcome(result: FetchResult, page: AlabamaSectionText | null): boolean {
  if (result.kind === 'error') {
    if (result.reason === 'network' || result.reason === 'timeout') {
      return true;
    }
    return result.reason === 'http_status' && result.status !== null && result.status >= 500;
  }
  return result.kind === 'ok' && page?.kind === 'none' && page.reason === 'fetch_error';
}

/**
 * Fetches one Code of Alabama section via the Legislature's public GraphQL endpoint.
 * Retries once on transient server, network, or empty/incomplete payload responses;
 * never retries refusals, challenges, or unsupported content types.
 */
export async function fetchAlabamaSection(
  ctx: RunContext,
  section: string,
  state: string | null,
): Promise<AlabamaSectionFetch> {
  const request = alabamaSectionRequest(section, state);
  let lastResult: FetchResult = { kind: 'error', status: null, reason: 'network' };
  let lastPage: AlabamaSectionText | null = null;
  for (let attempt = 1; attempt <= AL_GRAPHQL_MAX_ATTEMPTS; attempt += 1) {
    let result: FetchResult;
    try {
      result = await ctx.fetcher.fetch(request);
    } catch (error) {
      if (!(error instanceof ForbiddenHostError)) {
        throw error;
      }
      return { result: { kind: 'disallowed', reason: 'blocked_host' }, page: null };
    }
    let page: AlabamaSectionText | null = null;
    if (result.kind === 'ok') {
      if (result.status !== 200 || result.finalUrl !== AL_GRAPHQL_URL || result.via === 'browser') {
        page = { kind: 'none', reason: 'fetch_error' };
      } else {
        const body = await ctx.bucket.getBytes(result.cacheKey);
        page =
          body === null
            ? { kind: 'none', reason: 'fetch_error' }
            : extractAlabamaSectionText(section, body, result.contentType);
      }
    }
    if (page?.kind === 'text') {
      return { result, page };
    }
    lastResult = result;
    lastPage = page;
    if (attempt >= AL_GRAPHQL_MAX_ATTEMPTS || !isRetryableOutcome(result, page)) {
      break;
    }
  }
  return { result: lastResult, page: lastPage };
}
