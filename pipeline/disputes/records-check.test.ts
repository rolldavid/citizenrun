// TEST-record-disputes, the pipeline half: the host rule, the identifier test, the member's option
// on a cited page, and the checks of each record target, with a fetcher that records every request.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { RecordReportExportRowSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { readLabelQueue } from '../records/label-queue.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { measureIdentifierPattern, pageNamesMeasure } from './identifiers.ts';
import { applyRecordCorrections } from './records-apply.ts';
import { checkRecordReport } from './records-check.ts';
import type { RecordCheckResult } from './records-check.ts';
import {
  CLERK_NAY_MEMBER,
  EXPORTS_DIR,
  FAMILIES,
  HB1110,
  HR1,
  HR2102,
  MEASURES,
  QUOTE,
  QUOTE_KEY,
  QUOTE_URL,
  RC_HOUSE,
  ROLL_CALLS,
  VOTE_HOUSE,
  VOTE_ZZ,
  checkContext,
  fixtureBytes,
  labels,
  publishedVotes,
  recordsContext,
  uid,
} from './records.fixtures.ts';
import { recordReportResolution } from './records-resolutions.ts';
import type { MemberVoteRow, ReportExportRow } from './records-types.ts';
import { readOfficialOption, senateXmlTwin } from './vote-pages.ts';

const REPORTS = gunzipSync(
  readFileSync(join(EXPORTS_DIR, 'record-reports', '2026-11-16', `${uid(1)}.ndjson.gz`)),
)
  .toString('utf8')
  .split('\n')
  .filter((line) => line !== '')
  .map((line) => RecordReportExportRowSchema.safeParse(JSON.parse(line)))
  .flatMap((parsed) => (parsed.success ? [parsed.data] : []));

function report(n: number): ReportExportRow {
  const found = REPORTS.find((r) => r.report_id === uid(n));
  if (found === undefined) throw new Error(`no fixture report ${String(n)}`);
  return found;
}

async function check(n: number): Promise<{ result: RecordCheckResult; requests: string[] }> {
  const bucket = createMemoryBucket();
  const { ctx, fetcher } = recordsContext(bucket);
  const result = await checkRecordReport(ctx, report(n), checkContext());
  return { result, requests: fetcher.requests };
}

const measureOf = (key: string) => {
  const found = MEASURES.find((m) => m.source_key === key);
  if (found === undefined) throw new Error('no fixture measure');
  return found;
};
const hr2102 = measureOf(HR2102);
const hb1110 = measureOf(HB1110);
const votes = (rows: readonly MemberVoteRow[]) => new Map(rows.map((v) => [v.source_key, v]));

describe('the host rule', () => {
  it('a report citing a page on an unlisted host is host_not_allowed and nothing is fetched', async () => {
    const vote = await check(102); // voteview.com for a vote
    expect(vote.result.sourceCheck).toBe('host_not_allowed');
    expect(vote.requests).toEqual([]);
    const label = await check(106); // example.com for a label
    expect(label.result.sourceCheck).toBe('host_not_allowed');
    expect(label.requests).toEqual([]);
  });
});

