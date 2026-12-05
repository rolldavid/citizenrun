// L-record-item-url: the stable link of every reportable money item, and its parser. A link is
// parsed as text and never fetched.
import { parseEntityLinkKey, parseFinanceLinkKey, parseMoneyRowKey } from '../funding/keys.ts';
import type { MoneyTargetType } from '../schemas/record.ts';
import { parseFundingNoneKey } from './target-keys.ts';
import type { NoneLine } from './target-keys.ts';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SLUG_MAX = 120;
const FEC_COMMITTEE_ID = /^C\d{8}$/;
const CYCLE_TEXT = /^\d{4}$/;
const CYCLE_MIN = 2000; // L-record-item-url
const CYCLE_MAX = 2100; // L-record-item-url
const NONE_LINES: readonly string[] = ['ie_none', 'no_committee_money'];
const FUNDING_PATH = /^\/c\/([^/]+)\/funding$/;
const COMMITTEE_PATH = /^\/committees\/([^/]+)$/;

function needed(value: string | null, what: string): string {
  if (value === null) {
    throw new RangeError(`this item's link needs its ${what}`);
  }
  return value;
}

/** The path of a money item's page, with the query that names the item. */
export function itemUrl(target: {
  targetType: MoneyTargetType;
  targetKey: string;
  personSlug: string | null;
  committeeFecId: string | null;
}): string {
  const key = encodeURIComponent(target.targetKey);
  switch (target.targetType) {
    case 'money_row':
      return `/c/${needed(target.personSlug, 'person')}/funding?row=${key}`;
    case 'finance_link':
      return `/c/${needed(target.personSlug, 'person')}/funding?link=${key}`;
    case 'funding_none': {
      const parts = parseFundingNoneKey(target.targetKey);
      if (parts === null) {
        throw new RangeError('not a funding none key');
      }
      return `/c/${needed(target.personSlug, 'person')}/funding?none=${encodeURIComponent(parts.line)}&cycle=${String(parts.cycle)}`;
    }
    case 'entity_link':
      return `/committees/${needed(target.committeeFecId, 'committee')}?fact=${key}`;
    case 'entity_platform':
      return `/committees/${needed(target.committeeFecId, 'committee')}?platform=1`;
  }
}

/** What a link names. `targetKey` is null for a "none" line, whose key the service completes from the person. */
export type ParsedItemUrl = {
  targetType: MoneyTargetType;
  targetKey: string | null;
  personSlug: string | null;
  committeeFecId: string | null;
  none: { line: NoneLine; cycle: number } | null;
};

/** The query's names, each present once; null when a name repeats. */
function singleParams(query: URLSearchParams): Map<string, string> | null {
  const params = new Map<string, string>();
  for (const [name, value] of query) {
    if (params.has(name)) {
      return null;
    }
    params.set(name, value);
  }
  return params;
}

function hasExactly(params: Map<string, string>, names: readonly string[]): boolean {
  return params.size === names.length && names.every((name) => params.has(name));
}

function parseCycle(text: string): number | null {
  if (!CYCLE_TEXT.test(text)) {
    return null;
  }
  const cycle = Number(text);
  return cycle >= CYCLE_MIN && cycle <= CYCLE_MAX && cycle % 2 === 0 ? cycle : null;
}

function parseFundingPath(slug: string, params: Map<string, string>): ParsedItemUrl | null {
  if (slug.length > SLUG_MAX || !SLUG.test(slug)) {
    return null;
  }
  const base = { personSlug: slug, committeeFecId: null, none: null };
  const row = params.get('row');
  if (row !== undefined && hasExactly(params, ['row'])) {
    return parseMoneyRowKey(row) === null
      ? null
      : { ...base, targetType: 'money_row', targetKey: row };
  }
  const link = params.get('link');
  if (link !== undefined && hasExactly(params, ['link'])) {
    return parseFinanceLinkKey(link) === null
      ? null
      : { ...base, targetType: 'finance_link', targetKey: link };
  }
  const line = params.get('none');
  const cycleText = params.get('cycle');
  if (line !== undefined && cycleText !== undefined && hasExactly(params, ['none', 'cycle'])) {
    const cycle = parseCycle(cycleText);
    if (!NONE_LINES.includes(line) || cycle === null) {
      return null;
    }
    return {
      ...base,
      targetType: 'funding_none',
      targetKey: null,
      none: { line: line as NoneLine, cycle },
    };
  }
  return null;
}

function parseCommitteePath(fecId: string, params: Map<string, string>): ParsedItemUrl | null {
  if (!FEC_COMMITTEE_ID.test(fecId)) {
    return null;
  }
  const base = { personSlug: null, committeeFecId: fecId, none: null };
  const fact = params.get('fact');
  if (fact !== undefined && hasExactly(params, ['fact'])) {
    return parseEntityLinkKey(fact) === null
      ? null
      : { ...base, targetType: 'entity_link', targetKey: fact };
  }
  if (params.get('platform') === '1' && hasExactly(params, ['platform'])) {
    return { ...base, targetType: 'entity_platform', targetKey: `fec:${fecId}` };
  }
  return null;
}

/** What an item link names, or null unless it is exactly a link `itemUrl` builds on the public origin. */
export function parseItemUrl(url: string, publicOrigin: string): ParsedItemUrl | null {
  let parsed: URL;
  let origin: string;
  try {
    parsed = new URL(url);
    origin = new URL(publicOrigin).origin;
  } catch {
    return null;
  }
  if (parsed.origin !== origin) {
    return null;
  }
  const params = singleParams(parsed.searchParams);
  if (params === null) {
    return null;
  }
  const funding = FUNDING_PATH.exec(parsed.pathname);
  if (funding?.[1] !== undefined) {
    return parseFundingPath(funding[1], params);
  }
  const committee = COMMITTEE_PATH.exec(parsed.pathname);
  if (committee?.[1] !== undefined) {
    return parseCommitteePath(committee[1], params);
  }
  return null;
}
