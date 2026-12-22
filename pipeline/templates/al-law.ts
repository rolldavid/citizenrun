// The Alabama Legislature publishes Code of Alabama sections at
// https://alaleg.gov/code-of-alabama?section=<id> (and redirects the older
// alison.legislature.state.al.us host there). The HTML shell loads section text
// from the Legislature's public GraphQL endpoint; this reader requests that
// section directly and extracts the text of the current version.
import { z } from 'zod';
import { extractHtmlText } from '../crawlers/text-html.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';

export const AL_GRAPHQL_URL = 'https://alaleg.gov/graphql';

const AL_CODE_HOSTS: ReadonlySet<string> = new Set([
  'alison.legislature.state.al.us',
  'alaleg.gov',
]);

const SECTION_ID = /^[0-9]+[A-Za-z]?-[0-9]+[A-Za-z]?-[0-9]+(?:\.[0-9A-Za-z]+)?$/u;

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
):
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'none'; readonly reason: 'fetch_error' | 'unsupported_type' } {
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
