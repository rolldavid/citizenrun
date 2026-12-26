import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { TestClock, makeFetcher, robotsAnswer } from '../../lib/fetch/test-fakes.ts';
import type { Handler } from '../../lib/fetch/test-fakes.ts';
import { repoRoot } from '../../lib/paths.ts';
import { createRunContext } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  EMPTY_CHANGE_ZIP_MAX_BYTES,
  IndivFieldCountError,
  checkClosedCycleIndivUnchanged,
  finishIndivState,
  foldIndivLine,
  foldIndivLines,
  indivChangeUrls,
  indivSource,
  newIndivState,
} from './indiv-stream.ts';
import type { IndivLine, IndivStreamResult, PlatformStreamOptions } from './indiv-stream.ts';
import type { ConduitEarmarkIndex } from '../../money/platforms.ts';

const FIXTURES = join(repoRoot(), 'pipeline', 'money', '__fixtures__', 'conduits');
const SYNTHETIC = readFileSync(join(FIXTURES, 'zz-indiv-synthetic.txt'), 'utf8');
const REDACTED = readFileSync(join(FIXTURES, 'indiv-redacted.txt'), 'utf8');
const PLATFORM_ROWS = readFileSync(
  join(repoRoot(), 'pipeline', 'money', '__fixtures__', 'platforms', 'zz-indiv-platform.txt'),
  'utf8',
);
const PLATFORM_CAMPAIGN = 'C99999101';
const PLATFORM = 'C99999801';
const PLATFORM_CONDUIT = 'C99999901';

// Committee ids of the links excerpt: two campaigns, a PAC named as conduit and a super PAC.
const CORNYN_CAMPAIGN = 'C00369033';
const SESSIONS_CAMPAIGN = 'C00303305';
const CONDUIT = 'C00363770';
const SUPER_PAC = 'C00843003';
const JOSH_FOR_JERSEY = 'C00573949';
const AIPAC_PAC = 'C00797670';

async function fold(
  text: string,
  superPacIds: ReadonlySet<string> = new Set([SUPER_PAC]),
  listedOrRuleMIds: ReadonlySet<string> = new Set(),
): Promise<IndivStreamResult> {
  const { index } = await indivSource();
  const state = newIndivState({ superPacIds, listedOrRuleMIds });
  await foldIndivLines(state, Readable.from([Buffer.from(text, 'utf8')]), index);
  return finishIndivState(state);
}

async function foldWithPlatforms(
  text: string,
  platforms: PlatformStreamOptions,
): Promise<IndivStreamResult> {
  const { index } = await indivSource();
  const state = newIndivState({
    superPacIds: new Set([SUPER_PAC]),
    listedOrRuleMIds: new Set(),
    platforms,
  });
  await foldIndivLines(state, Readable.from([Buffer.from(text, 'utf8')]), index);
  return finishIndivState(state);
}

/** The earmark index of the platform fixture: its first six rows, by amount and date. */
function fixtureIndex(): ConduitEarmarkIndex {
  const remaining = new Map<string, number>();
  for (const [cents, day] of [
    [25_000, '01'],
    [50_000, '02'],
    [100_000, '03'],
    [10_000, '04'],
    [200_000, '05'],
    [75_000, '06'],
  ] as const) {
    remaining.set(`${PLATFORM_CAMPAIGN}|${String(cents)}|2026-09-${day}`, 1);
  }
  return { remaining, pending: new Set() };
}

function platformOptions(earmarks: ConduitEarmarkIndex = fixtureIndex()): PlatformStreamOptions {
  return {
    platformIds: new Set([PLATFORM]),
    coveredCampaigns: new Set([PLATFORM_CAMPAIGN]),
    earmarks,
  };
}

function linesOf(text: string): string[] {
  return text.split('\n').filter((line) => line !== '');
}

