// PIPE-dispute-loop step 3 for the topic targets the money bundle carries: a committee's topic link
// checked against its basis, a topic line through each committee it names, and their overrides
// resolved through topics/<issue id>.yaml.
import { describe, expect, it } from 'vitest';
import { fundingFiles, ndjsonGz, passRows } from '../money/bundle-testing.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { runDisputeLoop } from './resolutions.ts';
import { recordsContext, topicsFile, uid } from './records.fixtures.ts';
import { topicOverrideResolution } from './records-resolutions.ts';
import type { OverrideExportRow, ReportExportRow } from './records-types.ts';
import { checkTopicReport } from './topics-check.ts';
import type { TopicDisputeInput, TopicLinkRow } from './topics-check.ts';

const C1 = 'fec:C99999301';
const C2 = 'fec:C99999302';
const PERSON = 'bioguide:Z900001';
const ISSUE = 'defund-israel';
const QUOTE_URL = 'https://fixture-committee-2.example.test/about';

const LINKS: TopicLinkRow[] = [
  {
    entity_key: C1,
    issue_id: ISSUE,
    status: 'listed',
    basis: 'name',
    term: 'FIXTURE',
    quote: null,
    quote_url: null,
  },
  {
    entity_key: C2,
    issue_id: ISSUE,
    status: 'listed',
    basis: 'own_statement',
    term: null,
    quote: 'We support fixture peace work.',
    quote_url: QUOTE_URL,
  },
];

function input(over: Partial<TopicDisputeInput> = {}): TopicDisputeInput {
  return {
    topicLinks: LINKS,
    nameAsFiled: (entity) => (entity === C1 ? 'FIXTURE PEACE PAC' : 'FIXTURE COMMITTEE 2'),
    lineCommittees: (person, issue) => (person === PERSON && issue === ISSUE ? [C1, C2] : []),
    topicsFiles: new Map([[ISSUE, topicsFile()]]),
    ...over,
  };
}

function report(
  n: number,
  targetType: 'entity_topic_link' | 'topic_line',
  targetKey: string,
  sourceUrl: string,
): ReportExportRow {
  return {
    report_id: uid(n),
    target_type: targetType,
    target_key: targetKey,
    measure_key: null,
    reason: targetType === 'topic_line' ? 'wrong_value' : 'wrong_placement',
    source_url: sourceUrl,
    created_at: '2026-11-16T09:00:00.000Z',
  };
}

async function check(r: ReportExportRow, t: TopicDisputeInput = input()) {
  const bucket = createMemoryBucket();
  const { ctx, fetcher } = recordsContext(bucket);
  const result = await checkTopicReport(ctx, r, t);
  return { result, requests: fetcher.requests };
}

const FEC_PAGE = 'https://www.fec.gov/data/committee/C99999301/';

describe('checkTopicReport', () => {
  it("a name basis whose term is still in the committee's name is supported and one whose name changed is source_differs", async () => {
    const r = report(301, 'entity_topic_link', `${C1}|${ISSUE}`, FEC_PAGE);
    const still = await check(r);
    expect(still.result).toEqual({
      reportId: uid(301),
      sourceCheck: 'supported',
      officialValue: null,
      checkedAt: '2026-12-04T12:00:00.000Z',
    });
    expect(still.requests).toEqual([]);
    const renamed = await check(r, input({ nameAsFiled: () => 'FIXTUREPEACE PAC' }));
    expect(renamed.result.sourceCheck).toBe('source_differs');
  });

  it("an own-statement quote gone from the committee's page is source_differs", async () => {
    const cited = await check(report(302, 'entity_topic_link', `${C2}|${ISSUE}`, QUOTE_URL));
    expect(cited.result.sourceCheck).toBe('source_differs');
    expect(cited.requests).toEqual([QUOTE_URL]);
    // A cited FEC page is not the committee's own: its own current page is read instead.
    const fec = await check(report(303, 'entity_topic_link', `${C2}|${ISSUE}`, FEC_PAGE));
    expect(fec.requests).toEqual([QUOTE_URL]);
    expect(fec.result.sourceCheck).toBe('source_differs');
  });

  it('a page off the hosts is host_not_allowed and nothing is fetched', async () => {
    const off = await check(
      report(304, 'entity_topic_link', `${C2}|${ISSUE}`, 'https://example.com/committee'),
    );
    expect(off.result.sourceCheck).toBe('host_not_allowed');
    expect(off.requests).toEqual([]);
  });

  it('no listed link is not_supported', async () => {
    const none = await check(report(305, 'entity_topic_link', `fec:C99999309|${ISSUE}`, FEC_PAGE));
    expect(none.result.sourceCheck).toBe('not_supported');
  });

  it('a topic line is checked through each named committee', async () => {
    const line = await check(report(306, 'topic_line', `${PERSON}|${ISSUE}`, FEC_PAGE));
    expect(line.result.sourceCheck).toBe('source_differs');
    expect(line.requests).toEqual([QUOTE_URL]);
    const nameOnly = await check(
      report(307, 'topic_line', `${PERSON}|${ISSUE}`, FEC_PAGE),
      input({ lineCommittees: () => [C1] }),
    );
    expect(nameOnly.result.sourceCheck).toBe('supported');
    const none = await check(
      report(308, 'topic_line', `${PERSON}|${ISSUE}`, FEC_PAGE),
      input({ lineCommittees: () => [] }),
    );
    expect(none.result.sourceCheck).toBe('not_supported');
    // A topic line's cited page must be an FEC page.
    const off = await check(report(309, 'topic_line', `${PERSON}|${ISSUE}`, QUOTE_URL));
    expect(off.result.sourceCheck).toBe('host_not_allowed');
    expect(off.requests).toEqual([]);
  });
});

