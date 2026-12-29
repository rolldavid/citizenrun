import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  GA_ACCG_MAY_2026_URL,
  GA_OPENELECTIONS_JUN_2024_RUNOFF_URL,
  GA_OPENELECTIONS_MAY_2024_URL,
  extractGaSuperiorCourtJudges,
  parseGaAccgCsv,
  parseGaData,
  parseGaSuperiorCourtTitle,
} from '../state-results/ga.ts';
import {
  GA_SUPERIOR_JUDGES,
  buildGaSuperiorJudgeRows,
  readGaSuperiorJudges,
} from './ga-superior-judges.ts';

describe('ga-superior-judges', () => {
  it('normalizes misspellings, aliases, Spanish tails, and rejects Clerk of Superior Court', () => {
    expect(
      parseGaSuperiorCourtTitle('Judge - Superior Court - Alcovy Judicial Circut (Foster)'),
    ).toMatchObject({
      circuitKey: 'alcovy',
      circuitName: 'Alcovy',
      seatTag: 'Foster',
    });
    expect(
      parseGaSuperiorCourtTitle('Judge - Superior Court - Chattachoochee (Martin, Sr.)'),
    ).toMatchObject({
      circuitKey: 'chattahoochee',
      circuitName: 'Chattahoochee',
      normalizedSeatKey: 'martin',
    });
    expect(
      parseGaSuperiorCourtTitle('Judge - Superior Court - Ogechee Judicial Circuit (Peed)'),
    ).toMatchObject({
      circuitKey: 'ogeechee',
      circuitName: 'Ogeechee',
    });
    expect(
      parseGaSuperiorCourtTitle('Judge - Superior Court - Stone Mountain Judicial Circuit (Tang)'),
    ).toMatchObject({
      circuitKey: 'dekalb',
      circuitName: 'DeKalb',
    });
    expect(
      parseGaSuperiorCourtTitle('Judge - Superior Court - Mountain Judicial Circuit (Jones, III)'),
    ).toMatchObject({
      circuitKey: 'mountain',
      normalizedSeatKey: 'jones',
    });
    expect(
      parseGaSuperiorCourtTitle('Judge - Superior Court - Lookout Mountain (Arnt)'),
    ).toMatchObject({
      circuitKey: 'lookout mountain',
    });
    expect(
      parseGaSuperiorCourtTitle('Judge - Superior Court - Eastern Judicial Circuit (Bass)'),
    ).toMatchObject({
      circuitKey: 'eastern',
    });
    expect(
      parseGaSuperiorCourtTitle('Judge - Superior Court - Northeastern Judicial Circuit (Fuller)'),
    ).toMatchObject({
      circuitKey: 'northeastern',
    });
    expect(parseGaSuperiorCourtTitle('Special Election - Clerk of Superior Court')).toBeNull();
  });

  it('extracts Superior Court judges from real redacted 2024 OpenElections and 2026 ACCG fixtures', async () => {
    const fixDir = join(import.meta.dirname, '__fixtures__', 'sc-ga-spring-winners');
    const may2024Tallies = parseGaData(
      await readFile(join(fixDir, 'ga-2024-may-superior-court-sample.json')),
    );
    const jun2024RunoffTallies = parseGaData(
      await readFile(join(fixDir, 'ga-2024-jun-runoff-superior-court-sample.json')),
    );
    const may2026Tallies = parseGaAccgCsv(
      await readFile(join(fixDir, 'ga-2026-may-accg-superior-court-sample.csv')),
    );

    const winners = extractGaSuperiorCourtJudges({
      may2024Tallies,
      jun2024RunoffTallies,
      may2026Tallies,
    });

    // 12 May 2024 contests (8 decided in May + 4 resolved via June 2024 runoff).
    const y2024 = winners.filter((w) => w.electionYear === 2024);
    expect(y2024).toHaveLength(12);
    expect(y2024.filter((w) => w.decidedIn === 'nonpartisan_runoff')).toHaveLength(4);
    expect(y2024.some((w) => w.circuitKey === 'dekalb')).toBe(true);
    expect(y2024.some((w) => w.circuitKey === 'chattahoochee')).toBe(true);
    expect(y2024.some((w) => w.circuitKey === 'ogeechee')).toBe(true);
    expect(y2024.some((w) => w.circuitKey === 'mountain')).toBe(true);
    expect(y2024.some((w) => w.circuitKey === 'lookout mountain')).toBe(true);
    expect(y2024.some((w) => w.circuitKey === 'eastern')).toBe(true);
    expect(y2024.some((w) => w.circuitKey === 'northeastern')).toBe(true);

    // 2026 ACCG: Macon Mincey III/Mincey and Raymond III/Raymond collapse to 2 judges (not 4),
    // plus Clayton (Mason), Gwinnett (Hutchinson), and DeKalb (A. Jackson) = 5 judges; Clerk excluded.
    const y2026 = winners.filter((w) => w.electionYear === 2026);
    expect(y2026).toHaveLength(5);
    expect(y2026.filter((w) => w.circuitKey === 'macon')).toHaveLength(2);

    // Clayton (Mason) and Gwinnett (Hutchinson) take the vote-winner, never the bracketed seat tag.
    const clayton = y2026.find((w) => w.circuitKey === 'clayton');
    expect(clayton?.seatTag).toBe('Mason');
    expect(clayton?.winnerVotes).toBe(25414);
    const gwinnett = y2026.find((w) => w.circuitKey === 'gwinnett');
    expect(gwinnett?.seatTag).toBe('Hutchinson');
    expect(gwinnett?.winnerVotes).toBe(74609);

    const built = buildGaSuperiorJudgeRows(
      { may2024Tallies, jun2024RunoffTallies, may2026Tallies },
      '2026-12-27',
    );
    expect(built.rows).toHaveLength(17);
    expect(built.droppedContact).toBe(0);
    expect(built.rows.every((r) => r.directory === GA_SUPERIOR_JUDGES.key)).toBe(true);
    expect(built.rows.every((r) => r.unit.kind === null)).toBe(true);
    expect(built.rows.every((r) => !/@|\b\d{3}[-.)]\s*\d{3}[-.]\d{4}\b/u.test(r.quote))).toBe(true);
  });

  it('guards against truncated 2024 exports and reads 2026-only cleanly when 2024 fails', async () => {
    const fixDir = join(import.meta.dirname, '__fixtures__', 'sc-ga-spring-winners');
    const may24Bytes = await readFile(join(fixDir, 'ga-2024-may-superior-court-sample.json'));
    const jun24Bytes = await readFile(
      join(fixDir, 'ga-2024-jun-runoff-superior-court-sample.json'),
    );
    const may26Bytes = await readFile(join(fixDir, 'ga-2026-may-accg-superior-court-sample.csv'));

    const makeFetcher = (include2024: boolean): Pick<Fetcher, 'stream'> => ({
      async stream(request, consumer) {
        let bytes: Buffer | null = null;
        if (request.url === GA_OPENELECTIONS_MAY_2024_URL && include2024) bytes = may24Bytes;
        else if (request.url === GA_OPENELECTIONS_JUN_2024_RUNOFF_URL && include2024)
          bytes = jun24Bytes;
        else if (request.url === GA_ACCG_MAY_2026_URL) bytes = may26Bytes;
        if (bytes === null) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: 'application/octet-stream',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: request.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    });

    // Small 12-contest 2024 fixture triggers the >= 135 2024 contest guard.
    const truncated = await readGaSuperiorJudges({
      today: '2026-12-27',
      fetcher: makeFetcher(true),
    } as unknown as RunContext);
    expect(truncated.kind).toBe('format');

    // When only ACCG 2026 loads, 2026 rows still succeed cleanly.
    const only2026 = await readGaSuperiorJudges({
      today: '2026-12-27',
      fetcher: makeFetcher(false),
    } as unknown as RunContext);
    expect(only2026.kind).toBe('ok');
    if (only2026.kind === 'ok') {
      expect(only2026.rows).toHaveLength(5);
    }
  });
});
