import type { ItemFocus } from '@/features/record';
import { searchParamOf } from '@/lib/navigation';

import { CYCLE_MAX, CYCLE_MIN } from './constants';
import { parseCommitteesParam } from './funding-section.build';

type Param = string | readonly string[] | undefined;

const EVEN_YEAR = /^\d{4}$/;
const NONE_LINES: readonly string[] = ['ie_none', 'no_committee_money'];

/** `?cycle=` as E-FND-01 would accept it (an even year from 2000 to 2100), else null. */
export function cycleParam(value: Param): number | null {
  const text = searchParamOf(value);
  if (text === null || !EVEN_YEAR.test(text)) {
    return null;
  }
  const cycle = Number(text);
  return cycle >= CYCLE_MIN && cycle <= CYCLE_MAX && cycle % 2 === 0 ? cycle : null;
}

/** `?committees=` as the section filters by it: the `fec:` keys it holds, or null. */
export function committeesParam(value: Param): readonly string[] | null {
  return parseCommitteesParam(searchParamOf(value) ?? undefined);
}

/**
 * Where SCR-c-slug-funding lands: the first present of `row`, `link` and `none` (only the two
 * "none" lines), then the committees a topic line named. Values arrive percent-decoded from the
 * router; nothing else is parsed.
 */
export function personFundingFocus(params: {
  row?: Param;
  link?: Param;
  none?: Param;
  committees?: Param;
}): ItemFocus {
  const row = searchParamOf(params.row);
  if (row !== null) return { param: 'row', value: row };
  const link = searchParamOf(params.link);
  if (link !== null) return { param: 'link', value: link };
  const none = searchParamOf(params.none);
  if (none !== null && NONE_LINES.includes(none)) return { param: 'none', value: none };
  const committees = committeesParam(params.committees);
  if (committees !== null) return { param: 'committees', value: committees.join(',') };
  return null;
}

/** Where SCR-committees-id lands: a fact by its key, or the committee's platform status. */
export function committeeFocus(params: { fact?: Param; platform?: Param }): ItemFocus {
  const fact = searchParamOf(params.fact);
  if (fact !== null) return { param: 'fact', value: fact };
  return searchParamOf(params.platform) === '1' ? { param: 'platform', value: '1' } : null;
}
