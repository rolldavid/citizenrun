// The landing page's data (E-WEB-05, D-537): the offices of `GET /v1/landing` (E-EXP-07), the featured
// one first, with the default preview's image, cached one hour per app (plan choice 39). Office cards
// only, never a post. When the offices cannot be read, the page still opens: with the last sample, or
// with none.
import { impactLevel } from '@citizenrun/shared';
import type { OfficeSummary, PageImage } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import { errorClassOf } from '../../lib/process-errors.ts';
import { civicReadContextOf, loadOfficeSummaries } from '../../services/civic/loaders.ts';
import {
  LANDING_FIRST_RETRY_MS,
  LANDING_OFFICES_KEEP_MS,
  landingOfficeIds,
} from '../../services/explore/landing.ts';
import { previewImageMeta } from '../og.ts';
import { pageContextOf } from './context.ts';

/** How long after a failed read the offices are read again, so a slow database is not asked on every visit. */
export const LANDING_RETRY_MS = 60_000;

/** The landing page's sample and image. */
export type LandingSample = { offices: OfficeSummary[]; image: PageImage };

/** The cached sample of one app. */
export type LandingSource = {
  get(now: Date): Promise<LandingSample>;
  /** Reads the sample over `own`'s connection and keeps it, as `get` does. */
  fill(own: Deps, now: Date): Promise<void>;
};

type Entry = {
  staleAt: number;
  sample: Promise<{ staleAt: number; sample: LandingSample }>;
};

// One source per deps object, so each app, and each test app, has its own cache.
const sources = new WeakMap<Deps, LandingSource>();

/** How many of its first facts beside the pay an office has: the hours, the impact, the votes. */
function knownParts(office: OfficeSummary): number {
  const { headlineIssueId, hoursPerWeek, impact, impactIssueId, votesToWin } = office;
  // Any other score is about several issues and is not said of one.
  const isOnMainIssue = headlineIssueId !== null && impactIssueId === headlineIssueId;
  const level = isOnMainIssue ? impactLevel(impact) : null;
  return [hoursPerWeek, level, votesToWin].filter((part) => part !== null).length;
}

/** The offices with the most completely known one first, the earliest of equals; the others keep their order. */
export function featuredFirst(offices: readonly OfficeSummary[]): OfficeSummary[] {
  const [first, ...rest] = offices;
  if (first === undefined) return [];
  const featured = rest.reduce(
    (best, next) => (knownParts(next) > knownParts(best) ? next : best),
    first,
  );
  return [featured, ...offices.filter((office) => office !== featured)];
}

async function officesOf(deps: Deps, ids: readonly string[], now: Date): Promise<OfficeSummary[]> {
  const summaries = await loadOfficeSummaries(deps.db, {
    ids,
    viewerId: null,
    now,
    ctx: civicReadContextOf(deps),
  });
  // The loader answers a map: the list keeps the ids' order, and an id it left out is dropped.
  return featuredFirst(
    ids.flatMap((id) => {
      const summary = summaries.get(id);
      return summary === undefined ? [] : [summary];
    }),
  );
}

async function landingImage(deps: Deps, env: ApiEnv, now: Date): Promise<PageImage> {
  const preview = await previewImageMeta(deps, { type: 'default', id: null, now });
  if (preview === null) {
    throw new Error('The default preview is always served.');
  }
  return { hash: preview.hash, alt: pageContextOf(env).t('cards:preview.defaultTitle') };
}

/**
 * The landing sample of an app: reused until its offices are chosen again, an hour after they were; two
 * requests that miss together share one build. When the offices cannot be read, the last ones read are
 * served and they are read again after a minute; before a first read that worked there are none, and
 * they are read again after a few seconds.
 */
export function landingSource(deps: Deps, env: ApiEnv): LandingSource {
  const existing = sources.get(deps);
  if (existing !== undefined) {
    return existing;
  }
  let entry: Entry | null = null;
  let lastOffices: OfficeSummary[] | null = null;
  const build = async (
    from: Deps,
    now: Date,
  ): Promise<{ staleAt: number; sample: LandingSample }> => {
    const image = await landingImage(from, env, now);
    const { value: ids, known, staleAt } = await landingOfficeIds(deps, now);
    if (!known) {
      return { staleAt, sample: { offices: lastOffices ?? [], image } };
    }
    try {
      const offices = await officesOf(from, ids, now);
      lastOffices = offices;
      return { staleAt, sample: { offices, image } };
    } catch (error) {
      deps.logger.warn('web.landing_offices_failed', {
        errorClass: errorClassOf(error),
        served: lastOffices?.length ?? 0,
      });
      return {
        staleAt:
          deps.clock.now().getTime() +
          (lastOffices === null ? LANDING_FIRST_RETRY_MS : LANDING_RETRY_MS),
        sample: { offices: lastOffices ?? [], image },
      };
    }
  };
  const keep = (from: Deps, now: Date): Entry => {
    const built: Entry = {
      staleAt: now.getTime() + LANDING_OFFICES_KEEP_MS,
      sample: build(from, now),
    };
    entry = built;
    built.sample.then(
      ({ staleAt }) => {
        built.staleAt = staleAt;
      },
      () => {
        if (entry === built) {
          entry = null;
        }
      },
    );
    return built;
  };
  const source: LandingSource = {
    get(now) {
      const { sample } = entry === null || now.getTime() >= entry.staleAt ? keep(deps, now) : entry;
      return sample.then((built) => built.sample);
    },
    async fill(own, now) {
      await keep(own, now).sample;
    },
  };
  sources.set(deps, source);
  return source;
}
