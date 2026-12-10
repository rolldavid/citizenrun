import type { RecordTopic, Rubric } from '@citizenrun/shared';

import type { Href } from '@/lib/view-models/common.types';

import { REPLY_MAX_CHARS, REPLY_MAX_LINE_BREAKS } from './constants';

/** The text as E-REC-09 stores it: CR LF and lone CR become LF, then trimmed. */
export function normaliseReplyText(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim();
}

/** Why a reply cannot be saved yet, by the rule of E-REC-09; null when it can. */
export function replyTextProblem(text: string): 'empty' | 'too_long' | 'too_many_breaks' | null {
  const normal = normaliseReplyText(text);
  // Counted in characters (code points), the unit the request's schema counts.
  const length = Array.from(normal).length;
  if (length === 0) {
    return 'empty';
  }
  if (length > REPLY_MAX_CHARS) {
    return 'too_long';
  }
  if (normal.split('\n').length - 1 > REPLY_MAX_LINE_BREAKS) {
    return 'too_many_breaks';
  }
  return null;
}

/** '/c/<slug>/funding?cycle=<cycle>&committees=<keys>' for a topic line's tap. */
export function fundingTopicHref(
  slug: string,
  input: { cycle: number; committees: readonly string[] },
): Href {
  return `/c/${slug}/funding?cycle=${String(input.cycle)}&committees=${encodeURIComponent(input.committees.join(','))}`;
}

/** The issues a reply may still be started on: the rubric's issues not among the record's topics, in the rubric's order. */
export function otherTopics(
  rubric: Rubric,
  topics: readonly RecordTopic[],
): { issueId: string; topicName: string }[] {
  const shown = new Set(topics.map((topic) => topic.issueId));
  return rubric.issues
    .filter((issue) => !shown.has(issue.issueId))
    .map((issue) => ({ issueId: issue.issueId, topicName: issue.topicName }));
}
