import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { storedZip } from '../../../lib/zip.fixtures.ts';
import { scriptedRun } from '../../../sources/dataset.fixtures.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParsedFiling, PreviousSnapshot } from '../../types.ts';
import { fecParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  CN_COLUMNS,
  candidateIndex,
  candidateMasterUrl,
  fetchCandidateMaster,
  parseCandidateMaster,
  readCandidateMaster,
} from './candidate-master.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');

async function excerpt(): Promise<Uint8Array> {
  return (await readSavedSample(join(FIXTURES, 'cn26-excerpt.txt'))).bytes;
}

async function lineOf(candId: string): Promise<string> {
  const line = new TextDecoder()
    .decode(await excerpt())
    .split('\n')
    .find((text) => text.startsWith(`${candId}|`));
  if (line === undefined) {
    throw new Error('the excerpt has no such line');
  }
  return `${line}\n`;
}

function rowOf(rows: readonly ParsedFiling[], candId: string): ParsedFiling {
  const found = rows.find(
    (row) => row.row.source_url === `https://www.fec.gov/data/candidate/${candId}/`,
  );
  if (found === undefined) {
    throw new Error('no row with that candidate page');
  }
  return found;
}

const ADDRESS_VALUES = ['123 Fixture St', 'Testville', 'ZZ', '00000'];