describe('measure identifiers', () => {
  it('a page that names H.R. 2102 supports a label report on that measure, and one that does not is not_supported', async () => {
    const named = await check(105);
    expect(named.result.sourceCheck).toBe('supported');
    expect(named.requests).toEqual([
      'https://www.congress.gov/bill/119th-congress/house-bill/2102',
    ]);
    expect((await check(107)).result.sourceCheck).toBe('not_supported');
  });

  it.each(['H.R. 2102', 'HR2102', 'H R 2102', 'h.r. 2102', 'H. R. 2102', 'see HR 2102.'])(
    '%s names H.R. 2102',
    (text) => {
      expect(pageNamesMeasure(text, hr2102)).toBe(true);
    },
  );

  it.each(['H.R. 21020', 'H.R. 12102', 'S. 2102', 'H.Res. 2102', 'XHR 2102', '2102'])(
    '%s does not name H.R. 2102',
    (text) => {
      expect(pageNamesMeasure(text, hr2102)).toBe(false);
    },
  );

  it('builds the letter groups of every Congress measure type', () => {
    const pattern = (type: string) =>
      measureIdentifierPattern({ source_key: `congress:119:${type}:7`, identifier: '' }).source;
    expect(pattern('hr')).toBe('\\bh\\.?\\s?r\\.?\\s?7(?![0-9])');
    expect(pattern('hjres')).toBe('\\bh\\.?\\s?j\\.?\\s?res\\.?\\s?7(?![0-9])');
    expect(pattern('hconres')).toBe('\\bh\\.?\\s?con\\.?\\s?res\\.?\\s?7(?![0-9])');
    expect(pattern('sres')).toBe('\\bs\\.?\\s?res\\.?\\s?7(?![0-9])');
    const sconres = measureIdentifierPattern({
      source_key: 'congress:119:sconres:7',
      identifier: '',
    });
    expect(sconres.test('S. Con. Res. 7')).toBe(true);
    expect(sconres.test('S. Res. 7')).toBe(false);
  });

  it('reads a state identifier as its prefix and number', () => {
    for (const text of ['HB 1110', 'HB1110', 'H.B. 1110', 'hb 01110']) {
      expect(pageNamesMeasure(text, hb1110)).toBe(true);
    }
    for (const text of ['HB 11100', 'SB 1110', 'HB 111']) {
      expect(pageNamesMeasure(text, hb1110)).toBe(false);
    }
    const engrossed = { source_key: HB1110, identifier: 'E2SHB 1110' };
    expect(pageNamesMeasure('E2SHB 1110', engrossed)).toBe(true);
    expect(pageNamesMeasure('HB 1110', engrossed)).toBe(false);
  });
});

