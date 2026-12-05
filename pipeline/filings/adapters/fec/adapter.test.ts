import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { storedZip } from '../../../lib/zip.fixtures.ts';
import { scriptedRun } from '../../../sources/dataset.fixtures.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { filingKey } from '../../filing-key.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext, ParsedFiling } from '../../types.ts';
import { fecParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { createFec, fecAdapter, fecCycle, parseFec } from './adapter.ts';
import { FEC_PARTY_CODES } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');

async function fixture(name: string): Promise<Uint8Array> {
  return (await readSavedSample(join(FIXTURES, name))).bytes;
}

async function excerptLines(): Promise<string[]> {
  return new TextDecoder()
    .decode(await fixture('weball-excerpt.txt'))
    .split('\n')
    .filter((line) => line !== '');
}

/** The lines of the excerpt whose CAND_ID is `candId`. */
async function lineOf(candId: string): Promise<Uint8Array> {
  const line = (await excerptLines()).find((text) => text.startsWith(`${candId}|`));
  if (line === undefined) {
    throw new Error('the excerpt has no such line');
  }
  return Buffer.from(`${line}\n`);
}

function rowOf(rows: readonly ParsedFiling[], url: string): ParsedFiling {
  const found = rows.find((row) => row.row.source_url === url);
  if (found === undefined) {
    throw new Error('no row with that candidate page');
  }
  return found;
}

const NC_HOUSE_4 = 'nc-north-carolina-u-s-representative-congressional-district-4';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the FEC adapter', () => {
  it('reads the saved file', async () => {
    const result = parseFec(await fixture('weball-excerpt.txt'), fecParseContext);
    expect(result.errors).toBe(0);
    for (const row of result.rows) {
      expect(AllowedFilingRowSchema.parse(row.row)).toEqual(row.row);
    }
    // 18 lines: a presidential line and a Guam line are skipped; 16 House and Senate rows remain.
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
        'H|AK|00',
        'ak-alaska-u-s-representative-congressional-district-at-large',
        '2026-11-03',
        'general',
        'democratic',
      ],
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
        'green',
      ],
      [
        'H|NC|02',
        'nc-north-carolina-u-s-representative-congressional-district-2',
        '2026-11-03',
        'general',
        'independent',
      ],
      [
        'H|NC|03',
        'nc-north-carolina-u-s-representative-congressional-district-3',
        '2026-03-03',
        'primary',
        'democratic',
      ],
      ['H|NC|04', NC_HOUSE_4, '2026-03-03', 'primary', 'democratic'],
      ['H|NC|04', NC_HOUSE_4, '2026-03-03', 'primary', 'republican'],
      [
        'H|NC|09',
        'nc-north-carolina-u-s-representative-congressional-district-9',
        '2026-11-03',
        'general',
        'independent',
      ],
      [
        'H|NC|10',
        'nc-north-carolina-u-s-representative-congressional-district-10',
        '2026-11-03',
        'general',
        'constitution',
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
        'democratic',
      ],
      [
        'H|WA|01',
        'wa-washington-u-s-representative-congressional-district-1',
        '2026-08-04',
        'primary',
        'republican',
      ],
      [
        'H|WA|01',
        'wa-washington-u-s-representative-congressional-district-1',
        '2026-08-04',
        'primary',
        'independent',
      ],
      ['S|NC|00', 'nc-north-carolina-u-s-senator-class-2', '2026-03-03', 'primary', 'democratic'],
      ['S|NC|00', 'nc-north-carolina-u-s-senator-class-2', '2026-03-03', 'primary', 'republican'],
      // Neither Washington Senate seat has a general in 2026: no hint, the cycle's federal general.
      ['S|WA|00', null, '2026-11-03', 'general', 'democratic'],
    ]);
  });

  it('presidential rows are skipped', async () => {
    const line = await lineOf('P00006213');
    const result = parseFec(line, fecParseContext);
    expect(result.rows).toEqual([]);
    expect(result.errors).toBe(0);
  });

  it('territories are skipped', async () => {
    const result = parseFec(await lineOf('H4GU01011'), fecParseContext);
    expect(result.rows).toEqual([]);
    expect(result.errors).toBe(0);
  });

  it('a 29-field line fails the file', async () => {
    const body = await fixture('weball-29-fields.txt');
    expect(() => parseFec(body, fecParseContext)).toThrow(FilingFormatError);
  });

  it('an HTML error page fails the file', () => {
    expect(() =>
      parseFec(Buffer.from('<html><body>Service Unavailable</body></html>'), fecParseContext),
    ).toThrow(FilingFormatError);
  });

  it('office text from the codes', async () => {
    const [row] = parseFec(await lineOf('H2NC06114'), fecParseContext).rows;
    expect(row?.row).toMatchObject({
      office_text: 'H|NC|04',
      district_text: '04',
      jurisdiction_text: 'NC',
    });
    expect(row?.officeHint).toBe(NC_HOUSE_4);
  });

  it('status is committee registered', async () => {
    const { rows } = parseFec(await fixture('weball-excerpt.txt'), fecParseContext);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.row.status).toBe('committee_registered');
      expect(row.row.filed_on).toBeNull();
      expect(row.facts).toEqual([]);
    }
  });

  it('source is the candidate page', async () => {
    const { rows } = parseFec(await lineOf('S2NC00505'), fecParseContext);
    expect(rows.map((row) => row.row.source_url)).toEqual([
      'https://www.fec.gov/data/candidate/S2NC00505/',
    ]);
  });

  it('name parts of five rows', async () => {
    const { rows } = parseFec(await fixture('weball-excerpt.txt'), fecParseContext);
    const parts = (candId: string) => {
      const { row } = rowOf(rows, `https://www.fec.gov/data/candidate/${candId}/`);
      return [row.name, row.first_name, row.middle_name, row.last_name, row.suffix];
    };
    expect(parts('H8WA01077')).toEqual([
      'BEELER, JEFFREY ALLEN SR.',
      'JEFFREY',
      'ALLEN',
      'BEELER',
      'sr',
    ]);
    expect(parts('H0WA08046')).toEqual(['DELBENE, SUZAN K', 'SUZAN', 'K', 'DELBENE', null]);
    expect(parts('H4NC10195')).toEqual(['HELM, MARSHALL TODD', 'MARSHALL', 'TODD', 'HELM', null]);
    expect(parts('H0DC00058')).toEqual([
      'NORTON, ELEANOR HOLMES',
      'ELEANOR',
      'HOLMES',
      'NORTON',
      null,
    ]);
    expect(parts('S6NC00407')).toEqual(['COOPER, ROY', 'ROY', null, 'COOPER', null]);
  });

  it('every party label is listed', async () => {
    const { partyLabels } = parseFec(await fixture('weball-excerpt.txt'), fecParseContext);
    expect(partyLabels).toEqual(['CON', 'DEM', 'GRE', 'IND', 'LIB', 'REP', 'UN']);
    for (const code of partyLabels) {
      expect(Object.hasOwn(FEC_PARTY_CODES, code)).toBe(true);
    }
  });

  it('a code the list lacks gives no party', async () => {
    const line = new TextDecoder().decode(await lineOf('H2NC06114')).replace('|DEM|', '|ZZQ|');
    const [row] = parseFec(Buffer.from(line), fecParseContext).rows;
    expect(row?.row.party).toBeNull();
    // Without a party, the partisan state's office has no primary for the row: the general.
    expect(row?.row.election_date).toBe('2026-11-03');
  });

  it('no personal data in any row', async () => {
    const { rows } = parseFec(await fixture('weball-excerpt.txt'), fecParseContext);
    expectNoPersonalData(rows);
  });

  it('a row whose kept cells look like contact data is dropped and counted', async () => {
    const line = new TextDecoder()
      .decode(await lineOf('H2NC06114'))
      .replace('FOUSHEE, VALERIE', 'FOUSHEE, VALERIE 919-555-0100');
    const result = parseFec(Buffer.from(line), fecParseContext);
    expect(result.rows).toEqual([]);
    expect(result.errors).toBe(1);
  });

  it('two committee ids of one candidate are one filing', async () => {
    const line = new TextDecoder().decode(await lineOf('H2NC06106'));
    const copy = line.replace('H2NC06106', 'H4NC02150');
    const result = parseFec(Buffer.from(`${line}${copy}`), fecParseContext);
    expect(result.rows.map((row) => row.row.source_url)).toEqual([
      'https://www.fec.gov/data/candidate/H2NC06106/',
    ]);
    expect(result.errors).toBe(0);
    // A copy that names another party shares the key (both primaries fall on one date) but not
    // the row: the first is kept and the copy counted.
    const other = parseFec(
      Buffer.from(`${line}${copy.replace('|REP|', '|LIB|')}`),
      fecParseContext,
    );
    expect(other.rows.map((row) => row.row.party)).toEqual(['republican']);
    expect(other.errors).toBe(1);
  });

  it('no key is read', async () => {
    const body = await fixture('weball-excerpt.txt');
    vi.stubEnv('FEC_API_KEY', 'fixture-key');
    const withKey = parseFec(body, fecParseContext);
    vi.unstubAllEnvs();
    vi.stubEnv('FEC_API_KEY', undefined);
    expect(parseFec(body, fecParseContext)).toEqual(withKey);
  });

  it('cycle selection', () => {
    expect(fecCycle('2026-11-16')).toBe(2028);
    expect(fecCycle('2027-03-01')).toBe(2028);
    expect(fecCycle('2028-11-07')).toBe(2028);
    expect(fecCycle('2028-11-08')).toBe(2030);
    expect(fecCycle('2026-11-03')).toBe(2026);
  });

  it('the cycle follows the Pago Pago date', async () => {
    const excerpt = await fixture('weball-excerpt.txt');
    const requested: string[] = [];
    for (const [now, file] of [
      ['2028-11-08T05:00:00Z', 'https://www.fec.gov/files/bulk-downloads/2028/weball28.zip'],
      ['2028-11-08T11:00:00Z', 'https://www.fec.gov/files/bulk-downloads/2030/weball30.zip'],
    ] as const) {
      const { ctx, fetcher, bucket } = scriptedRun(
        (url) =>
          url === file
            ? {
                kind: 'body',
                contentType: 'application/zip',
                body: storedZip([{ name: `weball${file.slice(-6, -4)}.txt`, data: excerpt }]),
              }
            : undefined,
        new Date(now),
      );
      const snapshot = await fecAdapter.fetch({ run: ctx, parse: fecParseContext, previous: null });
      requested.push(...fetcher.requests.map((request) => request.url));
      // www.fec.gov is a dataset host: the shared download asks in that class.
      expect(fetcher.requests.map((request) => [request.mode, request.req.class])).toEqual([
        ['download', 'dataset'],
      ]);
      expect(snapshot?.url).toBe(file);
      expect(snapshot?.bodyKey).toMatch(/^raw\/filings\/US\/2028-11-08\/fec\/\d{6}Z\.txt$/);
      expect(Buffer.from((await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? [])).toEqual(
        Buffer.from(excerpt),
      );
    }
    expect(requested).toEqual([
      'https://www.fec.gov/files/bulk-downloads/2028/weball28.zip',
      'https://www.fec.gov/files/bulk-downloads/2030/weball30.zip',
    ]);

    const line = await lineOf('H2NC06114');
    const at = (checkedAt: string): ParseContext => ({
      ...fecParseContext,
      today: '2028-11-08',
      checkedAt,
    });
    const [before] = parseFec(line, at('2028-11-08T05:00:00.000Z')).rows;
    const [after] = parseFec(line, at('2028-11-08T11:00:00.000Z')).rows;
    // 2028: the office's Democratic primary of the cycle year; 2030: no election, the federal general.
    expect(before?.row.election_date).toBe('2028-03-07');
    expect(before?.officeHint).toBe(NC_HOUSE_4);
    expect(after?.row.election_date).toBe('2030-11-05');
    expect(after?.electionKind).toBe('general');
  });

  it('a replayed day takes its cycle from today', async () => {
    const [row] = parseFec(await lineOf('H2NC06114'), {
      ...fecParseContext,
      today: '2028-11-07',
      checkedAt: '2029-01-10T12:00:00.000Z',
    }).rows;
    expect(row?.row.election_date).toBe('2028-03-07');
  });

  it('fetch maps the fetch layer refusals', async () => {
    const answers = [
      [{ kind: 'disallowed', reason: 'blocked_host' }, 'disallowed'],
      [{ kind: 'challenge', status: 403 }, 'challenge'],
      [{ kind: 'error', status: null, reason: 'network' }, 'fetch_failed'],
      [{ kind: 'body', contentType: 'text/html', body: '<html></html>' }, 'fetch_failed'],
    ] as const;
    for (const [answer, reason] of answers) {
      const { ctx } = scriptedRun(() => answer, new Date('2027-02-01T12:00:00Z'));
      const adapter = createFec({
        urlTemplate: () => Promise.resolve('https://example.test/{yyyy}/weball{yy}.zip'),
      });
      await expect(
        adapter.fetch({ run: ctx, parse: fecParseContext, previous: null }),
      ).rejects.toEqual(expect.objectContaining({ name: FilingFetchError.name, reason }));
    }
  });

  it('a zip without one text member is a failed fetch', async () => {
    const { ctx } = scriptedRun(
      () => ({
        kind: 'body',
        contentType: 'application/zip',
        body: storedZip([
          { name: 'a.txt', data: Buffer.from('x') },
          { name: 'b.txt', data: Buffer.from('y') },
        ]),
      }),
      new Date('2027-02-01T12:00:00Z'),
    );
    await expect(
      fecAdapter.fetch({ run: ctx, parse: fecParseContext, previous: null }),
    ).rejects.toEqual(expect.objectContaining({ reason: 'fetch_failed' }));
  });

  it('filing key of one row', async () => {
    const [row] = parseFec(await lineOf('H2NC06114'), fecParseContext).rows;
    expect(
      filingKey({
        state: 'NC',
        source: 'fec',
        electionDate: row?.row.election_date ?? '',
        officeText: row?.row.office_text ?? '',
        rawName: row?.row.name ?? '',
      }),
    ).toBe('NC|fec|2026-03-03|h|nc|04|FOUSHEE, VALERIE');
  });

  it('declares the source', () => {
    expect(fecAdapter).toMatchObject({
      id: 'fec',
      state: 'US',
      class: 'single_file',
      conditional: false,
      coversLocalOffices: false,
    });
  });
});