describe('the indiv stream fold', () => {
  it('the field list is the verified 21 fields of fec-indiv', async () => {
    const { index } = await indivSource();
    expect(index.count).toBe(21);
  });

  it('the synthetic excerpt streams to the hand-worked pair sums', async () => {
    const result = await fold(SYNTHETIC);
    expect(result.pairs15e).toEqual([
      { recipient: SESSIONS_CAMPAIGN, conduit: CONDUIT, cents: 100_000, rows: 1 },
      { recipient: CORNYN_CAMPAIGN, conduit: CONDUIT, cents: 75_000, rows: 2 },
    ]);
    expect(result.pairs24).toEqual([
      { conduit: CONDUIT, recipient: SESSIONS_CAMPAIGN, cents: 20_000, rows: 1 },
      { conduit: CONDUIT, recipient: CORNYN_CAMPAIGN, cents: 30_000, rows: 1 },
    ]);
    expect(result.recipientCounts).toEqual([{ conduit: CONDUIT, recipients: 2 }]);
    expect(result.orgPairs).toEqual([
      { recipient: SUPER_PAC, orgName: 'FIXTURE CIVIC ORG', cents: 1_500_000 },
    ]);
    expect(result.fiveOrMore).toEqual([{ committeeId: SUPER_PAC, fiveOrMore: true }]);
    expect(result.counts).toEqual({ lines: 17, memoSkipped: 2, no15eConduitId: 1 });
  });

  it('no output field holds a name', async () => {
    const result = await fold(SYNTHETIC);
    const text = JSON.stringify(result);
    expect(text).not.toContain('Fixture Person');
    expect(text).not.toContain('Testville');
    expect(text).not.toContain('FIXTURE-');
    expect(text).not.toContain('EARMARK');
    for (const line of linesOf(SYNTHETIC)) {
      const fields = line.split('|');
      // Every NAME of an individual or a candidate; an organisation's name as filed is kept by design.
      if (fields[6] === 'IND' || fields[6] === 'CAN') {
        expect(text).not.toContain(fields[7]);
      }
    }
  });

  it('five distinct contributors to a super PAC set fiveOrMore and four do not', async () => {
    const lines = linesOf(SYNTHETIC).filter(
      (line) => line.startsWith(`${SUPER_PAC}|`) && line.split('|')[6] === 'IND',
    );
    expect(lines).toHaveLength(6); // five people, one of them twice
    const five = await fold(lines.join('\n'));
    expect(five.fiveOrMore).toEqual([{ committeeId: SUPER_PAC, fiveOrMore: true }]);
    const four = await fold(lines.filter((line) => !line.includes('Fixture Person 5')).join('\n'));
    expect(four.fiveOrMore).toEqual([{ committeeId: SUPER_PAC, fiveOrMore: false }]);
  });

  it('one person across five different ZIP codes does not set fiveOrMore, while five different names do', async () => {
    const sample = linesOf(SYNTHETIC).find(
      (line) => line.startsWith(`${SUPER_PAC}|`) && line.split('|')[6] === 'IND',
    );
    expect(sample).toBeDefined();
    const withPerson = (name: string, zip: string): string => {
      const parts = (sample ?? '').split('|');
      parts[7] = name;
      parts[10] = zip;
      return parts.join('|');
    };
    const zips = ['98101', '98102', '98103', '98104', '98105'];
    const samePersonFiveZips = zips.map((zip, idx) =>
      withPerson(idx % 2 === 0 ? 'Fixture Person Same' : 'FIXTURE  PERSON SAME', zip),
    );
    expect((await fold(samePersonFiveZips.join('\n'))).fiveOrMore).toEqual([
      { committeeId: SUPER_PAC, fiveOrMore: false },
    ]);
    const fiveNamedPeople = zips.map((zip, idx) =>
      withPerson(`Fixture Person ${String(idx + 1)}`, zip),
    );
    expect((await fold(fiveNamedPeople.join('\n'))).fiveOrMore).toEqual([
      { committeeId: SUPER_PAC, fiveOrMore: true },
    ]);
  });

  it('a memo 15E row is skipped', async () => {
    const memo = linesOf(SYNTHETIC).filter((line) => line.split('|')[18] === 'X');
    const result = await fold(memo.join('\n'));
    expect(result.pairs15e).toEqual([]);
    expect(result.orgPairs).toEqual([]);
    expect(result.recipientCounts).toEqual([]);
    expect(result.counts).toEqual({ lines: 2, memoSkipped: 2, no15eConduitId: 0 });
  });

  it('a CAN entity never becomes an organisation pair', async () => {
    const can = linesOf(SYNTHETIC).filter((line) => line.split('|')[6] === 'CAN');
    expect(can).toHaveLength(1);
    const result = await fold(can.join('\n'));
    expect(result.orgPairs).toEqual([]);
    expect(result.fiveOrMore).toEqual([{ committeeId: SUPER_PAC, fiveOrMore: false }]);
  });

  it('an ORG contributor to a super PAC becomes an organisation pair under its filed name', async () => {
    const org = linesOf(SYNTHETIC).filter((line) => line.split('|')[6] === 'ORG');
    expect((await fold(org.join('\n'))).orgPairs).toEqual([
      { recipient: SUPER_PAC, orgName: 'FIXTURE CIVIC ORG', cents: 1_500_000 },
    ]);
    // Not a super PAC and not listed or rule-M: no pair.
    expect((await fold(org.join('\n'), new Set())).orgPairs).toEqual([]);
    // A rule-M committee's organisation contributors are paired too.
    expect((await fold(org.join('\n'), new Set(), new Set([SUPER_PAC]))).orgPairs).toHaveLength(1);
    // With allOrgPairs: true, every valid FEC committee's organisation contributors are paired.
    const { index } = await indivSource();
    const stateAll = newIndivState({
      superPacIds: new Set(),
      listedOrRuleMIds: new Set(),
      allOrgPairs: true,
    });
    await foldIndivLines(stateAll, Readable.from([Buffer.from(org.join('\n'), 'utf8')]), index);
    expect(finishIndivState(stateAll).orgPairs).toEqual([
      { recipient: SUPER_PAC, orgName: 'FIXTURE CIVIC ORG', cents: 1_500_000 },
    ]);
  });

  it('the redacted real excerpt parses with the verified field count and sums its 15E rows', async () => {
    const lines = linesOf(REDACTED);
    expect(lines).toHaveLength(30);
    for (const line of lines) {
      expect(line.split('|')).toHaveLength(21);
    }
    const result = await fold(REDACTED, new Set());
    expect(result.pairs15e).toEqual([
      { recipient: JOSH_FOR_JERSEY, conduit: AIPAC_PAC, cents: 4_410_000, rows: 30 },
    ]);
    expect(result.pairs24).toEqual([]);
    expect(result.recipientCounts).toEqual([{ conduit: AIPAC_PAC, recipients: 1 }]);
    expect(result.counts).toEqual({ lines: 30, memoSkipped: 0, no15eConduitId: 0 });
  });

  it('a line with one field fewer fails', async () => {
    const { index } = await indivSource();
    const state = newIndivState({ superPacIds: new Set(), listedOrRuleMIds: new Set() });
    const fields = (linesOf(SYNTHETIC)[0] ?? '').split('|');
    expect(() => {
      foldIndivLine(state, fields.slice(0, -1), index);
    }).toThrow(IndivFieldCountError);
    await expect(
      fold(`${linesOf(SYNTHETIC).slice(0, 2).join('\n')}\n${fields.slice(0, -1).join('|')}\n`),
    ).rejects.toBeInstanceOf(IndivFieldCountError);
  });

  it('a malformed conduit or recipient id makes no pair, and a 15E row with one counts as having no conduit id', async () => {
    const { index } = await indivSource();
    const line15e = linesOf(SYNTHETIC).find(
      (line) =>
        line.split('|')[5] === '15E' &&
        line.split('|')[15] === CONDUIT &&
        line.split('|')[18] !== 'X',
    );
    const line24 = linesOf(SYNTHETIC).find((line) =>
      ['24T', '24I'].includes(line.split('|')[5] ?? ''),
    );
    expect(line15e).toBeDefined();
    expect(line24).toBeDefined();
    const withOther = (line: string, other: string): string[] => {
      const fields = line.split('|');
      fields[15] = other;
      return fields;
    };
    const state = newIndivState({ superPacIds: new Set(), listedOrRuleMIds: new Set() });
    for (const other of ['C0036377', 'CO0363770', 'C003637700', '0363770']) {
      foldIndivLine(state, withOther(line15e ?? '', other), index);
      foldIndivLine(state, withOther(line24 ?? '', other), index);
    }
    const result = finishIndivState(state);
    expect(result.pairs15e).toEqual([]);
    expect(result.pairs24).toEqual([]);
    expect(result.recipientCounts).toEqual([]);
    expect(result.counts).toEqual({ lines: 8, memoSkipped: 0, no15eConduitId: 4 });
  });

  it('with no platforms option the stream result is unchanged', async () => {
    for (const text of [SYNTHETIC, PLATFORM_ROWS]) {
      const without = await fold(text);
      expect(Object.keys(without)).toEqual([
        'pairs15e',
        'pairs24',
        'orgPairs',
        'fiveOrMore',
        'recipientCounts',
        'counts',
      ]);
      const { platformRows, ...rest } = await foldWithPlatforms(text, platformOptions());
      expect(rest).toEqual(without);
      expect(platformRows).toBeDefined();
    }
    // The pre-platform sums of the synthetic excerpt, as before.
    expect((await fold(SYNTHETIC)).pairs15e).toEqual([
      { recipient: SESSIONS_CAMPAIGN, conduit: CONDUIT, cents: 100_000, rows: 1 },
      { recipient: CORNYN_CAMPAIGN, conduit: CONDUIT, cents: 75_000, rows: 2 },
    ]);
  });

  it('platform rows are folded and no output field holds a name', async () => {
    const result = await foldWithPlatforms(PLATFORM_ROWS, platformOptions());
    // Twelve rows, six matched; the other six and the negative row are the remainder.
    expect(result.platformRows).toEqual({
      totals: [
        {
          campaign: PLATFORM_CAMPAIGN,
          platform: PLATFORM,
          remainderCents: 365_000 - 50_000,
          remainderRows: 7,
          matchedRows: 6,
          matchedCents: 460_000,
        },
      ],
    });
    // The row naming the conduit itself is a 15E pair, never a platform row.
    expect(result.pairs15e).toContainEqual({
      recipient: PLATFORM_CAMPAIGN,
      conduit: PLATFORM_CONDUIT,
      cents: 100_000,
      rows: 1,
    });
    // An uncovered campaign or an unlisted platform keeps nothing.
    const uncovered = await foldWithPlatforms(PLATFORM_ROWS, {
      ...platformOptions(),
      coveredCampaigns: new Set([CORNYN_CAMPAIGN]),
    });
    expect(uncovered.platformRows).toEqual({ totals: [] });
    const text = JSON.stringify(result);
    expect(text).not.toContain('Fixture Person');
    expect(text).not.toContain('Testville');
    expect(text).not.toContain('FIXTURE-');
    expect(text).not.toContain('2026-09');
    for (const line of linesOf(PLATFORM_ROWS)) {
      expect(text).not.toContain(line.split('|')[7]);
    }
  });

  it('a memo 15E row to a platform is skipped', async () => {
    const memo = linesOf(PLATFORM_ROWS).filter((line) => line.split('|')[18] === 'X');
    expect(memo).toHaveLength(1);
    expect(memo[0]?.split('|')[15]).toBe(PLATFORM);
    const result = await foldWithPlatforms(memo.join('\n'), platformOptions());
    expect(result.platformRows).toEqual({ totals: [] });
    expect(result.counts).toEqual({ lines: 1, memoSkipped: 1, no15eConduitId: 0 });
  });

  it('finishing drops every pair map and set of the state', async () => {
    const { index } = await indivSource();
    const state = newIndivState({ superPacIds: new Set([SUPER_PAC]), listedOrRuleMIds: new Set() });
    for (const line of linesOf(SYNTHETIC)) {
      foldIndivLine(state, line.split('|'), index);
    }
    finishIndivState(state);
    expect(state.contributors.size).toBe(0);
    expect(state.recipients.size).toBe(0);
    expect(state.pairs15e.size + state.pairs24.size + state.orgPairs.size).toBe(0);
  });
});