describe('member votes', () => {
  it('a member-vote report whose Clerk page shows Nay where the published row says yes is source_differs with official value no', async () => {
    expect(publishedVotes().find((v) => v.source_key === VOTE_HOUSE)?.option).toBe('yes');
    const { result, requests } = await check(101);
    expect(result).toMatchObject({
      sourceCheck: 'source_differs',
      officialValue: { option: 'no' },
      via: 'clerk_xml',
    });
    expect(requests).toEqual(['https://clerk.house.gov/evs/2025/roll144.xml']);
  });

  it("the result is fixed when this build's row says no and not_supported when it still says yes", async () => {
    const { result } = await check(101);
    const rows = {
      labels: [],
      memberVotes: publishedVotes(),
      quotes: [],
      rollCalls: ROLL_CALLS,
      families: FAMILIES,
    };
    const files = { labelOverrides: [], corrections: [] };
    const fixed = applyRecordCorrections(
      rows,
      [],
      files,
      [{ memberVoteKey: VOTE_HOUSE, option: 'no', reportId: uid(101) }],
      new Set(),
    );
    expect(recordReportResolution(result, report(101), votes(fixed.memberVotes))).toMatchObject({
      result: 'fixed',
      source_check: 'source_differs',
      official_value: { option: 'no' },
    });
    const withheld = applyRecordCorrections(rows, [], files, [], new Set());
    expect(recordReportResolution(result, report(101), votes(withheld.memberVotes)).result).toBe(
      'not_supported',
    );
  });

  it('a Clerk file for another roll call, or a member not on it, reads no option', () => {
    const page = {
      url: 'https://clerk.house.gov/evs/2025/roll144.xml',
      contentType: 'application/xml',
      body: fixtureBytes('house_119_1_144.xml'),
      text: '',
    };
    const house = ROLL_CALLS.find((r) => r.source_key === RC_HOUSE);
    if (house === undefined) throw new Error('no roll call');
    const hr1 = measureOf(HR1);
    expect(readOfficialOption(page, house, hr1, CLERK_NAY_MEMBER, null)).toEqual({
      option: 'no',
      via: 'clerk_xml',
    });
    const other = { ...house, source_key: 'house:119:1:145' };
    expect(readOfficialOption(page, other, hr1, CLERK_NAY_MEMBER, null)).toEqual({
      option: null,
      via: null,
    });
    expect(readOfficialOption(page, house, hr1, 'bioguide:Z900001', null).option).toBeNull();
  });

  it('a Senate vote page is read through its XML twin and its member through the lis mapping', async () => {
    expect(
      senateXmlTwin(
        'https://www.senate.gov/legislative/LIS/roll_call_votes/vote1192/vote_119_2_00279.htm',
      ),
    ).toBe('https://www.senate.gov/legislative/LIS/roll_call_votes/vote1192/vote_119_2_00279.xml');
    const { result, requests } = await check(113);
    expect(requests).toEqual([
      'https://www.senate.gov/legislative/LIS/roll_call_votes/vote1192/vote_119_2_00279.xml',
    ]);
    expect(result).toMatchObject({
      sourceCheck: 'supported',
      officialValue: { option: 'no' },
      via: 'senate_xml',
    });
    const bucket = createMemoryBucket();
    const { ctx } = recordsContext(bucket);
    const unmapped = await checkRecordReport(
      ctx,
      report(113),
      checkContext({ bioguideByLis: new Map() }),
    );
    expect(unmapped.sourceCheck).toBe('not_supported');
  });

  it('a state page with one matching line reads the option but is never applied', async () => {
    const { result } = await check(103);
    expect(result).toMatchObject({
      sourceCheck: 'source_differs',
      officialValue: { option: 'no' },
      via: 'text',
    });
    // The loop makes a vote fix only from a Clerk or Senate file, so none reaches the rows.
    const applied = applyRecordCorrections(
      {
        labels: [],
        memberVotes: publishedVotes(),
        quotes: [],
        rollCalls: ROLL_CALLS,
        families: FAMILIES,
      },
      [],
      { labelOverrides: [], corrections: [] },
      [],
      new Set(),
    );
    expect(applied.memberVotes.find((v) => v.source_key === VOTE_ZZ)?.option).toBe('yes');
    expect(recordReportResolution(result, report(103), votes(applied.memberVotes))).toMatchObject({
      source_check: 'source_differs',
      result: 'not_supported',
    });
  });

  it('a page with two candidate lines reads no option', async () => {
    expect((await check(104)).result.sourceCheck).toBe('not_supported');
  });

  it('a state page that names another measure reads no option', async () => {
    expect((await check(114)).result.sourceCheck).toBe('not_supported');
  });

  it('a target in neither the build nor the last published bundle is not_supported with no fetch', async () => {
    const bucket = createMemoryBucket();
    const { ctx, fetcher } = recordsContext(bucket);
    const result = await checkRecordReport(
      ctx,
      report(101),
      checkContext({ publishedVotes: new Map() }),
    );
    expect(result.sourceCheck).toBe('not_supported');
    expect(fetcher.requests).toEqual([]);
  });
});

describe('labels and claims', () => {
  it('a label report is never fixed', async () => {
    const { result } = await check(105);
    const final = votes(publishedVotes());
    expect(recordReportResolution(result, report(105), final)).toMatchObject({
      source_check: 'supported',
      official_value: null,
      result: 'not_supported',
    });
    const differs: RecordCheckResult = {
      ...result,
      sourceCheck: 'source_differs',
      officialValue: { option: 'no' },
    };
    expect(recordReportResolution(differs, report(105), final)).toMatchObject({
      official_value: null,
      result: 'not_supported',
    });
  });

  it('a claim report without a measure key is not_supported with no fetch', async () => {
    const { result, requests } = await check(108);
    expect(result.sourceCheck).toBe('not_supported');
    expect(requests).toEqual([]);
  });

  it('a claim report naming a measure on the page is supported', async () => {
    expect((await check(109)).result.sourceCheck).toBe('supported');
  });
});

