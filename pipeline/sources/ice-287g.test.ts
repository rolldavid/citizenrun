import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  ICE_287G_PAGE,
  IceAgencyFileError,
  findAgencyFileUrl,
  iceStateCode,
  parseAgencies,
  readIceAgencies,
  supportModel,
} from './ice-287g.ts';
import type { IceAgency } from './ice-287g.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'ice-287g');
const FILE_URL = 'https://www.ice.gov/doclib/about/offices/ero/287g/participatingAgencies.xlsx';
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const NOW = new Date('2026-12-14T06:17:00.000Z');

async function saved(name: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, name));
  return { bytes, url: meta.url };
}

let parsed: Promise<IceAgency[]> | null = null;
/** The saved workbook's rows, parsed once for the file. */
function savedAgencies(): Promise<IceAgency[]> {
  parsed ??= saved('participatingAgencies.xlsx').then(({ bytes }) => parseAgencies(bytes));
  return parsed;
}

async function workbook(rows: readonly (readonly unknown[])[]): Promise<Uint8Array> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Agencies');
  for (const row of rows) sheet.addRow([...row]);
  return new Uint8Array(await book.xlsx.writeBuffer());
}

describe('the participating agencies workbook', { timeout: 30_000 }, () => {
  it('the saved workbook parses to its 2,864 agreements', async () => {
    const agencies = await savedAgencies();
    expect(agencies).toHaveLength(2864);
    // The program page counts 2,864 agreements: 185 JEM, 583 WSO and 2,096 TFM.
    const models = new Map<string, number>();
    for (const agency of agencies) {
      const model = supportModel(agency.supportType) ?? 'unknown';
      models.set(model, (models.get(model) ?? 0) + 1);
    }
    expect(Object.fromEntries(models)).toEqual({
      jail_enforcement: 185,
      task_force: 2096,
      warrant_service_officer: 583,
    });
    expect(agencies.every((agency) => agency.signed !== null)).toBe(true);
    expect(agencies[0]).toEqual({
      state: 'ALABAMA',
      agency: 'Alabama Department of Corrections',
      agencyType: 'State Agency',
      supportType: 'Jail Enforcement Model',
      signed: '2026-07-22',
      agreementUrl: expect.stringMatching(/^https:\/\/www\.ice\.gov\/.+\.pdf$/u) as unknown,
    });
  });

  it('a row keeps its signing date and the link of its MOA cell', async () => {
    const agencies = await savedAgencies();
    // The agreement's own file name carries the signing date, 11/03/2026.
    const mason = agencies.filter(
      (agency) => agency.state === 'TEXAS' && agency.agency.startsWith('Mason County Sheriff'),
    );
    expect(mason).toContainEqual(
      expect.objectContaining({
        supportType: 'Task Force Model',
        signed: '2026-11-03',
        agreementUrl:
          'https://www.ice.gov/doclib/287gMOA/MasonCoSheriffsOfficeTX_TFM_MOA_11032026.pdf',
      }),
    );
    const autauga = agencies.filter((agency) => agency.agency.startsWith('Autauga County Sheriff'));
    expect(autauga.map((agency) => [agency.supportType, agency.signed])).toEqual([
      ['Jail Enforcement Model', '2025-09-22'],
      ['Task Force Model', '2025-09-22'],
      ['Warrant Service Officer', '2025-09-22'],
    ]);
    // 2,730 MOA cells carry a link; the rest are left without one.
    expect(agencies.filter((agency) => agency.agreementUrl !== null)).toHaveLength(2730);
  });

  it('finds its columns by name, reads text dates and leaves a cell with no link null', async () => {
    const bytes = await workbook([
      ['Participating agencies'],
      ['SIGNED', 'STATE', 'LAW ENFORCEMENT AGENCY', 'TYPE', 'SUPPORT TYPE'],
      ['2/15/2025', 'FLORIDA ', 'Collier County Sheriff’s Office ', 'County ', 'Task Force Model '],
      ['2025-03-01', 'FLORIDA', 'Fixture Police Department', 'Municipality', 'Outreach'],
      ['not a date', 'FLORIDA', 'Another Fixture Department', 'Municipality', 'Task Force Model'],
      [null, 'FLORIDA', null, null, null],
    ]);
    expect(await parseAgencies(bytes)).toEqual([
      {
        state: 'FLORIDA',
        agency: 'Collier County Sheriff’s Office',
        agencyType: 'County',
        supportType: 'Task Force Model',
        signed: '2025-02-15',
        agreementUrl: null,
      },
      {
        state: 'FLORIDA',
        agency: 'Fixture Police Department',
        agencyType: 'Municipality',
        supportType: 'Outreach',
        signed: '2025-03-01',
        agreementUrl: null,
      },
      {
        state: 'FLORIDA',
        agency: 'Another Fixture Department',
        agencyType: 'Municipality',
        supportType: 'Task Force Model',
        signed: null,
        agreementUrl: null,
      },
    ]);
  });

  it('a workbook without the header is refused', async () => {
    const bytes = await workbook([
      ['NAME', 'PLACE'],
      ['A fixture agency', 'Somewhere'],
    ]);
    await expect(parseAgencies(bytes)).rejects.toBeInstanceOf(IceAgencyFileError);
  });

  it('a support type is mapped only from its three wordings', () => {
    expect(supportModel('Jail Enforcement Model ')).toBe('jail_enforcement');
    expect(supportModel('Task Force Model')).toBe('task_force');
    expect(supportModel('warrant service  officer')).toBe('warrant_service_officer');
    expect(supportModel('Outreach')).toBeNull();
    expect(supportModel('Warrant Service Officer Program')).toBeNull();
    expect(supportModel('')).toBeNull();
  });

  it('a state is one of the 50 states or DC by its name', () => {
    expect(iceStateCode('LOUISIANA ')).toBe('LA');
    expect(iceStateCode('NORTH  CAROLINA')).toBe('NC');
    expect(iceStateCode('GUAM')).toBeNull();
    expect(iceStateCode('NORTHERN MARIANA ISLANDS')).toBeNull();
  });
});