describe('the contributor classifier hook (PIPE-money-categories)', () => {
  // Synthetic rows in the 21 fields of the fec-indiv entry.
  const row = (n: number, opts: { entity?: string; memo?: boolean; amount?: string } = {}) =>
    [
      SUPER_PAC,
      'A',
      'Q3',
      'P',
      '202610159999999999',
      '10',
      opts.entity ?? 'IND',
      `Fixture Person ${String(n)}`,
      'TESTVILLE',
      'ZZ',
      '00000',
      `FIXTURE EMPLOYER ${String(n)}`,
      `FIXTURE OCCUPATION ${String(n)}`,
      '09152026',
      opts.amount ?? '250',
      '',
      `FIXTURE-${String(n)}`,
      '1900001',
      opts.memo === true ? 'X' : '',
      '',
      String(4_000_000_000 + n),
    ].join('|');

  it('the hook sees the texts and the kept rows do not', async () => {
    const { index } = await indivSource();
    const seen: IndivLine[] = [];
    const state = newIndivState({
      superPacIds: new Set([SUPER_PAC]),
      listedOrRuleMIds: new Set(),
      onIndividual: (line) => seen.push(line),
    });
    const text = [
      row(1),
      row(2, { memo: true }),
      row(3, { entity: 'ORG' }),
      row(4, { memo: true, amount: 'n/a' }),
    ].join('\n');
    await foldIndivLines(state, Readable.from([Buffer.from(text, 'utf8')]), index);
    expect(seen).toEqual([
      {
        cmteId: SUPER_PAC,
        fileNum: 1_900_001,
        amendment: 'A',
        transactionType: '10',
        memo: false,
        amountCents: 25_000,
        date: '2026-09-15',
        employer: 'FIXTURE EMPLOYER 1',
        occupation: 'FIXTURE OCCUPATION 1',
        name: 'Fixture Person 1',
        zip: '00000',
      },
      expect.objectContaining({ name: 'Fixture Person 2', memo: true }),
    ]);
    const result = JSON.stringify(finishIndivState(state));
    for (const marker of ['Fixture Person 1', 'FIXTURE EMPLOYER', 'FIXTURE OCCUPATION', '00000']) {
      expect(result).not.toContain(marker);
    }
  });

  it('without the hook the fold is unchanged', async () => {
    const withHook = newIndivState({
      superPacIds: new Set([SUPER_PAC]),
      listedOrRuleMIds: new Set(),
      onIndividual: () => undefined,
    });
    const { index } = await indivSource();
    await foldIndivLines(withHook, Readable.from([Buffer.from(SYNTHETIC, 'utf8')]), index);
    expect(finishIndivState(withHook)).toEqual(await fold(SYNTHETIC));
  });
});

