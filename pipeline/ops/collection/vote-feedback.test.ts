import { describe, expect, it } from 'vitest';
import { BodyEvidenceSchema, voteGroups, voteSummary, voteWork } from './vote-feedback.ts';

const item = {
  body: 'ky-house',
  window: 'aligned' as const,
  source: { expected: 1000, linked: 810 },
  publicCalls: 5,
  linked: 5,
  choices: 4,
  missingVersion: 1,
  missingTopic: 1,
  needsReview: 1,
  reviewed: 1,
};
const clean = {
  ...item,
  source: { expected: 5, linked: 5 },
  missingVersion: 0,
  missingTopic: 0,
  needsReview: 0,
  reviewed: 4,
};
const row = { state: 'KY', type: 'state-house', votes: [item] };
describe('chamber work routing', () => {
  it('separates matching, publication, version and review tasks on the same holder', () => {
    expect(voteWork(BodyEvidenceSchema.parse(item))).toEqual([
      'resolve-member-lines',
      'review-publication',
      'verify-bill-version',
      'match-topic',
      'review-topic',
    ]);
    expect(voteWork(clean)).toEqual(['check-independent-count']);
    expect(voteWork({ ...clean, window: 'unknown-start', source: null })).toEqual([
      'check-service-dates',
    ]);
    expect(voteWork({ ...clean, window: 'no-counts', source: null })).toEqual([
      'recover-source-list',
    ]);
    expect(voteWork({ ...clean, source: { expected: 4, linked: 4 } })).toEqual([
      'reconcile-call-window',
    ]);
  });
  it('excludes unmatched intervals and separates multiple window counts', () => {
    const rows = [
      row,
      { ...row, votes: [clean] },
      { ...row, votes: [{ ...clean, window: 'prior-service' as const, source: null }] },
      { ...row, votes: [{ ...clean, source: { expected: 4, linked: 4 } }] },
    ];
    expect(voteGroups(rows)).toMatchObject([
      {
        body: 'ky-house',
        assignments: 4,
        comparable: 2,
        expected: 1005,
        upstream: 815,
        shown: 10,
        linked95: 1,
        tasks: { 'review-publication': 1, 'check-service-dates': 1, 'reconcile-call-window': 1 },
      },
    ]);
    expect(voteSummary(rows).join('\n')).toContain(
      '| ky-house | state-house | 2 / 4 | 190 | 805 | 1 |',
    );
    expect(voteSummary([{ state: 'KY', type: 'state-house' }])).toEqual([]);
  });
  it('rejects broken counts, ambiguous windows and unexpected identifiers', () => {
    for (const patch of [
      { source: null },
      { source: { expected: 10, linked: 13 } },
      { choices: 6 },
      { missingVersion: 0 },
      { linked: 6 },
      { publicCalls: 4 },
      { window: 'prior-service' },
      { person_key: 'private' },
    ])
      expect(BodyEvidenceSchema.safeParse({ ...item, ...patch }).success).toBe(false);
  });
});