function override(
  n: number,
  targetType: 'entity_topic_link' | 'topic_line',
  targetKey: string,
): OverrideExportRow {
  return {
    override_id: uid(n),
    target_type: targetType,
    target_key: targetKey,
    value:
      targetType === 'topic_line'
        ? { target_type: targetType, action: 'under_review' }
        : { target_type: targetType, action: 'withdraw' },
    source_url: null,
    created_at: '2026-11-16T09:00:00.000Z',
    report_id: null,
  };
}

describe('topicOverrideResolution', () => {
  it('an entity_topic_link override resolves repository through topics/<issue>.yaml', () => {
    expect(
      topicOverrideResolution(override(401, 'entity_topic_link', `${C1}|${ISSUE}`), input()),
    ).toEqual({
      source_key: uid(401),
      override_id: uid(401),
      target_type: 'entity_topic_link',
      target_key: `${C1}|${ISSUE}`,
      source: 'repository',
    });
    // C2's decision is dated before the override.
    expect(
      topicOverrideResolution(override(402, 'entity_topic_link', `${C2}|${ISSUE}`), input())
        ?.source,
    ).toBe('bucket');
  });

  it('a topic_line override resolves repository only when every named committee has a dated decision', () => {
    const line = override(403, 'topic_line', `${PERSON}|${ISSUE}`);
    expect(topicOverrideResolution(line, input())?.source).toBe('bucket');
    expect(topicOverrideResolution(line, input({ lineCommittees: () => [C1] }))?.source).toBe(
      'repository',
    );
    expect(topicOverrideResolution(line, input({ lineCommittees: () => [] }))?.source).toBe(
      'bucket',
    );
  });

  it('a record override gets no topic row', () => {
    const vote: OverrideExportRow = {
      ...override(404, 'entity_topic_link', `${C1}|${ISSUE}`),
      target_type: 'member_vote',
    };
    expect(topicOverrideResolution(vote, input())).toBeNull();
  });
});

describe('runDisputeLoop with the topic input', () => {
  it('checks and resolves the topic reports, never fixed, and resolves their overrides', async () => {
    const bucket = createMemoryBucket();
    const { ctx, fetcher } = recordsContext(bucket);
    await bucket.putBytes(
      'record-reports/2026-12-02/export-topics.ndjson.gz',
      ndjsonGz([
        report(311, 'entity_topic_link', `${C1}|${ISSUE}`, FEC_PAGE),
        report(312, 'topic_line', `${PERSON}|${ISSUE}`, FEC_PAGE),
      ]),
      'application/gzip',
    );
    await bucket.putBytes(
      'record-overrides/current.ndjson.gz',
      ndjsonGz([
        override(411, 'entity_topic_link', `${C1}|${ISSUE}`),
        override(412, 'topic_line', `${PERSON}|${ISSUE}`),
      ]),
      'application/gzip',
    );
    const first = await runDisputeLoop(ctx, passRows(), null, fundingFiles(), null, input());
    expect(
      first.reportResolutions.map((r) => [r.report_id, r.source_check, r.result, r.official_value]),
    ).toEqual([
      [uid(311), 'supported', 'not_supported', null],
      [uid(312), 'source_differs', 'not_supported', null],
    ]);
    expect(first.overrideResolutions.map((r) => [r.override_id, r.source])).toEqual([
      [uid(411), 'repository'],
      [uid(412), 'bucket'],
    ]);
    expect(first.counts.record_targets_ignored).toBeUndefined();
    expect(fetcher.requests).toEqual([QUOTE_URL]);
    // The check is kept with the money checks and not made again.
    const second = await runDisputeLoop(ctx, passRows(), null, fundingFiles(), null, input());
    expect(fetcher.requests).toEqual([QUOTE_URL]);
    expect(second.reportResolutions).toEqual(first.reportResolutions);
    // Without the input the same reports are counted and get no row.
    const without = await runDisputeLoop(ctx, passRows(), null, fundingFiles(), null);
    expect(without.reportResolutions).toEqual([]);
    expect(without.overrideResolutions).toEqual([]);
    expect(without.counts).toMatchObject({
      record_targets_ignored: 2,
      record_overrides_ignored: 2,
    });
  });
});
