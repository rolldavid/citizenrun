// Ohio's feature-flag check (D-1005 item 1): one read of the menu answer of the campaign finance
// application. While every flag is off the source is `not_enabled` and the check runs again each
// week; when one turns on, the outcome is `saved` with no file and a parser package follows. The
// menu answer is read into memory and never kept.
import {
  OH_CFS_APP_URL,
  OH_CFS_MENUS_MAX_BYTES,
  OH_CFS_MENUS_URL,
  OH_CFS_STATE,
  ohCfsVerdict,
} from '../../../sources/oh-cfs-flag.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { CollectContext, CollectOutcome, CollectRecipe } from '../../types.ts';
import { endpointTransport, isTransport, outcomeOf, registerModeOf } from './transport.ts';
import type { ModeOf } from './transport.ts';

export const OH_CFS_RECIPE_ID = 'oh-cfs-flag';
export const OH_CFS_SOURCE_ID = 'oh-cfs';

/** The stamp of a collected key: `YYYYMMDDTHHMMSSZ` of the run's start. */
function stamp(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/gu, '')
    .replace(/\.\d{3}Z$/u, 'Z');
}

export async function runOhCfsFlag(ctx: CollectContext, modeOf: ModeOf): Promise<CollectOutcome> {
  const transport = await endpointTransport(ctx, {
    endpoint: OH_CFS_MENUS_URL,
    appPage: OH_CFS_APP_URL,
    state: OH_CFS_STATE,
    modeOf,
  });
  if (!isTransport(transport)) {
    return transport;
  }
  const answer = await transport.call({
    url: OH_CFS_MENUS_URL,
    method: 'GET',
    maxBytes: OH_CFS_MENUS_MAX_BYTES,
    state: OH_CFS_STATE,
    holdKey: bucketKeys.collected(OH_CFS_SOURCE_ID, stamp(ctx.run.now), 'json'),
  });
  if (answer.kind !== 'read') {
    return outcomeOf(answer, OH_CFS_MENUS_URL);
  }
  const verdict = ohCfsVerdict(answer.bytes);
  ctx.run.log.info('oh_cfs.flag', { host: 'campaignfinanceapi.ohiosos.gov', verdict });
  switch (verdict) {
    case 'enabled':
      return { result: 'saved', files: [], rows: null };
    case 'not_enabled':
      return { result: 'not_enabled', reason: 'feature_flag_off' };
    case 'unreadable':
      return { result: 'error', reason: 'no_feature_flag' };
  }
}

export function ohCfsFlagRecipe(modeOf?: ModeOf): CollectRecipe {
  return {
    id: OH_CFS_RECIPE_ID,
    sourceId: OH_CFS_SOURCE_ID,
    state: OH_CFS_STATE,
    kind: 'check',
    hosts: ['campaignfinance.ohiosos.gov', 'campaignfinanceapi.ohiosos.gov'],
    sink: 'collected',
    run: (ctx) => runOhCfsFlag(ctx, modeOf ?? registerModeOf(ctx.run.bucket)),
  };
}
