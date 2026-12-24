import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseSampleCliArgs, runWeeklyAuditSample } from './sample-cli.ts';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('weekly blind audit sampler CLI', () => {
  it('validates CLI flags cleanly', () => {
    const parsed = parseSampleCliArgs([
      '--frame',
      '/tmp/frame.ndjson',
      '--out',
      '/tmp/out',
      '--seed',
      '2027-W05',
      '--per-stratum',
      '3',
      '--limit',
      '100',
    ]);
    expect(parsed).toEqual({
      frame: '/tmp/frame.ndjson',
      out: '/tmp/out',
      seed: '2027-W05',
      perStratum: 3,
      limit: 100,
      regression: null,
      reviews: null,
    });

    expect(() => parseSampleCliArgs(['--out', '/tmp/out', '--seed', '2027-W05'])).toThrow(
      '--frame is required',
    );
    expect(() => parseSampleCliArgs(['--frame', 'a', '--out', 'b', '--seed', 'bad seed!'])).toThrow(
      '--seed is required',
    );
  });

  it('draws a reproducible blind queue and computes 95% Wilson precision from reviews', async () => {
    const work = await mkdtemp(join(tmpdir(), 'sample-cli-'));
    dirs.push(work);

    const frameRows = [
      {
        key: 'oh-city-1',
        state: 'OH',
        kind: 'municipality',
        population: 900000,
        areaSqKm: 580,
        electorate: 'general',
        placed: true,
      },
      {
        key: 'oh-city-2',
        state: 'OH',
        kind: 'municipality',
        population: 190000,
        areaSqKm: 160,
        electorate: 'general',
        placed: true,
      },
      {
        key: 'oh-twp-1',
        state: 'OH',
        kind: 'township',
        population: 4500,
        areaSqKm: 60,
        electorate: 'general',
        placed: false,
      },
      {
        key: 'la-parish-1',
        state: 'LA',
        kind: 'county',
        population: 380000,
        areaSqKm: 440,
        electorate: 'general',
        placed: true,
      },
    ];
    const framePath = join(work, 'frame.ndjson');
    await writeFile(framePath, frameRows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

    const regPath = join(work, 'regression.txt');
    await writeFile(regPath, '# permanent hard case\noh-twp-1\n', 'utf8');

    const reviewsPath = join(work, 'reviews.ndjson');
    const reviewRows = [
      { key: 'oh-city-1', verdict: 'confirmed' },
      { key: 'oh-city-2', verdict: 'confirmed' },
      { key: 'oh-twp-1', verdict: 'missed_seat' },
      { key: 'la-parish-1', verdict: 'confirmed' },
    ];
    await writeFile(
      reviewsPath,
      reviewRows.map((r) => JSON.stringify(r)).join('\n') + '\n',
      'utf8',
    );

    const outDir = join(work, 'out');
    const result = await runWeeklyAuditSample({
      frame: framePath,
      out: outDir,
      seed: '2027-W05',
      perStratum: 2,
      limit: 3,
      regression: regPath,
      reviews: reviewsPath,
    });

    expect(result.frameCount).toBe(4);
    expect(result.drawnCount).toBe(4);
    expect(result.queueCount).toBe(3);
    expect(result.reviewsCount).toBe(4);
    expect(result.confirmedRate).toBe(0.75);
    expect(result.meetsStateProofTarget).toBe(false);

    const queueText = await readFile(join(outDir, 'blind-queue.ndjson'), 'utf8');
    const queue = queueText
      .trim()
      .split('\n')
      .map(
        (line) => JSON.parse(line) as { key: string; reason: string; reviewersRequired: number },
      );
    expect(queue).toHaveLength(3);
    expect(queue[0]).toMatchObject({
      key: 'oh-twp-1',
      reason: 'regression',
      reviewersRequired: 2,
    });

    const summary = await readFile(join(outDir, 'summary.md'), 'utf8');
    expect(summary).toContain('Weekly Blind Audit Sample (2027-W05)');
    expect(summary).toContain('| confirmed | 3 / 4 | 75.0% |');
  });
});