describe('the workbook link on the program page', () => {
  it('is found on the saved page, and the commented-out address is not', async () => {
    const { bytes, url } = await saved('287g-page.html');
    const html = Buffer.from(bytes).toString('utf8');
    expect(html).toContain('<!--https://www.ice.gov/doclib/about/offices/ero/287g/xxx.xlsx-->');
    expect(findAgencyFileUrl(html, url)).toBe(FILE_URL);
  });

  it('resolves a relative link and refuses one that is not https', () => {
    const relative =
      '<a href="/doclib/287g/participatingAgencies-2027.xlsx">View 287(g) Participating Agencies</a>';
    expect(findAgencyFileUrl(relative)).toBe(
      'https://www.ice.gov/doclib/287g/participatingAgencies-2027.xlsx',
    );
    expect(
      findAgencyFileUrl('<a href="http://www.ice.gov/doclib/participatingAgencies.xlsx">x</a>'),
    ).toBeNull();
  });

  it('a page with no participating agencies workbook gives null', () => {
    expect(findAgencyFileUrl('<a href="/doclib/moaFillableJEM.pdf">MOA</a>')).toBeNull();
    expect(
      findAgencyFileUrl('<a href="/doclib/encounters.xlsx">Monthly encounters</a>'),
    ).toBeNull();
    expect(findAgencyFileUrl('<p>No links.</p>')).toBeNull();
  });
});

describe('readIceAgencies', { timeout: 30_000 }, () => {
  it('reads the page, then the workbook it links', async () => {
    const page = await saved('287g-page.html');
    const file = await saved('participatingAgencies.xlsx');
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [ICE_287G_PAGE]: { body: page.bytes, contentType: 'text/html; charset=utf-8' },
      [FILE_URL]: { body: file.bytes, contentType: XLSX_TYPE },
    });
    const read = await readIceAgencies(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.pageUrl).toBe(ICE_287G_PAGE);
    expect(read.fileUrl).toBe(FILE_URL);
    expect(read.agencies).toHaveLength(2864);
    expect(fetcher.requests.map((req) => [req.url, req.class])).toEqual([
      [ICE_287G_PAGE, 'dataset'],
      [FILE_URL, 'dataset'],
    ]);
  });

  it('asks for the workbook conditionally and reports an unchanged one', async () => {
    const page = await saved('287g-page.html');
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [ICE_287G_PAGE]: { body: page.bytes, contentType: 'text/html; charset=utf-8' },
      [FILE_URL]: { kind: 'not_modified', finalUrl: FILE_URL },
    });
    const conditional = { etag: '"fixture"', lastModified: null };
    const read = await readIceAgencies(fixtureContext({ bucket, fetcher, now: NOW }), {
      conditional,
    });
    expect(read).toEqual({ kind: 'not_modified', pageUrl: ICE_287G_PAGE, fileUrl: FILE_URL });
    expect(fetcher.requests[1]?.conditional).toEqual(conditional);
  });

  it('a refused host, a spent day and a page with no link each read nothing', async () => {
    const bucket = createMemoryBucket();
    const ctx = (answer: Parameters<typeof fakeFetcher>[1]) =>
      fixtureContext({ bucket, fetcher: fakeFetcher(bucket, answer), now: NOW });
    expect(
      await readIceAgencies(ctx({ [ICE_287G_PAGE]: { kind: 'challenge', status: 403 } })),
    ).toEqual({ kind: 'refused', url: ICE_287G_PAGE, status: 403 });
    expect(
      await readIceAgencies(ctx({ [ICE_287G_PAGE]: { kind: 'disallowed', reason: 'daily_cap' } })),
    ).toEqual({ kind: 'deferred' });
    expect(
      await readIceAgencies(
        ctx({ [ICE_287G_PAGE]: { body: '<p>Moved.</p>', contentType: 'text/html' } }),
      ),
    ).toEqual({ kind: 'no_file_link', pageUrl: ICE_287G_PAGE });
  });
});
