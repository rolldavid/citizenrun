import type { DeadlineModel } from './deadline.ts';
import type { HeadlineModel } from './headline-parts.ts';
import type { PosterModel } from './poster-parts.ts';
import type { RunAgainstModel } from './run-against.ts';

// CARD-feed-canvases: which template's model a page holds, told from the model's own keys, so the
// one component that draws a page needs no cast.

/** Any model a page of a feed item holds. */
export type PageModel = RunAgainstModel | PosterModel | DeadlineModel | HeadlineModel;

export function isRunAgainstModel(model: PageModel): model is RunAgainstModel {
  return 'top' in model && 'big' in model;
}

export function isPosterModel(model: PageModel): model is PosterModel {
  return 'statement' in model && 'districtName' in model;
}

export function isDeadlineModel(model: PageModel): model is DeadlineModel {
  return 'days' in model && 'closes' in model;
}

export function isHeadlineModel(model: PageModel): model is HeadlineModel {
  return 'middle' in model && 'bottom' in model;
}
