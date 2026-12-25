// Official Augusta, Georgia Charter Review Committee PDF copies for the consolidated city-county
// charters of Columbus, Macon-Bibb, and Athens-Clarke. Used as an official fallback route when
// the cited Municode host refuses or challenges automated requests.
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';

export type GaCharterRoute = {
  readonly jurisdiction: string;
  readonly municodeUrl: string;
  readonly pdfUrl: string;
  readonly printedOn: string;
};

export const GA_CHARTER_ROUTES: readonly GaCharterRoute[] = Object.freeze([
  {
    jurisdiction: 'Columbus',
    municodeUrl: 'https://library.municode.com/ga/columbus/codes/code_of_ordinances?nodeId=PTICH',
    pdfUrl: 'https://www.augustaga.gov/DocumentCenter/View/19614',
    printedOn: '2024-07-01',
  },
  {
    jurisdiction: 'Macon-Bibb County',
    municodeUrl:
      'https://library.municode.com/ga/macon-bibb_county/codes/code_of_ordinances?nodeId=PTITHCH',
    pdfUrl: 'https://www.augustaga.gov/DocumentCenter/View/19613',
    printedOn: '2024-06-10',
  },
  {
    jurisdiction: 'Athens-Clarke County',
    municodeUrl:
      'https://library.municode.com/ga/athens-clarke_county/codes/code_of_ordinances?nodeId=PTICH',
    pdfUrl: 'https://www.augustaga.gov/DocumentCenter/View/19616',
    printedOn: '2023-12-21',
  },
]);

const ROUTE_BY_MUNICODE_URL: ReadonlyMap<string, GaCharterRoute> = new Map(
  GA_CHARTER_ROUTES.map((route) => [route.municodeUrl, route]),
);

/** Returns the official Augusta GA charter PDF route for a cited Georgia Municode charter URL. */
export function gaCharterFallbackRoute(rawUrl: string): GaCharterRoute | null {
  const normalized = rawUrl.split('#')[0] ?? rawUrl;
  return ROUTE_BY_MUNICODE_URL.get(normalized) ?? null;
}

/** Fetches the official Augusta GA DocumentCenter PDF copy of a Georgia consolidated charter. */
export async function fetchGaCharterFallback(
  ctx: RunContext,
  route: GaCharterRoute,
  state: string | null,
  maxBytes: number,
): Promise<FetchResult> {
  try {
    return await ctx.fetcher.fetch({
      url: route.pdfUrl,
      class: 'crawl',
      method: 'GET',
      maxBytes,
      ...(state === null ? {} : { state }),
    });
  } catch (error) {
    if (!(error instanceof ForbiddenHostError)) {
      throw error;
    }
    return { kind: 'disallowed', reason: 'blocked_host' };
  }
}
