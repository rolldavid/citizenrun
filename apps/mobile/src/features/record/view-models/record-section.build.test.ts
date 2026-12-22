import * as shared from '@citizenrun/shared';
import type { RecordTopic, Rubric } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { TOPIC_A, TOPIC_B, TOPIC_C, TOPIC_D, topic } from './record-fixture-builders';
import {
  fundingTopicHref,
  lensShown,
  lensTopics,
  normaliseReplyText,
  otherTopics,
  replyTextProblem,
} from './record-section.build';

type ReplySchema = { safeParse: (input: unknown) => { success: boolean } };

/** E-REC-09's request schema. The app's entry carries the record shapes as types only, so the test reads it from the package's server entry. */
function replySchema(): ReplySchema {
  const schema = (shared as unknown as { PutPersonReplyBodySchema?: ReplySchema })
    .PutPersonReplyBodySchema;
  if (schema === undefined) {
    throw new Error('the request schema is not reachable from this test');
  }
  return schema;
}

const FIVE_HUNDRED = 'a'.repeat(500);
const FIVE_HUNDRED_ONE = 'a'.repeat(501);
const FIVE_BREAKS = ['one', 'two', 'three', 'four', 'five', 'six'].join('\r\n');
const SIX_BREAKS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven'].join('\r\n');
const SPACES = '   \n\t  ';

describe('replyTextProblem', () => {
  it('reply of 500 characters is allowed and 501 is too long', () => {
    expect(replyTextProblem(FIVE_HUNDRED)).toBeNull();
    expect(replyTextProblem(`  ${FIVE_HUNDRED}  `)).toBeNull();
    expect(replyTextProblem(FIVE_HUNDRED_ONE)).toBe('too_long');
  });

  it('six line breaks are too many and five are allowed', () => {
    expect(replyTextProblem(FIVE_BREAKS)).toBeNull();
    expect(replyTextProblem(SIX_BREAKS)).toBe('too_many_breaks');
    // A lone CR is a break too.
    expect(replyTextProblem(['a', 'b', 'c', 'd', 'e', 'f', 'g'].join('\r'))).toBe(
      'too_many_breaks',
    );
    expect(normaliseReplyText(' one\r\ntwo\rthree \n')).toBe('one\ntwo\nthree');
  });

  it('spaces only are empty', () => {
    expect(replyTextProblem(SPACES)).toBe('empty');
    expect(replyTextProblem('')).toBe('empty');
  });

  it('agrees with the request schema', () => {
    const schema = replySchema();
    const cases = [
      FIVE_HUNDRED,
      `  ${FIVE_HUNDRED}  `,
      FIVE_HUNDRED_ONE,
      FIVE_BREAKS,
      SIX_BREAKS,
      SPACES,
      '',
      'A plain reply.',
    ];
    for (const text of cases) {
      expect(replyTextProblem(text) === null, JSON.stringify(text.slice(0, 20))).toBe(
        schema.safeParse({ text }).success,
      );
    }
  });
});

describe('fundingTopicHref', () => {
  it('topic href carries the newest period and the keys', () => {
    expect(
      fundingTopicHref('dana-fixture', {
        cycle: 2026,
        committees: ['fec:C00000001', 'fec:C00000002'],
      }),
    ).toBe('/c/dana-fixture/funding?cycle=2026&committees=fec%3AC00000001%2Cfec%3AC00000002');
  });
});

describe('otherTopics', () => {
  const issue = (t: { issueId: string; name: string }): Rubric['issues'][number] => ({
    issueId: t.issueId,
    topicName: t.name,
    version: '1',
    families: [],
  });
  const rubric = {
    issues: [issue(TOPIC_D), issue(TOPIC_A), issue(TOPIC_C), issue(TOPIC_B)],
  } as Pick<Rubric, 'issues'> as Rubric;

  it("other topics keep the rubric's order and drop the record's topics", () => {
    const topics: RecordTopic[] = [topic({ topic: TOPIC_B }), topic({ topic: TOPIC_A })];
    expect(otherTopics(rubric, topics)).toEqual([
      { issueId: 'topic-d', topicName: 'Fixture topic D' },
      { issueId: 'topic-c', topicName: 'Fixture topic C' },
    ]);
    expect(otherTopics(rubric, []).map((each) => each.issueId)).toEqual([
      'topic-d',
      'topic-a',
      'topic-c',
      'topic-b',
    ]);
  });
});

describe('the lens', () => {
  // The order the server sent: not the order of the viewer's picks, so a client sort would show.
  const topics: readonly RecordTopic[] = [
    topic({ topic: TOPIC_B }),
    topic({ topic: TOPIC_D }),
    topic({ topic: TOPIC_A }),
    topic({ topic: TOPIC_C }),
  ];

  it("the lens keeps the viewer's topics in the sent order", () => {
    const viewer = [TOPIC_A.issueId, 'topic-not-on-the-record', TOPIC_B.issueId];
    const mine = lensTopics(topics, viewer, 'mine');
    expect(mine.map((each) => each.issueId)).toEqual(['topic-b', 'topic-a']);
    // The same entries as sent, not copies.
    expect(mine[0]).toBe(topics[0]);
    expect(mine[1]).toBe(topics[2]);
    // "All topics" is the record's own list.
    expect(lensTopics(topics, viewer, 'all')).toBe(topics);
    // None of the viewer's issues on the record: no topic under "Your issues".
    expect(lensTopics(topics, ['topic-not-on-the-record'], 'mine')).toEqual([]);
  });

  it('no issues, no lens', () => {
    expect(lensShown([])).toBe(false);
    expect(lensShown([TOPIC_C.issueId])).toBe(true);
    // Without a lens every topic stays, whatever value is asked for.
    expect(lensTopics(topics, [], 'mine')).toBe(topics);
  });
});
