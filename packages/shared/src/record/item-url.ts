// L-record-item-url: the stable link of every reportable item, and its parser. A link is parsed as
// text and never fetched.
import { isIssueId } from '../design/issues.ts';
import {
  parseEntityLinkKey,
  parseFinanceLinkKey,
  parseMoneyRowKey,
  topicLinkKey,
} from '../funding/keys.ts';
import type { RecordTargetType } from '../schemas/record.ts';
import {
  isLocalItemKey,
  parseBodyKey,
  parseClaimKey,
  parseFamilyKey,
  parseLocalMemberVoteKey,
  parseMemberVoteKey,
  parsePersonQuoteKey,
  parseRollCallKey,
} from './keys.ts';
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
const RECORD_PATH = /^\/c\/([^/]+)\/record\/([^/]+)$/;
// The segment of the page with all of a person's votes, where a vote under no topic is found; no
// issue id of the reference list is this word.
const ALL_VOTES_SEGMENT = 'votes';
const MEASURE_PATH = /^\/measures\/([^/]+)$/;
const COMMITTEE_PATH = /^\/committees\/([^/]+)$/;

function needed(value: string | null | undefined, what: string): string {
  if (value === null || value === undefined) {
    throw new RangeError(`this item's link needs its ${what}`);
  }
  return value;
}

function neededIssue(value: string | null | undefined): string {
  const issueId = needed(value, 'issue');
  if (!isIssueId(issueId)) {
    throw new RangeError('not an issue id');
  }
  return issueId;
}

/** The path of an item's page, with the query that names the item. */
export function itemUrl(target: {
  targetType: RecordTargetType;
  targetKey: string;
  personSlug: string | null;
  committeeFecId: string | null;
  /**
   * The record paths' topic and `?topic=`; a money target leaves it out. A member vote with none is
   * found on the page of all votes.
   */
  issueId?: string | null;
  /** `/measures/<slug>`; only a measure label needs it. */
  measureSlug?: string | null;
}): string {
  const key = encodeURIComponent(target.targetKey);
  const record = (): string =>
    `/c/${needed(target.personSlug, 'person')}/record/${neededIssue(target.issueId)}`;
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
    case 'member_vote': {
      const parts =
        parseMemberVoteKey(target.targetKey) ?? parseLocalMemberVoteKey(target.targetKey);
      if (parts === null) {
        throw new RangeError('not a member vote key');
      }
      const page =
        target.issueId === null || target.issueId === undefined
          ? `/c/${needed(target.personSlug, 'person')}/record/${ALL_VOTES_SEGMENT}`
          : record();
      return `${page}?vote=${encodeURIComponent(parts.rollCallKey)}`;
    }
    case 'measure_label':
      return `/measures/${needed(target.measureSlug, 'measure')}?label=1`;
    case 'claim': {
      const parts = parseClaimKey(target.targetKey);
      if (parts === null) {
        throw new RangeError('not a claim key');
      }
      return `${record()}?family=${encodeURIComponent(parts.familyId)}&body=${encodeURIComponent(parts.bodyKey)}`;
    }
    case 'person_quote':
      return `${record()}?quote=${key}`;
    case 'topic_line':
      return `${record()}?topicLine=1`;
    case 'entity_topic_link':
      return `/committees/${needed(target.committeeFecId, 'committee')}?topic=${encodeURIComponent(neededIssue(target.issueId))}`;
    case 'person_document':
      // A person document is reported by its target alone; it has no item link (E-REC-11).
      throw new RangeError('a person document has no item link');
    case 'committee_assignment':
    case 'executive_action':
      // A committee seat and an executive act are reported by their target alone, like a document.
      throw new RangeError('this item has no item link');
  }
}

/**
 * What a link names. `targetKey` is null where the key holds a person's or a measure's key the path
 * does not carry (a "none" line, a member vote, a claim, a topic line, a measure label): the
 * service finds it by slug, completes the key and checks it belongs to the path's subject.
 */
export type ParsedItemUrl = {
  targetType: RecordTargetType;
  targetKey: string | null;
  personSlug: string | null;
  committeeFecId: string | null;
  issueId: string | null;
  measureSlug: string | null;
  rollCallKey: string | null;
  familyId: string | null;
  bodyKey: string | null;
  none: { line: NoneLine; cycle: number } | null;
};

const NO_RECORD_PARTS = {
  issueId: null,
  measureSlug: null,
  rollCallKey: null,
  familyId: null,
  bodyKey: null,
} as const;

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

