// The campaign links of one state before they are checked and written (PIPE-campaign-links): the
// shape every source gives, and source 2, the websites that candidate lists and finance
// registrations publish, read from each source's last `full` snapshot through its adapter's
// `links.ts`.
import type { CampaignLinkKind, CampaignLinkSourceKind } from '@citizenrun/shared';
import { vaLinks } from '../filings/adapters/va-elections/links.ts';
import { loadParseContext } from '../filings/context.ts';
import type { LinkSource } from '../filings/links.ts';
import { readRawBody } from '../filings/raw-snapshot.ts';
import { readSourceSnapshot } from '../filings/state-files.ts';
import { FilingFormatError } from '../filings/types.ts';
import { BucketMissingError } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';

/** One link as a source gave it. */
export type GatheredLink = {
  /** A person source key, or `filing:<filing key>`. */
  readonly subjectKey: string;
  readonly kind: CampaignLinkKind;
  readonly url: string;
  readonly sourceKind: CampaignLinkSourceKind;
  /** The filing, list or page the URL was read on. */
  readonly sourceUrl: string;
  /** The text the URL was read from: the cell as filed, or the anchor's text. */
  readonly quote: string | null;
  /** When the source was read. */
  readonly checkedAt: string;
};

/** The order of T-campaign_links source kinds: of two sources for one link, the first is kept. */
export const SOURCE_KIND_ORDER: readonly CampaignLinkSourceKind[] = [
  'fec_form1',
  'state_list',
  'state_finance',
  'campaign_site',
];

/** Every adapter whose source publishes a campaign website column. */
export const LINK_SOURCES: readonly LinkSource[] = [vaLinks];

export type StateListCounts = { sources: number; links: number; refused: number; errors: number };

/**
 * The websites of the state's list and registration sources, from the raw body of each source's
 * last `full` snapshot (the body the filings stage parsed). A source with no snapshot, or whose
 * body is gone or no longer parses, gives none.
 */
export async function stateListLinks(
  ctx: RunContext,
  state: string,
  sources: readonly LinkSource[] = LINK_SOURCES,
): Promise<{ links: GatheredLink[]; counts: StateListCounts }> {
  const counts: StateListCounts = { sources: 0, links: 0, refused: 0, errors: 0 };
  const links: GatheredLink[] = [];
  const ofState = sources.filter((source) => source.state === state);
  if (ofState.length === 0) {
    return { links, counts };
  }
  const parse = await loadParseContext(ctx, state, ctx.today);
  for (const source of ofState) {
    const snapshot = await readSourceSnapshot(ctx.bucket, state, source.source);
    if (snapshot === null) {
      continue;
    }
    let raw: Uint8Array;
    try {
      raw = await readRawBody(ctx.bucket, snapshot.raw_key);
    } catch (error) {
      if (error instanceof BucketMissingError) {
        continue;
      }
      throw error;
    }
    let result;
    try {
      result = source.parseLinks(raw, parse);
    } catch (error) {
      if (error instanceof FilingFormatError) {
        counts.errors += 1;
        continue;
      }
      throw error;
    }
    counts.sources += 1;
    counts.refused += result.refused;
    counts.errors += result.errors;
    for (const link of result.links) {
      counts.links += 1;
      links.push({
        subjectKey: `filing:${link.filing_key}`,
        kind: 'website',
        url: link.url,
        sourceKind: source.sourceKind,
        sourceUrl: link.source_url,
        quote: link.quote,
        checkedAt: snapshot.fetched_at,
      });
    }
  }
  return { links, counts };
}
