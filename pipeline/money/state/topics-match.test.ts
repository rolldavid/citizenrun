import { ISSUE_IDS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { BEntityTopicLink, TopicMoneyBlock } from '../topics.ts';
import { StateTopicMatchReportSchema, matchReport, stateTopicReportPaths } from './topics-match.ts';
import type { StateTopicQueueFile } from './topics.ts';

const NOW = '2026-12-04T12:00:00.000Z';

const block = (issueId: string, approvedOn: string | null): TopicMoneyBlock => ({
  issueId,
  subject: 'Fixture subject',
  scanTerms: ['FIXTURE'],
  exclusions: [],
  approvedOn,
  rubricVersion: '2026.1',
});

/** Every issue's block, approved unless named. */
function rubric(unapproved: readonly string[] = []) {
  return {
    blocks: ISSUE_IDS.map((id) => block(id, unapproved.includes(id) ? null : '2026-11-30')),
    issueIds: [...ISSUE_IDS],
  };
}

function queues(open: Readonly<Record<string, number>> = {}): StateTopicQueueFile[] {
  return ISSUE_IDS.map((issueId) => ({
    issue_id: issueId,
    state: 'WA',
    built_at: NOW,
    counts: { queued: open[issueId] ?? 0, listed: 0, rejected: 0 },
    entries: [],
  }));
}

const DONORS = [
  { entityKey: 'state:WA:fixture-a', scanned: true },
  { entityKey: 'state:WA:fixture-b', scanned: true },
];

const link = (
  entity: string,
  issueId: string,
  status: 'listed' | 'withdrawn',
): BEntityTopicLink => ({
  source_key: `${entity}|${issueId}`,
  entity_key: entity,
  issue_id: issueId,
  basis: 'name',
  term: 'FIXTURE',
  quote: null,
  quote_url: null,
  quote_read_on: null,
  saved_copy_sha256: null,
  connected_org_name: null,
  connected_org_source: null,
  status,
  method: 'term_scan',
  reviewed_on: '2026-12-01',
});

describe('matchReport (step 8b)', () => {
  it('is matched when every block is approved, every donor scanned and no queue open', () => {
    const report = matchReport(
      'WA',
      DONORS,
      rubric(),
      queues(),
      [
        link('state:WA:fixture-a', 'schools', 'listed'),
        link('state:WA:fixture-b', 'schools', 'withdrawn'),
      ],
      NOW,
    );
    expect(StateTopicMatchReportSchema.parse(report)).toEqual(report);
    expect(report).toMatchObject({
      state: 'WA',
      donors: 2,
      scanned: 2,
      issues_with_approved_block: 19,
      matched: true,
      checked_at: NOW,
    });
    expect(report.listed_by_issue['schools']).toBe(1);
    expect(Object.keys(report.queued_by_issue)).toEqual([...ISSUE_IDS]);
    expect(Object.values(report.queued_by_issue).every((n) => n === 0)).toBe(true);
  });

  it('is not matched while one block is unapproved', () => {
    const report = matchReport('WA', DONORS, rubric(['transit']), queues(), [], NOW);
    expect(report.matched).toBe(false);
    expect(report.issues_with_approved_block).toBe(18);
  });

  it('is not matched while one block is missing', () => {
    const full = rubric();
    const report = matchReport(
      'WA',
      DONORS,
      { ...full, blocks: full.blocks.filter((b) => b.issueId !== 'climate') },
      queues(),
      [],
      NOW,
    );
    expect(report.matched).toBe(false);
  });

  it('is not matched while one queue is open', () => {
    const report = matchReport('WA', DONORS, rubric(), queues({ schools: 1 }), [], NOW);
    expect(report.matched).toBe(false);
    expect(report.queued_by_issue['schools']).toBe(1);
  });

  it('is not matched while one donor was not scanned', () => {
    const report = matchReport(
      'WA',
      [...DONORS, { entityKey: 'state:WA:fixture-c', scanned: false }],
      rubric(),
      queues(),
      [],
      NOW,
    );
    expect(report).toMatchObject({ donors: 3, scanned: 2, matched: false });
  });

  it('holds counts only: no entity key, name or quote', () => {
    const text = JSON.stringify(
      matchReport(
        'WA',
        DONORS,
        rubric(),
        queues(),
        [link('state:WA:fixture-a', 'schools', 'listed')],
        NOW,
      ),
    );
    expect(text).not.toContain('fixture-a');
    expect(text).not.toContain('FIXTURE');
  });

  it('names the report paths the bundle copies to', () => {
    const paths = stateTopicReportPaths('WA');
    expect(paths.queue('schools')).toBe('queues/topics/schools-WA.json');
    expect(paths.match).toBe('topic-match-WA.json');
  });
});