const TEST_ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'test-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

async function checkContext(handler: Handler) {
  const bucket = createMemoryBucket();
  const { log } = captureLogger();
  const made = await makeFetcher({
    bucket,
    log,
    clock: new TestClock('2026-12-15T13:07:00.000Z'),
    handler: (req, url) => {
      if (url.pathname === '/robots.txt') return robotsAnswer(url);
      return handler(req, url);
    },
  });
  const ctx = createRunContext({
    env: TEST_ENV,
    now: new Date('2026-12-15T13:07:00.000Z'),
    bucket,
    fetcher: made.fetcher,
    log,
  });
  return { ctx, requests: () => made.transport.pages().map((req) => `${req.method} ${req.url}`) };
}

describe('closed-cycle FEC change detection helper', () => {
  it('derives insert and delete change zip URLs beside indiv<yy>.zip', () => {
    expect(
      indivChangeUrls('https://www.fec.gov/files/bulk-downloads/<yyyy>/indiv<yy>.zip', 2024),
    ).toEqual({
      insert: 'https://www.fec.gov/files/bulk-downloads/2024/indiv24_insert.zip',
      delete: 'https://www.fec.gov/files/bulk-downloads/2024/indiv24_delete.zip',
    });
  });

  it('skips when both change zips exist with Content-Length <= 192 and main zip size matches', async () => {
    const { ctx, requests } = await checkContext((_req, url) => {
      if (url.pathname.endsWith('/indiv24.zip')) {
        return { status: 200, headers: { 'content-length': '999000' } };
      }
      if (url.pathname.endsWith('/indiv24_insert.zip')) {
        return { status: 200, headers: { 'content-length': String(EMPTY_CHANGE_ZIP_MAX_BYTES) } };
      }
      if (url.pathname.endsWith('/indiv24_delete.zip')) {
        return { status: 200, headers: { 'content-length': '120' } };
      }
      return { status: 404 };
    });
    const res = await checkClosedCycleIndivUnchanged(ctx, {
      cycle: 2024,
      currentCycle: 2026,
      hasPriorOutput: true,
      storedContentLength: 999_000,
      storedRuleVersion: 'v1',
      currentRuleVersion: 'v1',
    });
    expect(res).toEqual({
      unchanged: true,
      reason: 'empty_change_files',
      contentLength: 999_000,
      lastModified: null,
    });
    expect(requests()).toEqual([
      'HEAD https://www.fec.gov/files/bulk-downloads/2024/indiv24.zip',
      'HEAD https://www.fec.gov/files/bulk-downloads/2024/indiv24_insert.zip',
      'HEAD https://www.fec.gov/files/bulk-downloads/2024/indiv24_delete.zip',
    ]);
  });

  it('returns false immediately for open cycles, missing prior output, or rule version mismatch without HTTP calls', async () => {
    const { ctx, requests } = await checkContext(() => ({ status: 500 }));
    expect(
      (
        await checkClosedCycleIndivUnchanged(ctx, {
          cycle: 2026,
          currentCycle: 2026,
          hasPriorOutput: true,
          storedContentLength: 100,
          storedRuleVersion: 'v1',
          currentRuleVersion: 'v1',
        })
      ).reason,
    ).toBe('open_cycle');
    expect(
      (
        await checkClosedCycleIndivUnchanged(ctx, {
          cycle: 2024,
          currentCycle: 2026,
          hasPriorOutput: false,
          storedContentLength: 100,
          storedRuleVersion: 'v1',
          currentRuleVersion: 'v1',
        })
      ).reason,
    ).toBe('no_prior_output');
    expect(
      (
        await checkClosedCycleIndivUnchanged(ctx, {
          cycle: 2024,
          currentCycle: 2026,
          hasPriorOutput: true,
          storedContentLength: 100,
          storedRuleVersion: 'v1',
          currentRuleVersion: 'v2',
        })
      ).reason,
    ).toBe('rule_version_changed');
    expect(requests()).toEqual([]);
  });

  it('handles 404 change files via Content-Length comparison and falls back on network error', async () => {
    const ok2022 = await checkContext((_req, url) => {
      if (url.pathname.endsWith('/indiv22.zip')) {
        return { status: 200, headers: { 'content-length': '42000' } };
      }
      return { status: 404 };
    });
    expect(
      await checkClosedCycleIndivUnchanged(ok2022.ctx, {
        cycle: 2022,
        currentCycle: 2026,
        hasPriorOutput: true,
        storedContentLength: 42_000,
        storedRuleVersion: 'v1',
        currentRuleVersion: 'v1',
      }),
    ).toEqual({
      unchanged: true,
      reason: 'content_length_unchanged',
      contentLength: 42_000,
      lastModified: null,
    });

    const err2024 = await checkContext((_req, url) => {
      if (url.pathname.endsWith('/indiv24.zip')) {
        return { status: 200, headers: { 'content-length': '42000' } };
      }
      return 'network_error';
    });
    expect(
      await checkClosedCycleIndivUnchanged(err2024.ctx, {
        cycle: 2024,
        currentCycle: 2026,
        hasPriorOutput: true,
        storedContentLength: 42_000,
        storedRuleVersion: 'v1',
        currentRuleVersion: 'v1',
      }),
    ).toEqual({
      unchanged: false,
      reason: 'head_error',
      contentLength: 42_000,
      lastModified: null,
    });
  });
});