describe('the candidate master', () => {
  it('has the columns of the header file', () => {
    expect(CN_COLUMNS).toHaveLength(15);
    expect(CN_COLUMNS.slice(10)).toEqual([
      'CAND_ST1',
      'CAND_ST2',
      'CAND_CITY',
      'CAND_ST',
      'CAND_ZIP',
    ]);
  });

  it('reads the saved excerpt: House and Senate rows of the cycle year', async () => {
    const result = parseCandidateMaster(await excerpt(), fecParseContext);
    expect(result.errors).toBe(0);
    for (const row of result.rows) {
      expect(AllowedFilingRowSchema.parse(row.row)).toEqual(row.row);
      expect(row.row.status).toBe('committee_registered');
      expect(row.row.filed_on).toBeNull();
    }
    // 20 lines: one presidential, one Guam, four of other election years are skipped; the two ids
    // of one candidate are one row; 14 rows remain.
    expect(
      result.rows.map((row) => [
        row.row.office_text,
        row.officeHint,
        row.row.election_date,
        row.electionKind,
        row.row.party,
      ]),
    ).toEqual([
      [
        'H|DC|00',
        'dc-district-of-columbia-u-s-representative-delegate-district-at-large',
        '2026-11-03',
        'general',
        'democratic',
      ],
      [
        'H|NC|02',
        'nc-north-carolina-u-s-representative-congressional-district-2',
        '2026-03-03',
        'primary',
        'democratic',
      ],
      [
        'H|NC|03',
        'nc-north-carolina-u-s-representative-congressional-district-3',
        '2026-03-03',
        'primary',
        'republican',
      ],
      [
        'H|WA|01',
        'wa-washington-u-s-representative-congressional-district-1',
        '2026-08-04',
        'primary',
        'democratic',
      ],
      [
        'H|AK|00',
        'ak-alaska-u-s-representative-congressional-district-at-large',
        '2026-11-03',
        'general',
        null,
      ],
      [
        'H|AK|00',
        'ak-alaska-u-s-representative-congressional-district-at-large',
        '2026-11-03',
        'general',
        'republican',
      ],
      [
        'H|NC|04',
        'nc-north-carolina-u-s-representative-congressional-district-4',
        '2026-03-03',
        'primary',
        'republican',
      ],
      [
        'H|NC|04',
        'nc-north-carolina-u-s-representative-congressional-district-4',
        '2026-03-03',
        'primary',
        'democratic',
      ],
      [
        'H|NC|09',
        'nc-north-carolina-u-s-representative-congressional-district-9',
        '2026-03-03',
        'primary',
        'republican',
      ],
      [
        'H|DC|00',
        'dc-district-of-columbia-u-s-representative-delegate-district-at-large',
        '2026-11-03',
        'general',
        null,
      ],
      [
        'H|NC|04',
        'nc-north-carolina-u-s-representative-congressional-district-4',
        '2026-03-03',
        'primary',
        'libertarian',
      ],
      [
        'H|NC|10',
        'nc-north-carolina-u-s-representative-congressional-district-10',
        '2026-03-03',
        'primary',
        'libertarian',
      ],
      [
        'H|WA|01',
        'wa-washington-u-s-representative-congressional-district-1',
        '2026-08-04',
        'primary',
        'republican',
      ],
      ['S|NC|', 'nc-north-carolina-u-s-senator-class-2', '2026-03-03', 'primary', 'libertarian'],
    ]);
    expect(result.partyLabels).toEqual(['DEM', 'LIB', 'N', 'OTH', 'REP']);
  });

  it('the header check refuses a file with a different column count', async () => {
    const line = await lineOf('H2NC06114');
    expect(() =>
      parseCandidateMaster(Buffer.from(line.replace('|00000\n', '\n')), fecParseContext),
    ).toThrow(FilingFormatError);
    expect(() =>
      parseCandidateMaster(Buffer.from(line.replace('\n', '|X\n')), fecParseContext),
    ).toThrow(FilingFormatError);
  });

  it('a presidential row is skipped', async () => {
    const result = parseCandidateMaster(Buffer.from(await lineOf('P00001099')), fecParseContext);
    expect(result).toMatchObject({ rows: [], errors: 0 });
  });

  it('a row of another cycle is skipped', async () => {
    for (const candId of ['H0WA01124', 'S2NC00307', 'S0WA00407']) {
      const result = parseCandidateMaster(Buffer.from(await lineOf(candId)), fecParseContext);
      expect(result).toMatchObject({ rows: [], errors: 0 });
    }
    // The same 2028 line is read in the 2028 cycle.
    const [row] = parseCandidateMaster(Buffer.from(await lineOf('S2NC00307')), {
      ...fecParseContext,
      today: '2027-06-01',
      checkedAt: '2027-06-01T12:00:00.000Z',
    }).rows;
    expect(row?.row.office_text).toBe('S|NC|00');
  });

  it('a territory is skipped', async () => {
    const result = parseCandidateMaster(Buffer.from(await lineOf('H2GU01031')), fecParseContext);
    expect(result).toMatchObject({ rows: [], errors: 0 });
  });

  it('the output rows hold no address-shaped value', async () => {
    const { rows } = parseCandidateMaster(await excerpt(), fecParseContext);
    expectNoPersonalData(rows);
    const text = JSON.stringify(rows);
    for (const value of ADDRESS_VALUES) {
      expect(text).not.toContain(value);
    }
    // The records the reader keeps have no address field either.
    const records = JSON.stringify(readCandidateMaster(await excerpt()));
    for (const value of ADDRESS_VALUES) {
      expect(records).not.toContain(value);
    }
  });

  it('name parts of five rows', async () => {
    const { rows } = parseCandidateMaster(await excerpt(), fecParseContext);
    const parts = (candId: string) => {
      const { row } = rowOf(rows, candId);
      return [row.name, row.first_name, row.middle_name, row.last_name, row.suffix];
    };
    expect(parts('H0DC00058')).toEqual([
      'NORTON, ELEANOR HOLMES',
      'ELEANOR',
      'HOLMES',
      'NORTON',
      null,
    ]);
    expect(parts('H2NC08185')).toEqual(['HUDSON, RICHARD L. JR.', 'RICHARD', 'L.', 'HUDSON', 'jr']);
    expect(parts('H2AK01083')).toEqual(['BEGICH, NICHOLAS III', 'NICHOLAS', null, 'BEGICH', 'iii']);
    expect(parts('H0WA08046')).toEqual(['DELBENE, SUZAN K', 'SUZAN', 'K', 'DELBENE', null]);
    expect(parts('S0NC00335')).toEqual(['BRAY, SHANNON', 'SHANNON', null, 'BRAY', null]);
  });

  it('two candidate ids of one candidate are one filing', async () => {
    const both = `${await lineOf('H2NC06106')}${await lineOf('H4NC02150')}`;
    const result = parseCandidateMaster(Buffer.from(both), fecParseContext);
    expect(result.rows.map((row) => row.row.source_url)).toEqual([
      'https://www.fec.gov/data/candidate/H2NC06106/',
    ]);
    expect(result.errors).toBe(0);
  });

  it('a zipped copy reads as its text member', async () => {
    const body = await excerpt();
    const zipped = storedZip([{ name: 'cn.txt', data: body }]);
    expect(parseCandidateMaster(zipped, fecParseContext)).toEqual(
      parseCandidateMaster(body, fecParseContext),
    );
  });

  it('indexes the candidates of the cycle year by id', async () => {
    const records = readCandidateMaster(await excerpt());
    const index = candidateIndex(records, 2026);
    expect(index.get('H2NC06114')).toEqual({
      kind: 'H',
      state: 'NC',
      district: '04',
      party: 'democratic',
    });
    expect(index.get('S0NC00335')).toEqual({
      kind: 'S',
      state: 'NC',
      district: null,
      party: 'libertarian',
    });
    expect(index.has('S2NC00307')).toBe(false);
    expect(index.has('P00001099')).toBe(false);
    expect(candidateIndex(records, null).has('S2NC00307')).toBe(true);
  });
});