function isSlug(text: string): boolean {
  return text.length <= SLUG_MAX && SLUG.test(text);
}

function parseCycle(text: string): number | null {
  if (!CYCLE_TEXT.test(text)) {
    return null;
  }
  const cycle = Number(text);
  return cycle >= CYCLE_MIN && cycle <= CYCLE_MAX && cycle % 2 === 0 ? cycle : null;
}

function parseFundingPath(slug: string, params: Map<string, string>): ParsedItemUrl | null {
  if (!isSlug(slug)) {
    return null;
  }
  const base = { personSlug: slug, committeeFecId: null, none: null, ...NO_RECORD_PARTS };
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

function parseRecordPath(
  slug: string,
  segment: string,
  params: Map<string, string>,
): ParsedItemUrl | null {
  const issueId = segment === ALL_VOTES_SEGMENT ? null : segment;
  if (!isSlug(slug) || (issueId !== null && !isIssueId(issueId))) {
    return null;
  }
  const base = {
    ...NO_RECORD_PARTS,
    personSlug: slug,
    committeeFecId: null,
    issueId,
    none: null,
    targetKey: null,
  };
  const vote = params.get('vote');
  if (vote !== undefined && hasExactly(params, ['vote'])) {
    return parseRollCallKey(vote) === null && !isLocalItemKey(vote)
      ? null
      : { ...base, targetType: 'member_vote', rollCallKey: vote };
  }
  if (issueId === null) {
    return null; // the page of all votes names votes and nothing else
  }
  const family = params.get('family');
  const body = params.get('body');
  if (family !== undefined && body !== undefined && hasExactly(params, ['family', 'body'])) {
    const parsedFamily = parseFamilyKey(family);
    if (parsedFamily === null || parsedFamily.issueId !== issueId || parseBodyKey(body) === null) {
      return null;
    }
    return { ...base, targetType: 'claim', familyId: family, bodyKey: body };
  }
  const quote = params.get('quote');
  if (quote !== undefined && hasExactly(params, ['quote'])) {
    const parsedQuote = parsePersonQuoteKey(quote);
    if (parsedQuote === null || parsedQuote.issueId !== issueId) {
      return null;
    }
    return { ...base, targetType: 'person_quote', targetKey: quote };
  }
  if (params.get('topicLine') === '1' && hasExactly(params, ['topicLine'])) {
    return { ...base, targetType: 'topic_line' };
  }
  return null;
}

function parseMeasurePath(slug: string, params: Map<string, string>): ParsedItemUrl | null {
  if (!isSlug(slug) || params.get('label') !== '1' || !hasExactly(params, ['label'])) {
    return null;
  }
  return {
    ...NO_RECORD_PARTS,
    targetType: 'measure_label',
    targetKey: null,
    personSlug: null,
    committeeFecId: null,
    measureSlug: slug,
    none: null,
  };
}

function parseCommitteePath(fecId: string, params: Map<string, string>): ParsedItemUrl | null {
  if (!FEC_COMMITTEE_ID.test(fecId)) {
    return null;
  }
  const base = { personSlug: null, committeeFecId: fecId, none: null, ...NO_RECORD_PARTS };
  const fact = params.get('fact');
  if (fact !== undefined && hasExactly(params, ['fact'])) {
    return parseEntityLinkKey(fact) === null
      ? null
      : { ...base, targetType: 'entity_link', targetKey: fact };
  }
  if (params.get('platform') === '1' && hasExactly(params, ['platform'])) {
    return { ...base, targetType: 'entity_platform', targetKey: `fec:${fecId}` };
  }
  const topic = params.get('topic');
  if (topic !== undefined && hasExactly(params, ['topic'])) {
    if (!isIssueId(topic)) {
      return null;
    }
    return {
      ...base,
      targetType: 'entity_topic_link',
      targetKey: topicLinkKey({ entityKey: `fec:${fecId}`, issueId: topic }),
      issueId: topic,
    };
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
  const record = RECORD_PATH.exec(parsed.pathname);
  if (record?.[1] !== undefined && record[2] !== undefined) {
    return parseRecordPath(record[1], record[2], params);
  }
  const measure = MEASURE_PATH.exec(parsed.pathname);
  if (measure?.[1] !== undefined) {
    return parseMeasurePath(measure[1], params);
  }
  const committee = COMMITTEE_PATH.exec(parsed.pathname);
  if (committee?.[1] !== undefined) {
    return parseCommitteePath(committee[1], params);
  }
  return null;
}