describe('quotes', () => {
  it('a quote absent from its own source page is source_differs and removed', async () => {
    const { result } = await check(110);
    expect(result).toMatchObject({ sourceCheck: 'source_differs', goneQuoteKey: QUOTE_KEY });
    const applied = applyRecordCorrections(
      {
        labels: labels(),
        memberVotes: [],
        quotes: [QUOTE],
        rollCalls: ROLL_CALLS,
        families: FAMILIES,
      },
      [],
      { labelOverrides: [], corrections: [] },
      [],
      new Set([QUOTE_KEY]),
    );
    expect(applied.quotes).toEqual([]);
    expect([...applied.removedQuotes]).toEqual([QUOTE_KEY]);
  });

  it('a quote present is supported', async () => {
    const { result } = await check(111);
    expect(result).toMatchObject({ sourceCheck: 'supported', goneQuoteKey: null });
  });

  it('a quote absent from another page of the person is not_supported and kept', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = recordsContext(bucket);
    const moved = { ...QUOTE, source_url: 'https://fixture-member-1.example.test/older' };
    const result = await checkRecordReport(
      ctx,
      report(110),
      checkContext({ quotes: new Map([[QUOTE_KEY, moved]]) }),
    );
    expect(result).toMatchObject({ sourceCheck: 'not_supported', goneQuoteKey: null });
  });

  it.each([
    [111, 'newer_statement', 'https://fixture-member-1.example.test/news/statement'],
    [110, 'not_theirs', QUOTE_URL],
  ])(
    'a person_quote report (%i, reason %s) queues an own_words entry for the cited page carrying nothing about the person',
    async (n, reason, url) => {
      expect(report(n).reason).toBe(reason);
      const bucket = createMemoryBucket();
      const { ctx } = recordsContext(bucket);
      await checkRecordReport(ctx, report(n), checkContext());
      const queue = await readLabelQueue(bucket);
      expect(queue).toHaveLength(1);
      expect(queue[0]).toMatchObject({
        kind: 'own_words',
        page_url: url,
        body: null,
        version_key: null,
        items: null,
        last_vote_on: null,
        attempt: 1,
        enqueued_at: '2026-12-04T12:00:00.000Z',
      });
      expect(JSON.stringify(queue)).not.toContain('Z900001');
      expect(await bucket.head(`cache/text/${queue[0]?.text_sha256 ?? ''}.txt.gz`)).not.toBeNull();
    },
  );

  it('a quote report whose page did not answer queues nothing', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = recordsContext(bucket, new Map());
    const result = await checkRecordReport(ctx, report(111), checkContext());
    expect(result.sourceCheck).toBe('unreachable');
    expect(await readLabelQueue(bucket)).toEqual([]);
  });
});

describe('unreachable pages', () => {
  it('an unreachable source gives unreachable', async () => {
    const { result, requests } = await check(112);
    expect(result.sourceCheck).toBe('unreachable');
    expect(requests).toEqual(['https://fixture-legislature.example.test/journal/missing.html']);
  });
});

describe('the measure label body hosts', () => {
  it('a label report on a measure is checked on the hosts of its body and of every body with a roll call on it', async () => {
    const bucket = createMemoryBucket();
    const { ctx, fetcher } = recordsContext(bucket);
    const senateCited: ReportExportRow = {
      ...report(105),
      source_url: 'https://www.senate.gov/fixture-hr2102',
    };
    const off = await checkRecordReport(ctx, senateCited, checkContext());
    expect(off.sourceCheck).toBe('host_not_allowed');
    const onHr2102 = ROLL_CALLS.filter((r) => r.measure_key === HR2102);
    const senateVoted = checkContext({
      rollCallsByMeasure: new Map([
        [HR2102, [...onHr2102, ...onHr2102.map((r) => ({ ...r, body_key: 'us-senate' }))]],
      ]),
    });
    const on = await checkRecordReport(ctx, senateCited, senateVoted);
    expect(on.sourceCheck).toBe('unreachable');
    expect(fetcher.requests).toEqual(['https://www.senate.gov/fixture-hr2102']);
  });
});
