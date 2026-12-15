import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../lib/xlsx.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  NC_SOG_ARCHIVE_PAGE,
  NcFormsFileError,
  findFormsWorkbook,
  parseFormsWorkbook,
  readNorthCarolinaForms,
} from './nc.ts';
import type { DirectoryRow } from './types.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'state-local-rosters', 'nc');
const NOW = new Date('2026-12-14T16:00:00.000Z');
const FILE_URL =
  'https://www.sog.unc.edu/sites/default/files/general_media/nc-forms-of-gov-archive-2014-10-03.xlsx';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const SOURCE = { sourceUrl: FILE_URL, readOn: '2026-12-14', asOf: '2014-10-03' };

async function saved(name: string): Promise<Uint8Array> {
  return (await readSavedSample(join(DIR, name))).bytes;
}

let parsed: Promise<{ rows: DirectoryRow[]; unread: string[] }> | null = null;
function savedRows(): Promise<{ rows: DirectoryRow[]; unread: string[] }> {
  parsed ??= saved('nc-forms-of-gov-archive-2014-10-03.xlsx').then((bytes) =>
    parseFormsWorkbook(bytes, SOURCE),
  );
  return parsed;
}

function of(rows: readonly DirectoryRow[], unit: string) {
  return rows.filter((row) => row.unit.name === unit);
}

describe('findFormsWorkbook', () => {
  it('finds the newest archive workbook the page links, with its date', async () => {
    const html = Buffer.from(await saved('forms-government-data-archive.html')).toString('utf8');
    expect(findFormsWorkbook(html)).toEqual({ url: FILE_URL, asOf: '2014-10-03' });
  });

  it('returns null for a page that links no workbook', () => {
    expect(findFormsWorkbook('<a href="/about">About</a>')).toBeNull();
  });
});

describe('parseFormsWorkbook', () => {
  it('reads a unit row, a board row and a mayor row for each municipality', async () => {
    const { rows, unread } = await savedRows();
    expect(unread).toEqual([]);
    expect(rows).toHaveLength(36 * 3);
    const [unit, board, mayor] = of(rows, 'Aberdeen');
    expect(unit).toMatchObject({
      directory: 'nc-sog-forms-of-government',
      unit: { state: 'NC', name: 'Aberdeen', kind: 'town', county: null },
      officeTitle: null,
      formOfGovernment: 'Council Manager',
      bodyName: 'Commissioners',
      bodySize: 5,
      electionMethod: 'Plurality',
      asOf: '2014-10-03',
      quote:
        'Aberdeen (Town) | Council Manager | Commissioners | 5 Members | Elected (2 Years) | AL 4S | Plurality',
    });
    expect(board).toMatchObject({
      officeTitle: 'Commissioners',
      selection: 'elected',
      electedFrom: 'AL',
      termYears: 4,
      staggered: true,
      bodySize: 5,
    });
    expect(mayor).toMatchObject({
      officeTitle: 'Mayor',
      selection: 'elected',
      termYears: 2,
      role: null,
    });
  });

  it("reads the board's mode of election and unstaggered terms as written", async () => {
    const { rows } = await savedRows();
    expect(of(rows, 'Ahoskie')[1]).toMatchObject({
      electedFrom: 'AL/D',
      termYears: 4,
      staggered: true,
    });
    expect(of(rows, 'Alliance')[1]).toMatchObject({
      electedFrom: 'AL',
      termYears: 2,
      staggered: false,
    });
    expect(of(rows, 'Archdale')[1]).toMatchObject({ electedFrom: 'AL/DAL', bodySize: 6 });
    expect(of(rows, 'Boone')[1]).toMatchObject({
      electedFrom: 'AL',
      termYears: 4,
      staggered: true,
    });
    expect(of(rows, 'Alamance')[0]).toMatchObject({
      unit: { kind: 'village' },
      bodyName: 'Aldermen',
    });
  });

  it('marks a mayor chosen by the board as appointed and keeps how as the role', async () => {
    const { rows } = await savedRows();
    expect(of(rows, 'Badin')[2]).toMatchObject({
      selection: 'appointed',
      role: 'By and from Governing Board',
      termYears: 2,
    });
    expect(of(rows, 'Bethania')[2]).toMatchObject({
      selection: 'appointed',
      role: 'By and from Governing Board',
      termYears: null,
    });
    expect(of(rows, 'Alliance')[2]).toMatchObject({
      selection: null,
      role: 'Council Member with the most votes',
      termYears: 2,
    });
  });

  it('names no holder and carries no contact data', async () => {
    const { rows } = await savedRows();
    expect(rows.every((row) => row.holder === null)).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/@|\(\d{3}\)/u);
  });

  it('refuses a workbook with no forms-of-government header', async () => {
    const bytes = await writeXlsx([{ name: 'Sheet1', rows: [['County', 'Seat']] }]);
    await expect(parseFormsWorkbook(bytes, SOURCE)).rejects.toThrow(NcFormsFileError);
  });

  it('finds the table on a later sheet, below a title, after a summary sheet the workbook streams first', async () => {
    const header = [
      null,
      'City (Style)',
      '[Population]',
      'Form of\nGovernment',
      'Governing\nBody',
      'Governing\nMembers',
      'Mayor:\nSelection\nand Term',
      'Board:\nSelection\nand Term',
      'Election\nMethod',
      'Statutory\nCitations',
    ];
    const bytes = await writeXlsx([
      {
        name: 'Summary',
        rows: [
          ['Forms of Government and Methods of Election'],
          [],
          ['Summary'],
          ...Array.from({ length: 20 }, (_, i) => [`Fixture line ${String(i + 1)}`, i]),
        ],
      },
      {
        name: 'Cities',
        rows: [
          ['Forms of Government and Methods of Election'],
          [],
          header,
          [
            1,
            'Fixture Falls (Town)',
            '[1]',
            'Mayor Council',
            'Commissioners',
            '3 Members',
            'Elected (2 Years)',
            'AL  4S\n',
            'Plurality',
            'GS 160A-101\n',
          ],
        ],
      },
    ]);
    const { rows, unread } = await parseFormsWorkbook(bytes, SOURCE);
    expect(unread).toEqual([]);
    expect(rows.map((row) => [row.unit.name, row.officeTitle])).toEqual([
      ['Fixture Falls', null],
      ['Fixture Falls', 'Commissioners'],
      ['Fixture Falls', 'Mayor'],
    ]);
    expect(rows[1]).toMatchObject({ electedFrom: 'AL', termYears: 4, staggered: true });
  });

  it('lists a row whose style or codes it cannot read as unread', async () => {
    const bytes = await writeXlsx([
      {
        name: 'Cities',
        rows: [
          [
            null,
            'City (Style)',
            '[Population]',
            'Form of\nGovernment',
            'Governing\nBody',
            'Governing\nMembers',
            'Mayor:\nSelection\nand Term',
            'Board:\nSelection\nand Term',
            'Election\nMethod',
          ],
          [
            1,
            'Fixture Place',
            '[1]',
            'Council Manager',
            'Commissioners',
            '5 Members',
            'Elected (2 Years)',
            'AL 4S',
            'Plurality',
          ],
          [
            2,
            'Fixture Town (Town)',
            '[1]',
            'Council Manager',
            'Commissioners',
            '5 Members',
            'Elected (2 Years)',
            'by lot',
            'Plurality',
          ],
        ],
      },
    ]);
    const { rows, unread } = await parseFormsWorkbook(bytes, SOURCE);
    expect(unread).toHaveLength(2);
    expect(rows.map((row) => row.officeTitle)).toEqual([null, 'Mayor']);
  });
});

