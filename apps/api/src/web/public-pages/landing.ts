// The landing page's data (E-WEB-05, D-537): a sample of 12 offices, the best scored office
// of each state and then the 12 best of those, with the default preview's image, cached one hour per
// app (plan choice 39). Office cards only, never a post. When the offices cannot be read, the page
// still opens: with the last sample, or with none.
import type { OfficeSummary, PageImage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import { errorClassOf } from '../../lib/process-errors.ts';
import { civicReadContextOf, loadOfficeSummaries } from '../../services/civic/loaders.ts';
import { previewImageMeta } from '../og.ts';
import { pageContextOf } from './context.ts';

/** How long one sample is served before it is built again (plan choice 39). */
export const LANDING_CACHE_MS = 3_600_000;
/** How long after a failed read the offices are read again, so a slow database is not asked on every visit. */
export const LANDING_RETRY_MS = 60_000;
const SAMPLE_SIZE = 12;

/** The landing page's sample and image. */
export type LandingSample = { offices: OfficeSummary[]; image: PageImage };

/** The cached sample of one app. */
export type LandingSource = { get(now: Date): Promise<LandingSample> };

type Entry = { staleAt: number; sample: Promise<LandingSample> };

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

async function sampleOffices(deps: Deps, now: Date): Promise<OfficeSummary[]> {
  const ids = await sampleIds(deps);
  const summaries = await loadOfficeSummaries(deps.db, {
    ids,
    viewerId: null,
    now,
    ctx: civicReadContextOf(deps),
  });
  // The loader answers a map: the list keeps the query's order, and an id it left out is dropped.
  return ids.flatMap((id) => {
    const summary = summaries.get(id);
    return summary === undefined ? [] : [summary];
  });
}

async function landingImage(deps: Deps, env: ApiEnv, now: Date): Promise<PageImage> {
  const preview = await previewImageMeta(deps, { type: 'default', id: null, now });
  if (preview === null) {
    throw new Error('The default preview is always served.');
  }
  return { hash: preview.hash, alt: pageContextOf(env).t('cards:preview.defaultTitle') };
}

/**
 * The landing sample of an app: reused while it is younger than one hour and built again after;
 * two requests that miss together share one build. When the offices cannot be read, the last ones
 * read are served, or none before a first read, and they are read again after a minute.
 */
export function landingSource(deps: Deps, env: ApiEnv): LandingSource {
  const existing = sources.get(deps);
  if (existing !== undefined) {
    return existing;
  }
  let entry: Entry | null = null;
  let lastOffices: OfficeSummary[] = [];
  const build = async (now: Date): Promise<LandingSample> => {
    const image = await landingImage(deps, env, now);
    try {
      lastOffices = await sampleOffices(deps, now);
    } catch (error) {
      deps.logger.warn('web.landing_offices_failed', {
        errorClass: errorClassOf(error),
        served: lastOffices.length,
      });
      if (entry !== null) {
        entry.staleAt = now.getTime() + LANDING_RETRY_MS;
      }
    }
    return { offices: lastOffices, image };
  };
  const source: LandingSource = {
    get(now) {
      const at = now.getTime();
      if (entry === null || at >= entry.staleAt) {
        const built: Entry = { staleAt: at + LANDING_CACHE_MS, sample: build(now) };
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
