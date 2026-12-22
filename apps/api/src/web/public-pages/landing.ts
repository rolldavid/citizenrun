// The landing page's data (E-WEB-05, D-537): a sample of 12 offices, the best scored office
// of each state and then the 12 best of those, with the default preview's image, cached one hour per
// app (plan choice 39). Office cards only, never a post.
import type { OfficeSummary, PageImage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import { civicReadContextOf, loadOfficeSummaries } from '../../services/civic/loaders.ts';
import { previewImageMeta } from '../og.ts';
import { pageContextOf } from './context.ts';

/** How long one sample is served before it is built again (plan choice 39). */
export const LANDING_CACHE_MS = 3_600_000;
const SAMPLE_SIZE = 12;

/** The landing page's sample and image. */
export type LandingSample = { offices: OfficeSummary[]; image: PageImage };

/** The cached sample of one app. */
export type LandingSource = { get(now: Date): Promise<LandingSample> };

type Entry = { builtAt: number; sample: Promise<LandingSample> };

// One source per deps object, so each app, and each test app, has its own cache.
const sources = new WeakMap<Deps, LandingSource>();

/** The ids of the sample, best first: one office per state (02 section 5.3's lateral form). */
async function sampleIds(deps: Deps): Promise<string[]> {
  // index: offices_state_rank
  const rows = await deps.db.execute<{ id: string }>(
    sql`select t.id
        from state_rules s
        cross join lateral (
          select o.id, o.rank_base from offices o
          where o.state = s.state and o.retired_at is null and not o.placeholder
          order by o.rank_base desc nulls last, o.id
          limit 1
        ) t
        order by t.rank_base desc nulls last, t.id
        limit ${SAMPLE_SIZE}`,
    'objects',
  );
  return rows.map((row) => row.id);
}

async function buildSample(deps: Deps, env: ApiEnv, now: Date): Promise<LandingSample> {
  const ids = await sampleIds(deps);
  const summaries = await loadOfficeSummaries(deps.db, {
    ids,
    viewerId: null,
    now,
    ctx: civicReadContextOf(deps),
  });
  // The loader answers a map: the list keeps the query's order, and an id it left out is dropped.
  const offices = ids.flatMap((id) => {
    const summary = summaries.get(id);
    return summary === undefined ? [] : [summary];
  });
  const preview = await previewImageMeta(deps, { type: 'default', id: null, now });
  if (preview === null) {
    throw new Error('The default preview is always served.');
  }
  return {
    offices,
    image: { hash: preview.hash, alt: pageContextOf(env).t('cards:preview.defaultTitle') },
  };
}

/**
 * The landing sample of an app: reused while it is younger than one hour and built again after;
 * two requests that miss together share one build. A failed build is not kept.
 */
export function landingSource(deps: Deps, env: ApiEnv): LandingSource {
  const existing = sources.get(deps);
  if (existing !== undefined) {
    return existing;
  }
  let entry: Entry | null = null;
  const source: LandingSource = {
    get(now) {
      const at = now.getTime();
      if (entry === null || at - entry.builtAt >= LANDING_CACHE_MS) {
        const built: Entry = { builtAt: at, sample: buildSample(deps, env, now) };
        entry = built;
        built.sample.catch(() => {
          if (entry === built) {
            entry = null;
          }
        });
      }
      return entry.sample;
    },
  };
  sources.set(deps, source);
  return source;
}