describe('readNorthCarolinaForms', () => {
  it('reads the archive page, then the workbook it links', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [NC_SOG_ARCHIVE_PAGE]: {
        body: await saved('forms-government-data-archive.html'),
        contentType: 'text/html; charset=utf-8',
      },
      [FILE_URL]: {
        body: await saved('nc-forms-of-gov-archive-2014-10-03.xlsx'),
        contentType: XLSX,
      },
    });
    const read = await readNorthCarolinaForms(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((req) => req.url)).toEqual([NC_SOG_ARCHIVE_PAGE, FILE_URL]);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts).toEqual({
      documents: 2,
      rows: 108,
      holders: 0,
      droppedContact: 0,
      unread: 0,
    });
    expect(read.rows.every((row) => row.asOf === '2014-10-03' && row.readOn === '2026-12-14')).toBe(
      true,
    );
  });

  it('reports a workbook with no forms table as format, rather than failing', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [NC_SOG_ARCHIVE_PAGE]: {
        body: await saved('forms-government-data-archive.html'),
        contentType: 'text/html; charset=utf-8',
      },
      [FILE_URL]: {
        body: await writeXlsx([{ name: 'Sheet1', rows: [['County', 'Seat']] }]),
        contentType: XLSX,
      },
    });
    expect(await readNorthCarolinaForms(fixtureContext({ bucket, fetcher, now: NOW }))).toEqual({
      kind: 'format',
      directory: 'nc-sog-forms-of-government',
      url: FILE_URL,
    });
  });

  it('reports a spent daily count as deferred', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [NC_SOG_ARCHIVE_PAGE]: { kind: 'disallowed', reason: 'daily_cap' },
    });
    expect(await readNorthCarolinaForms(fixtureContext({ bucket, fetcher, now: NOW }))).toEqual({
      kind: 'deferred',
      directory: 'nc-sog-forms-of-government',
    });
  });
});
