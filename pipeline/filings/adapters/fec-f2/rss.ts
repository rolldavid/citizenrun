// The Statements of Candidacy (Form 2) in the FEC's e-filing RSS feed (12b `fec-rss`), the last
// seven days. The RSS page (https://efilingapps.fec.gov/rss/display?input, read 2026-12-07) offers
// predefined feeds for ALL, M, Q, F3P, F3 and F3X only; Form 2 is a choice of the custom feed, a
// form post with a page token and no documented URL. The ALL feed is therefore read and its
// items filtered to the Form 2 codes, F2N (new) and F2A (amended). A Form 2's filer id is the
// candidate's id.
import type { RunContext } from '../../../lib/runner.ts';
import { parseFilingsFeed } from '../../../sources/fec/rss.ts';
import { FilingFetchError } from '../../types.ts';

/** The predefined feed type read (verified on the RSS page: no predefined Form 2 feed exists). */
export const F2_FEED_TYPE = 'ALL';

/** The feed's URL. */
export const F2_FEED_URL = `https://efilingapps.fec.gov/rss/generate?preDefinedFilingType=${F2_FEED_TYPE}`;

/** The feed's form codes of a Statement of Candidacy: new and amended. */
export const F2_FORM_CODES: ReadonlySet<string> = new Set(['F2N', 'F2A']);

const HOUSE_OR_SENATE = /^[HS][A-Z0-9]{8}$/u;

/** One Form 2 of a House or Senate candidate in the feed. */
export type F2FeedItem = {
  readonly candidateId: string;
  readonly fileNumber: number;
  readonly formType: string;
  readonly filedOn: string | null;
};

/** Pure: the feed's Forms 2 of House and Senate candidates, one per file number, in file-number order. */
export function f2Items(xml: string): F2FeedItem[] {
  const byNumber = new Map<number, F2FeedItem>();
  for (const filing of parseFilingsFeed(xml).filings) {
    const formType = filing.formType.trim().toUpperCase();
    if (
      !F2_FORM_CODES.has(formType) ||
      !HOUSE_OR_SENATE.test(filing.committeeId) ||
      byNumber.has(filing.fileNumber)
    ) {
      continue;
    }
    byNumber.set(filing.fileNumber, {
      candidateId: filing.committeeId,
      fileNumber: filing.fileNumber,
      formType,
      filedOn: filing.filedOn,
    });
  }
  return [...byNumber.values()].sort((a, b) => a.fileNumber - b.fileNumber);
}

/** Reads the feed once (class `api`); a refusal or a body that is not the feed fails the fetch. */
export async function readF2Feed(run: RunContext): Promise<F2FeedItem[]> {
  const result = await run.fetcher.fetch({ url: F2_FEED_URL, class: 'api' });
  if (result.kind === 'disallowed') {
    throw new FilingFetchError('disallowed');
  }
  if (result.kind === 'challenge') {
    throw new FilingFetchError('challenge');
  }
  if (result.kind !== 'ok') {
    throw new FilingFetchError('fetch_failed');
  }
  const bytes = await run.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new FilingFetchError('fetch_failed', 'the feed is not in the cache');
  }
  const xml = Buffer.from(bytes).toString('utf8');
  if (!xml.includes('<rss')) {
    throw new FilingFetchError('fetch_failed', 'the body is not the feed');
  }
  return f2Items(xml);
}
