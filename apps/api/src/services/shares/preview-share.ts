import { feedOpen } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { SharePreview, SharePreviewQuery } from '@citizenrun/shared';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { earlierShare } from './earlier-share.ts';
import { readShare } from './read-share.ts';

/**
 * E-SHR-02 (D-1160): the card as followers would see it, before anything is shared. Nothing is written.
 * Without the feed the card is still drawn, and an earlier share is not told of: it has no page.
 */
export async function previewShare(
  deps: Deps,
  viewer: Viewer | null,
  query: SharePreviewQuery,
): Promise<SharePreview> {
  const now = deps.clock.now();
  const viewerId = viewer?.userId ?? null;
  const read = await readShare(deps, viewerId, query, now);
  if (read === null) {
    throw new ApiError('not_found');
  }
  const flags = flagsOf(deps);
  return {
    // A vote no record names and a figure without its day are refused without being shown.
    shared: read.thing.state === 'gone' ? null : read.thing,
    refusal: read.refusal,
    earlier:
      viewerId === null || read.thing.state === 'gone' || !feedOpen()
        ? null
        : await earlierShare(deps, viewerId, read.thing, now),
    open: (await flags.isOn('shares_open')) && (await flags.isOn('posting_open')),
  };
}