describe('the candidate master fetch', () => {
  const NOW = new Date('2026-12-07T12:00:00.000Z');
  const CN28 = 'https://www.fec.gov/files/bulk-downloads/2028/cn28.zip';

  it('the cycle file is downloaded into raw/filings with its validators', async () => {
    expect(candidateMasterUrl(2028)).toBe(CN28);
    const zip = storedZip([{ name: 'cn.txt', data: await excerpt() }]);
    const { ctx, fetcher, bucket } = scriptedRun(
      (url) =>
        url === CN28
          ? {
              kind: 'body',
              contentType: 'application/zip',
              body: zip,
              etag: '"fixture-etag"',
              lastModified: 'Sun, 06 Dec 2026 06:39:48 GMT',
            }
          : undefined,
      NOW,
    );
    const snapshot = await fetchCandidateMaster({
      run: ctx,
      parse: fecParseContext,
      previous: null,
    });
    expect(
      fetcher.requests.map((request) => [request.mode, request.url, request.req.class]),
    ).toEqual([['download', CN28, 'dataset']]);
    expect(fetcher.requests[0]?.req.conditional).toBeUndefined();
    expect(snapshot?.bodyKey).toBe('raw/filings/US/2026-12-07/fec/120000Z.zip');
    expect(snapshot).toMatchObject({ url: CN28, etag: '"fixture-etag"' });
    expect(Buffer.from((await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? [])).toEqual(zip);
    const sidecar = await bucket.getJson(
      'raw/filings/US/2026-12-07/fec/120000Z.json',
      FilingSidecarSchema,
    );
    expect(sidecar).toMatchObject({ url: CN28, etag: '"fixture-etag"' });
  });

  it('sends the stored validators and an unchanged file is not modified', async () => {
    const previous: PreviousSnapshot = {
      url: CN28,
      rawKey: 'raw/filings/US/2026-12-06/fec/092900Z.zip',
      sha256: 'a'.repeat(64),
      etag: '"fixture-etag"',
      lastModified: 'Sun, 06 Dec 2026 06:39:48 GMT',
      fetchedAt: '2026-12-06T09:29:00.000Z',
    };
    const { ctx, fetcher } = scriptedRun(() => ({ kind: 'not_modified', finalUrl: CN28 }), NOW);
    expect(await fetchCandidateMaster({ run: ctx, parse: fecParseContext, previous })).toBeNull();
    expect(fetcher.requests[0]?.req.conditional).toEqual({
      etag: '"fixture-etag"',
      lastModified: 'Sun, 06 Dec 2026 06:39:48 GMT',
    });
  });

  it('validators of another file are not sent', async () => {
    const previous: PreviousSnapshot = {
      url: 'https://www.fec.gov/files/bulk-downloads/2026/cn26.zip',
      rawKey: 'raw/filings/US/2026-11-01/fec/092900Z.zip',
      sha256: 'a'.repeat(64),
      etag: '"older"',
      lastModified: null,
      fetchedAt: '2026-11-01T09:29:00.000Z',
    };
    const { ctx, fetcher } = scriptedRun(
      () => ({ kind: 'body', contentType: 'application/zip', body: storedZip([]) }),
      NOW,
    );
    await fetchCandidateMaster({ run: ctx, parse: fecParseContext, previous });
    expect(fetcher.requests[0]?.req.conditional).toBeUndefined();
  });

  it('the cycle follows the Pago Pago date', async () => {
    const urls: string[] = [];
    for (const now of ['2028-11-08T05:00:00Z', '2028-11-08T11:00:00Z']) {
      const { ctx, fetcher } = scriptedRun(
        () => ({ kind: 'body', contentType: 'application/zip', body: storedZip([]) }),
        new Date(now),
      );
      await fetchCandidateMaster({ run: ctx, parse: fecParseContext, previous: null });
      urls.push(...fetcher.requests.map((request) => request.url));
    }
    expect(urls).toEqual([
      'https://www.fec.gov/files/bulk-downloads/2028/cn28.zip',
      'https://www.fec.gov/files/bulk-downloads/2030/cn30.zip',
    ]);
  });

  it('reads the current period file while the cycle file is not posted, with its validators', async () => {
    const CN26 = 'https://www.fec.gov/files/bulk-downloads/2026/cn26.zip';
    const previous: PreviousSnapshot = {
      url: CN26,
      rawKey: 'raw/filings/US/2026-12-06/fec/092900Z.zip',
      sha256: 'a'.repeat(64),
      etag: '"fixture-etag"',
      lastModified: null,
      fetchedAt: '2026-12-06T09:29:00.000Z',
    };
    const zip = storedZip([{ name: 'cn.txt', data: await excerpt() }]);
    const { ctx, fetcher } = scriptedRun(
      (url) =>
        url === CN26 ? { kind: 'body', contentType: 'application/zip', body: zip } : undefined,
      NOW,
    );
    const snapshot = await fetchCandidateMaster({ run: ctx, parse: fecParseContext, previous });
    expect(fetcher.requests.map((request) => request.url)).toEqual([CN28, CN26]);
    expect(fetcher.requests[0]?.req.conditional).toBeUndefined();
    expect(fetcher.requests[1]?.req.conditional).toEqual({
      etag: '"fixture-etag"',
      lastModified: null,
    });
    expect(snapshot).toMatchObject({ url: CN26 });
  });

  it('reads the cycle file once it is posted, never the previous period', async () => {
    const { ctx, fetcher } = scriptedRun(
      (url) =>
        url === CN28
          ? { kind: 'body', contentType: 'application/zip', body: storedZip([]) }
          : undefined,
      NOW,
    );
    const snapshot = await fetchCandidateMaster({
      run: ctx,
      parse: fecParseContext,
      previous: null,
    });
    expect(fetcher.requests.map((request) => request.url)).toEqual([CN28]);
    expect(snapshot).toMatchObject({ url: CN28 });
  });

  it('fails when neither period file is posted', async () => {
    const { ctx, fetcher } = scriptedRun(() => undefined, NOW);
    await expect(
      fetchCandidateMaster({ run: ctx, parse: fecParseContext, previous: null }),
    ).rejects.toMatchObject({ name: 'FilingFetchError', reason: 'fetch_failed' });
    expect(fetcher.requests).toHaveLength(2);
  });

  it('a refusal of the cycle file is not a reason to read the previous period', async () => {
    const { ctx, fetcher } = scriptedRun(() => ({ kind: 'challenge', status: 403 }), NOW);
    await expect(
      fetchCandidateMaster({ run: ctx, parse: fecParseContext, previous: null }),
    ).rejects.toMatchObject({ name: 'FilingFetchError', reason: 'challenge' });
    expect(fetcher.requests).toHaveLength(1);
  });

  it('maps the fetch layer refusals', async () => {
    const answers = [
      [{ kind: 'disallowed', reason: 'blocked_host' }, 'disallowed'],
      [{ kind: 'challenge', status: 403 }, 'challenge'],
      [{ kind: 'error', status: null, reason: 'network' }, 'fetch_failed'],
    ] as const;
    for (const [answer, reason] of answers) {
      const { ctx } = scriptedRun(() => answer, NOW);
      await expect(
        fetchCandidateMaster({ run: ctx, parse: fecParseContext, previous: null }),
      ).rejects.toMatchObject({ name: 'FilingFetchError', reason });
    }
  });

  it('logs a missing-file warning on January 10 when the new cycle file is still unposted', async () => {
    const CN26 = 'https://www.fec.gov/files/bulk-downloads/2026/cn26.zip';
    const zip = storedZip([{ name: 'cn.txt', data: await excerpt() }]);
    const { ctx } = scriptedRun(
      (url) =>
        url === CN26 ? { kind: 'body', contentType: 'application/zip', body: zip } : undefined,
      new Date('2027-01-10T12:00:00.000Z'),
    );
    const warnings: { event: string; fields: Record<string, unknown> }[] = [];
    const loggedCtx = {
      ...ctx,
      log: {
        ...ctx.log,
        warn: (event: string, fields: Record<string, unknown> = {}) => {
          warnings.push({ event, fields });
        },
      },
    };
    const snapshot = await fetchCandidateMaster({
      run: loggedCtx,
      parse: fecParseContext,
      previous: null,
    });
    expect(snapshot).toMatchObject({ url: CN26 });
    expect(warnings).toContainEqual({
      event: 'fec.cycle_file_missing',
      fields: expect.objectContaining({
        source: 'fec',
        prefix: 'cn',
        cycle: 2028,
        expectedBy: '2027-01-10',
        today: '2027-01-10',
      }),
    });
  });

  it('holds removals when an empty early 2028 file would drop 183 prior registered candidates', async () => {
    const CN26 = 'https://www.fec.gov/files/bulk-downloads/2026/cn26.zip';
    const lines183 = Array.from(
      { length: 183 },
      (_, i) =>
        `H8ZZ${String(10_000 + i)}|CANDIDATE ${String(i + 1)}, FIXTURE|DEM|2028|NC|H|01|C|C|C${String(10_000_000 + i)}|123 MAIN ST||TESTVILLE|ZZ|00000`,
    ).join('\n');
    const prevZip = storedZip([{ name: 'cn.txt', data: Buffer.from(`${lines183}\n`) }]);
    const empty28Zip = storedZip([{ name: 'cn.txt', data: Buffer.from('') }]);
    const { ctx, bucket } = scriptedRun(
      (url) =>
        url === CN28
          ? { kind: 'body', contentType: 'application/zip', body: empty28Zip }
          : undefined,
      new Date('2027-01-05T12:00:00.000Z'),
    );
    const prevKey = 'raw/filings/US/2027-01-04/fec/092900Z.zip';
    await bucket.putBytes(prevKey, prevZip, 'application/zip');
    const warnings: { event: string; fields: Record<string, unknown> }[] = [];
    const loggedCtx = {
      ...ctx,
      log: {
        ...ctx.log,
        warn: (event: string, fields: Record<string, unknown> = {}) => {
          warnings.push({ event, fields });
        },
      },
    };
    const previous: PreviousSnapshot = {
      url: CN26,
      rawKey: prevKey,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2027-01-04T09:29:00.000Z',
    };
    const result = await fetchCandidateMaster({ run: loggedCtx, parse: fecParseContext, previous });
    expect(result).toBeNull();
    expect(warnings).toContainEqual({
      event: 'fec.early_cycle_file_held',
      fields: expect.objectContaining({
        cycle: 2028,
        previousCandidates: 183,
        currentCandidates: 0,
        holdDays: 1,
      }),
    });
  });
});
