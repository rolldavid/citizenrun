import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import { loadUnitOverrides } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { leagueFallback } from '../../stages/local/municipal-mayors.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { PdfLine } from './batch23-shared.ts';
import {
  COUNTY_LOCAL_DIRECTORY_KEYS,
  countyLocalDirectories,
  countyLocalDirectoryReaders,
  readCountyLocalDirectory,
} from './county-local-directories.ts';
import { directoryRow, holderName, rowCarriesContact } from './types.ts';
import {
  WY_AUDIT_ROOT_FOLDER_ID,
  WY_AUDIT_ROOT_FOLDER_URL,
  WY_BUDGET_FORMS_DIRECTORY,
  WY_COUNTY_GEOIDS,
  WY_DISSOLVED_SPECIAL_DISTRICTS,
  WY_SUPPLEMENTAL_BUDGET_FORMS,
  deduplicateWyBudgetForms,
  driveFileDownloadUrl,
  driveFileViewUrl,
  driveFolderUrl,
  groupAndOrderWyBudgetFiles,
  inferWyDistrictBodySize,
  isAppointedOrExcludedWyDistrict,
  isDissolvedWyDistrict,
  normalizeWyDistrictDisplayName,
  normalizeWyDistrictKey,
  parseDriveFolderEntries,
  parseWyBudgetFormPages,
  parseWyTermEnd,
  pickFyFoldersWithFallback,
  pickNewestFyFolder,
  preferWyBudgetFormDirectoryHolders,
  preferWyBudgetFormHoldings,
  preferWyBudgetFormsOverCountyLists,
  readWyBudgetForms,
  resolveWyBudgetDistrictAlias,
  resolveWyCountyName,
  type DriveFolderEntry,
} from './wy-budget-forms.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__');

function line(y: number, cells: readonly (readonly [number, string])[]): PdfLine {
  return cells.map(([x, str]) => ({ x, y, str, width: str.length * 6 }));
}

function makeDriveFolderHtml(
  items: readonly { id: string; title: string; isFolder: boolean; modified: string }[],
): string {
  const entries = items
    .map((item) => {
      const href = item.isFolder
        ? `https://drive.google.com/drive/folders/${item.id}`
        : `https://drive.google.com/file/d/${item.id}/view?usp=drive_web`;
      return `<div class="flip-entry" id="entry-${item.id}"><div class="flip-entry-info"><a href="${href}"><div class="flip-entry-title">${item.title}</div></a></div><div class="flip-entry-last-modified"><div>${item.modified}</div></div></div>`;
    })
    .join('');
  return `<!DOCTYPE html><html><body><div class="flip-entries">${entries}</div></body></html>`;
}

function makeBudgetFormPages(opts: {
  readonly fyLine?: string;
  readonly stage?: string;
  readonly districtTitle: string;
  readonly countyLine: string;
  readonly hearingDate?: string;
  readonly preparer?: string;
  readonly boardRows: readonly {
    readonly name: string;
    readonly term?: string;
    readonly phone?: string;
    readonly email?: string;
  }[];
}): readonly (readonly PdfLine[])[] {
  const p1: PdfLine[] = [
    line(752, [[93, opts.fyLine ?? 'FY 7/1/26-6/30/27']]),
    line(745, [[259, opts.stage ?? 'Final Budget']]),
    line(724, [[222, opts.districtTitle]]),
    line(710, [[410, 'Budget Hearing Information']]),
    line(701, [
      [101, '100 Main St'],
      [339, 'Location:'],
      [372, 'District Hall'],
    ]),
    line(692, [
      [101, 'Laramie, WY 82070'],
      [353, 'Date:'],
      [372, opts.hearingDate ?? '7/14/2026'],
    ]),
    line(683, [
      [101, '307-555-0100'],
      [352, 'Time:'],
      [372, '6:00 PM'],
    ]),
    line(665, [
      [101, opts.countyLine],
      [304, 'Budget Prepared by:'],
      [372, opts.preparer ?? 'Pat Clerk, CPA'],
    ]),
    line(647, [
      [93, 'S-A'],
      [128, 'BUDGET MESSAGE'],
    ]),
    line(384, [
      [93, 'S-B'],
      [128, 'RESERVE DESCRIPTION'],
    ]),
    line(341, [[93, 'S-C']]),
    line(331, [[204, 'Date of End']]),
    line(322, [
      [106, 'Names of Board Members'],
      [210, 'of Term'],
      [264, 'Phone no.'],
      [411, 'Email:'],
    ]),
  ];

  let y = 314;
  for (const row of opts.boardRows) {
    const cells: [number, string][] = [[93, row.name]];
    if (row.term !== undefined) cells.push([208, row.term]);
    if (row.phone !== undefined) cells.push([260, row.phone]);
    if (row.email !== undefined) cells.push([380, row.email]);
    p1.push(line(y, cells));
    y -= 9;
  }

  p1.push(
    line(201, [
      [185, 'Does the district have regular office hours exceeding 20 hours per week?'],
      [440, 'No'],
    ]),
    line(183, [
      [128, 'W.S.16-12-303(c) requires special districts to maintain copies of records.'],
    ]),
  );

  return [p1];
}

function makeBudgetEntry(): CountyLocalDirectoryEntry {
  const found = countyLocalDirectories('WY').find((e) => e.directory === WY_BUDGET_FORMS_DIRECTORY);
  if (found === undefined) {
    throw new Error(`Missing county-local-directories entry: ${WY_BUDGET_FORMS_DIRECTORY}`);
  }
  return found;
}

describe('Wyoming Department of Audit special-district budget forms', () => {
  it('registers all 23 Wyoming counties and places budget forms ahead of WY county lists', () => {
    expect(Object.keys(WY_COUNTY_GEOIDS)).toHaveLength(23);
    const wyEntries = countyLocalDirectories('WY');
    expect(wyEntries[0]?.directory).toBe(WY_BUDGET_FORMS_DIRECTORY);
    expect(wyEntries[0]?.shape).toBe('wy_budget_forms');
    expect(countyLocalDirectoryReaders('WY').map(([k]) => k)).toEqual([
      WY_BUDGET_FORMS_DIRECTORY,
      'wy-uinta-local-directory',
      'wy-weston-local-directory',
      'wy-carbon-local-directory',
      'wy-park-local-directory',
      'wy-crook-local-directory',
      'wy-platte-local-directory',
      'wy-teton-local-directory',
      'wy-albany-local-directory',
      'wy-sheridan-local-directory',
      'wy-converse-local-directory',
      'wy-johnson-local-directory',
      'wy-niobrara-local-directory',
    ]);
  });

  it('parses Google Drive embedded folder listings, county names, and newest FY folder', () => {
    const rootHtml = makeDriveFolderHtml([
      { id: 'albany1', title: 'Albany County', isFolder: true, modified: 'Apr 9' },
      { id: 'bighorn1', title: 'Big Horn County', isFolder: true, modified: 'Apr 9' },
      { id: 'nonprofit1', title: 'WY State & Nonprofit Orgs.', isFolder: true, modified: 'Jan 27' },
    ]);
    const entries = parseDriveFolderEntries(rootHtml);
    expect(entries).toHaveLength(3);
    expect(entries[0]?.viewUrl).toBe(driveFolderUrl('albany1'));
    expect(entries[0]?.viewUrl).toBe('https://drive.google.com/drive/folders/albany1');
    expect(entries[0]?.downloadUrl).toBe(
      'https://drive.usercontent.google.com/download?id=albany1&export=download',
    );
    expect(resolveWyCountyName(entries[0]?.title)).toBe('Albany');
    expect(resolveWyCountyName(entries[1]?.title)).toBe('Big Horn');
    expect(resolveWyCountyName(entries[2]?.title)).toBeNull();

    const fyEntries: DriveFolderEntry[] = [
      {
        id: 'fy25',
        title: 'FY 2025',
        isFolder: true,
        lastModified: 'Apr 9',
        viewUrl: driveFolderUrl('fy25'),
        downloadUrl: driveFileDownloadUrl('fy25'),
      },
      {
        id: 'fy26',
        title: 'FY 2026',
        isFolder: true,
        lastModified: '10/10/25',
        viewUrl: driveFolderUrl('fy26'),
        downloadUrl: driveFileDownloadUrl('fy26'),
      },
      {
        id: 'fy27',
        title: 'FY 2027',
        isFolder: true,
        lastModified: 'Jun 30',
        viewUrl: driveFolderUrl('fy27'),
        downloadUrl: driveFileDownloadUrl('fy27'),
      },
    ];
    const newest = pickNewestFyFolder(fyEntries);
    expect(newest?.fyYear).toBe(2027);
    expect(newest?.folder.id).toBe('fy27');
  });

  it('excludes appointed, acreage-weighted, and non-special-district boards in the same folder', () => {
    expect(isAppointedOrExcludedWyDistrict('Albany County Predator Management District')).toBe(
      true,
    );
    expect(isAppointedOrExcludedWyDistrict('Albany County Weed & Pest')).toBe(true);
    expect(isAppointedOrExcludedWyDistrict('Albany County Tourism Board')).toBe(true);
    expect(isAppointedOrExcludedWyDistrict('Big Horn County Solid Waste Disposal District')).toBe(
      true,
    );
    expect(isAppointedOrExcludedWyDistrict('Laramie Regional Airport Board')).toBe(true);
    expect(isAppointedOrExcludedWyDistrict('Basin Recreation District')).toBe(true);
    expect(isAppointedOrExcludedWyDistrict('Shoshone Irrigation District')).toBe(true);
    expect(isAppointedOrExcludedWyDistrict('Bridger Valley Water Conservancy Dist')).toBe(true);
    expect(isAppointedOrExcludedWyDistrict('Cheyenne Regional Fire Joint Powers Board')).toBe(true);
    expect(isAppointedOrExcludedWyDistrict('BOCHES Campbell County')).toBe(true);
    expect(isAppointedOrExcludedWyDistrict('Albany County Library')).toBe(true);

    // Elected special districts remain included
    expect(isAppointedOrExcludedWyDistrict('Albany County Fire District 1')).toBe(false);
    expect(isAppointedOrExcludedWyDistrict('Centennial Water and Sewer District')).toBe(false);
    expect(isAppointedOrExcludedWyDistrict('Antelope Valley ISD')).toBe(false);
    expect(isAppointedOrExcludedWyDistrict('Laramie Rivers Conservation District')).toBe(false);
    expect(isAppointedOrExcludedWyDistrict('Burlington Cemetery District')).toBe(false);
    expect(isAppointedOrExcludedWyDistrict('South Big Horn County Hospital District')).toBe(false);
    expect(isAppointedOrExcludedWyDistrict('North Big Horn Senior Citizens Service District')).toBe(
      false,
    );
    expect(isAppointedOrExcludedWyDistrict('Nowood Watershed Improvement District')).toBe(false);
  });

  it('orders Amended > Final > Proposed and newer fiscal years first when grouping files', () => {
    const html = makeDriveFolderHtml([
      {
        id: 'prop27',
        title: 'Centennial Water & sewer district 5-29-26 Proposed Budget.pdf',
        isFolder: false,
        modified: 'Jun 1',
      },
      {
        id: 'final27',
        title: 'Centennial Water and Sewer District 7-30-2026 Final Budget.pdf',
        isFolder: false,
        modified: 'Jul 31',
      },
      {
        id: 'amended27',
        title: 'Centennial Water and Sewer District 8-15-2026 Amended Budget.pdf',
        isFolder: false,
        modified: 'Aug 16',
      },
      {
        id: 'final26',
        title: 'Centennial Water and Sewer District FY 2026 Final Budget.pdf',
        isFolder: false,
        modified: 'Jul 20',
      },
      {
        id: 'predator',
        title: 'Albany County Predator Management District Final Budget.pdf',
        isFolder: false,
        modified: 'Jul 10',
      },
    ]);
    const files = parseDriveFolderEntries(html);
    const groups = groupAndOrderWyBudgetFiles(files, 2027);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.map((c) => c.entry.id)).toEqual([
      'amended27',
      'final27',
      'prop27',
      'final26',
    ]);
  });

  it('normalizes ALL-CAPS titles with spelling quirks and parses diverse term-end dates', () => {
    expect(
      normalizeWyDistrictDisplayName('POPE SPRINGS COMMUNITY SPECIAL ROAD IMPORVEMENT DISTRICT'),
    ).toBe('Pope Springs Community Special Road Improvement District');
    expect(normalizeWyDistrictDisplayName('Antelope Valley ISD 7-15-26 Final Budget.pdf')).toBe(
      'Antelope Valley Improvement and Service District',
    );
    expect(normalizeWyDistrictKey('Big Horn County Fire Protection District No. 1')).toBe(
      normalizeWyDistrictKey('Big Horn County Fire District #1'),
    );

    expect(parseWyTermEnd('12/31/28')).toEqual({ written: '2028-12-31', iso: '2028-12-31' });
    expect(parseWyTermEnd('6/30/30')).toEqual({ written: '2030-06-30', iso: '2030-06-30' });
    expect(parseWyTermEnd('11/4/26')).toEqual({ written: '2026-11-04', iso: '2026-11-04' });
    expect(parseWyTermEnd('exp 6.30.26')).toEqual({ written: '2026-06-30', iso: '2026-06-30' });
    expect(parseWyTermEnd('December 31, 2028')).toEqual({
      written: '2028-12-31',
      iso: '2028-12-31',
    });
    expect(parseWyTermEnd('2028')).toEqual({ written: '2028', iso: '2028-12-31' });
  });

  it('strips phone and email columns by x-coordinate, excludes hired staff and expired terms, and counts printed vacant chairs toward bodySize', () => {
    const pages = makeBudgetFormPages({
      districtTitle: 'CONVERSE COUNTY CONSERVATION DISTRICT',
      countyLine: 'Converse County',
      preparer: 'Morgan Hired-Clerk',
      boardRows: [
        {
          name: 'Alice Carter, Chair',
          term: '12/31/28',
          phone: '307-555-0101',
          email: 'alice@example.test',
        },
        {
          name: 'BRIAN LOPEZ (filling unexpired term)',
          term: '12/31/28',
          phone: '307-555-0102',
          email: 'brian@example.test',
        },
        {
          name: 'Clara Nguyen (exp 6.30.26)',
          phone: '307-555-0103',
          email: 'clara@example.test',
        },
        {
          name: 'DJ Purcell',
          term: '11/4/26',
          phone: '307-555-0104',
          email: 'dj@example.test',
        },
        {
          name: 'Urban seat is currently vacant',
          term: '12/31/28',
        },
        {
          name: 'Pat Rivera - District Manager',
          term: '12/31/28',
          phone: '307-555-0109',
          email: 'manager@example.test',
        },
        {
          name: 'Sam Taylor - District Clerk',
          term: '12/31/28',
        },
      ],
    });

    const parsed = parseWyBudgetFormPages({
      pages,
      directory: WY_BUDGET_FORMS_DIRECTORY,
      folderCounty: 'Converse',
      fallbackDistrictName: 'Converse County Conservation District',
      sourceUrl: driveFileViewUrl('file123'),
      readOn: '2026-12-27',
    });

    expect(parsed.hasBoardTable).toBe(true);
    expect(parsed.printedSeats).toBe(5); // 2 current + 2 expired + 1 vacant; 2 staff rows excluded
    expect(parsed.bodySize).toBe(5);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows.map((r) => [r.holder?.full, r.role, r.termEnd, r.bodySize])).toEqual([
      ['Alice Carter', 'Chair', '2028-12-31', 5],
      ['Brian Lopez', null, '2028-12-31', 5],
    ]);
    // Zero PII: no phone, email, or preparer leaks into any field
    for (const row of parsed.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toMatch(/555-|@|example\.test|Morgan/iu);
    }
  });

  it('infers 5-seat fire/ISD board when 4 rows are printed and emits size-only row when all seats expired', () => {
    expect(inferWyDistrictBodySize('Canyon Improvement and Service District', 4)).toBe(5);
    expect(inferWyDistrictBodySize('Albany County Fire District 1', 3)).toBe(3);
    expect(inferWyDistrictBodySize('Albany County Fire District 1', 2)).toBeNull();

    const expiredPages = makeBudgetFormPages({
      districtTitle: 'Antelope Gap Rural Fire District',
      countyLine: 'Platte County',
      boardRows: [
        { name: 'David Carter', term: '11/28/26', phone: '307-555-0111' },
        { name: 'Elena Rivera', term: '11/26/26', phone: '307-555-0112' },
        { name: 'Frank Miller', term: '11/28/26', phone: '307-555-0113' },
      ],
    });

    const parsed = parseWyBudgetFormPages({
      pages: expiredPages,
      directory: WY_BUDGET_FORMS_DIRECTORY,
      folderCounty: 'Platte',
      fallbackDistrictName: 'Antelope Gap Rural Fire District',
      sourceUrl: driveFileViewUrl('fileExpired'),
      readOn: '2026-12-27',
    });

    expect(parsed.printedSeats).toBe(3);
    expect(parsed.bodySize).toBe(3);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.holder).toBeNull();
    expect(parsed.rows[0]?.bodySize).toBe(3);
  });

  it('rejects cross-county misfiled forms and non-budget Census F-32 PDFs', () => {
    const misfiled = makeBudgetFormPages({
      districtTitle: 'Aspens Improvement and Service District',
      countyLine: 'Teton County',
      boardRows: [
        { name: 'Alice Carter', term: '9/30/28' },
        { name: 'Brian Lopez', term: '9/30/29' },
        { name: 'Clara Nguyen', term: '9/30/28' },
      ],
    });
    const rejected = parseWyBudgetFormPages({
      pages: misfiled,
      directory: WY_BUDGET_FORMS_DIRECTORY,
      folderCounty: 'Natrona',
      fallbackDistrictName: 'Aspens Improvement and Service District',
      sourceUrl: driveFileViewUrl('misfiled1'),
      readOn: '2026-12-27',
      rejectCrossCountyMismatch: true,
    });
    expect(rejected.countyMismatch).toBe(true);
    expect(rejected.rows).toEqual([]);

    const censusSurvey: PdfLine[][] = [
      [
        line(750, [[90, 'SURVEY OF LOCAL GOVERNMENT FINANCES (F-32)']]),
        line(720, [[90, 'PART I: REVENUES']]),
      ],
    ];
    const surveyParsed = parseWyBudgetFormPages({
      pages: censusSurvey,
      directory: WY_BUDGET_FORMS_DIRECTORY,
      folderCounty: 'Lincoln',
      fallbackDistrictName: 'Alpine Fire District',
      sourceUrl: driveFileViewUrl('f32'),
      readOn: '2026-12-27',
    });
    expect(surveyParsed.hasBoardTable).toBe(false);
    expect(surveyParsed.rows).toEqual([]);
  });

  it('deduplicates typo-variant filings onto the Final form and lets 2026 budget forms win over WY county lists', () => {
    const proposed = parseWyBudgetFormPages({
      pages: makeBudgetFormPages({
        stage: 'Proposed Budget',
        districtTitle: 'Hyattville Cemetery District',
        countyLine: 'Big Horn County',
        hearingDate: '5/21/2026',
        boardRows: [
          { name: 'Grace Miller', term: '12/31/28' },
          { name: 'Alice Carter', term: '12/31/28' },
          { name: 'Brian Lopez', term: '12/31/28' },
        ],
      }),
      directory: WY_BUDGET_FORMS_DIRECTORY,
      folderCounty: 'Big Horn',
      fallbackDistrictName: 'Hyatteville Cemetery',
      sourceUrl: driveFileViewUrl('propId'),
      readOn: '2026-12-27',
    });

    const finalForm = parseWyBudgetFormPages({
      pages: makeBudgetFormPages({
        stage: 'Final Budget',
        districtTitle: 'Hyattville Cemetery District',
        countyLine: 'Big Horn County',
        hearingDate: '7/15/2026',
        boardRows: [
          { name: 'Hannah Brooks', term: '12/31/28' },
          { name: 'Alice Carter', term: '12/31/28' },
          { name: 'Brian Lopez', term: '12/31/28' },
        ],
      }),
      directory: WY_BUDGET_FORMS_DIRECTORY,
      folderCounty: 'Big Horn',
      fallbackDistrictName: 'Hyattville Cemetery District',
      sourceUrl: driveFileViewUrl('finalId'),
      readOn: '2026-12-27',
    });

    const deduped = deduplicateWyBudgetForms([proposed, finalForm]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.stage).toBe('final');
    expect(deduped[0]?.rows.map((r) => r.holder?.full)).toEqual([
      'Hannah Brooks',
      'Alice Carter',
      'Brian Lopez',
    ]);

    // Precedence over older WY county list for the same district
    const countyListSameDistrict = directoryRow({
      directory: 'wy-uinta-local-directory',
      unit: {
        state: 'WY',
        name: 'Uinta County Rural Fire District',
        kind: 'special_district',
        county: 'Uinta',
      },
      officeTitle: 'Board of Directors',
      holder: holderName('Stale County Member'),
      sourceUrl: 'https://www.uintacountywy.gov/532/Boards-Elected-by-Special-District',
      quote: 'Uinta County Rural Fire District | Stale County Member',
      readOn: '2026-12-27',
    });
    const countyListOtherDistrict = directoryRow({
      directory: 'wy-uinta-local-directory',
      unit: {
        state: 'WY',
        name: 'Evanston Cemetery District',
        kind: 'special_district',
        county: 'Uinta',
      },
      officeTitle: 'Board of Trustees',
      holder: holderName('Kept County Member'),
      sourceUrl: 'https://www.uintacountywy.gov/532/Boards-Elected-by-Special-District',
      quote: 'Evanston Cemetery District | Kept County Member',
      readOn: '2026-12-27',
    });
    const budgetFormRow = directoryRow({
      directory: WY_BUDGET_FORMS_DIRECTORY,
      unit: {
        state: 'WY',
        name: 'Uinta County Fire Protection District',
        kind: 'special_district',
        county: 'Uinta',
      },
      officeTitle: 'Board of Directors',
      holder: holderName('Fresh Budget Member'),
      bodySize: 3,
      sourceUrl: driveFileViewUrl('uintaFire26'),
      quote: 'Uinta County Fire Protection District | Board of Directors | Fresh Budget Member',
      readOn: '2026-12-27',
    });

    const resolved = preferWyBudgetFormsOverCountyLists([
      countyListSameDistrict,
      countyListOtherDistrict,
      budgetFormRow,
    ]);
    expect(resolved.map((r) => r.holder?.full)).toEqual([
      'Kept County Member',
      'Fresh Budget Member',
    ]);
  });

  it('dispatches via readCountyLocalDirectory and respects maxDriveRequests pacing cap', async () => {
    const entry = makeBudgetEntry();
    const responses = new Map<string, string>([
      [
        WY_AUDIT_ROOT_FOLDER_URL,
        makeDriveFolderHtml([
          { id: 'albanyDir', title: 'Albany County', isFolder: true, modified: 'Apr 9' },
        ]),
      ],
      [
        driveFolderUrl('albanyDir'),
        makeDriveFolderHtml([
          { id: 'budgetsDir', title: 'Budget Reports', isFolder: true, modified: 'Apr 9' },
        ]),
      ],
      [
        driveFolderUrl('budgetsDir'),
        makeDriveFolderHtml([
          { id: 'fy27Dir', title: 'FY 2027', isFolder: true, modified: 'Jun 30' },
        ]),
      ],
      [
        driveFolderUrl('fy27Dir'),
        makeDriveFolderHtml([
          {
            id: 'predatorPdf',
            title: 'Albany County Predator Management District Final Budget.pdf',
            isFolder: false,
            modified: 'Jul 10',
          },
        ]),
      ],
    ]);

    const seenUrls: string[] = [];
    const fetcher: Fetcher = {
      fetch() {
        return Promise.reject(
          new Error('fetch() must not be called; reader must use transient streaming'),
        );
      },
      download() {
        return Promise.reject(new Error('download() must not be called'));
      },
      async stream(req, consume) {
        seenUrls.push(req.url);
        const body = responses.get(req.url);
        if (body === undefined) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        const buf = Buffer.from(body, 'utf8');
        await consume(Readable.from([buf]), {
          status: 200,
          contentType: 'text/html',
          contentLength: buf.byteLength,
          contentRange: null,
          etag: null,
          lastModified: null,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: req.url,
          bytes: buf.byteLength,
          aborted: false,
        };
      },
    };

    const ctx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher,
      now: new Date('2026-12-27T12:00:00Z'),
    });

    const result = await readCountyLocalDirectory(ctx, entry);
    // When only appointed/excluded filings exist and zero elected rows are produced,
    // finalizeDirectoryRead fails closed with `format` rather than emitting an empty ok read.
    expect(result.kind).toBe('format');
    expect(result.directory).toBe(WY_BUDGET_FORMS_DIRECTORY);
    // Predator PDF was skipped without ever downloading it, and only robots-allowed /drive/folders/ URLs were fetched
    expect(seenUrls).toEqual([
      driveFolderUrl(WY_AUDIT_ROOT_FOLDER_ID),
      driveFolderUrl('albanyDir'),
      driveFolderUrl('budgetsDir'),
      driveFolderUrl('fy27Dir'),
    ]);

    // When maxDriveRequests caps out before any rows are parsed, returns deferred
    const capped = await readWyBudgetForms(ctx, entry, { maxDriveRequests: 0, paceMs: 0 });
    expect(capped.kind).toBe('deferred');
  });

  it('parses real Google Drive /drive/folders/ HTML fixture and ranks Final before Proposed', async () => {
    const sample = await readSavedSample(join(FIXTURES_DIR, 'wy-budget-albany-fy27-folder.html'));
    const entries = parseDriveFolderEntries(Buffer.from(sample.bytes).toString('utf8'));
    expect(entries).toHaveLength(23);
    expect(entries.every((item) => !item.isFolder)).toBe(true);
    expect(entries[0]?.id).toBe('1CRuxcw_8tEWcN4kvGj1lRS2Mua_QDpyx');
    expect(entries[0]?.title).toBe('Albany County Fire District 1 6-1-26 Proposed Budget.pdf');
    expect(entries[0]?.downloadUrl).toBe(
      'https://drive.usercontent.google.com/download?id=1CRuxcw_8tEWcN4kvGj1lRS2Mua_QDpyx&export=download',
    );

    const groups = groupAndOrderWyBudgetFiles(entries, 2027);
    // Predator, Tourism, Weed & Pest (x2), and Airport (x2) excluded -> 12 elected districts
    expect(groups).toHaveLength(12);
    const centennial = groups.find((g) => g[0]?.baseName === 'Centennial Water and Sewer District');
    expect(centennial?.map((c) => [c.stage, c.entry.id])).toEqual([
      ['final', '1agiY1ms0eZF6SHcioxvCIqZy9c8nYC_6'],
      ['proposed', '1Umuf1KTI2mrH0PI-_o3ik2RkzTCkz6yY'],
    ]);
    const conservation = groups.find(
      (g) => g[0]?.baseName === 'Laramie Rivers Conservation District',
    );
    expect(conservation?.map((c) => [c.stage, c.entry.id])).toEqual([
      ['final', '19d2VuhRTwo0jPyBVle02I4l0FzRT-4ij'],
      ['proposed', '1YqY6XirNpmhojz0hxhtByp-hyn-mVhSJ'],
    ]);
  });

  it('parses six real redacted FY 2027 WY Audit budget forms across four counties and six district types with zero PII', async () => {
    const cases = [
      {
        file: 'wy-budget-albany-fire-1.json',
        county: 'Albany',
        fallback: 'Albany County Fire District 1',
        expectedName: 'Albany County Fire District 1',
        expectedPrinted: 3,
        expectedSize: 3,
        expectedRows: 3,
        expectedStage: 'proposed' as const,
      },
      {
        file: 'wy-budget-laramie-rivers-conservation.json',
        county: 'Albany',
        fallback: 'Laramie Rivers Conservation District',
        expectedName: 'Laramie Rivers Conservation District',
        expectedPrinted: 5,
        expectedSize: 5,
        expectedRows: 5,
        expectedStage: 'final' as const,
      },
      {
        file: 'wy-budget-burlington-cemetery.json',
        county: 'Big Horn',
        fallback: 'Burlington Cemetery District',
        expectedName: 'Burlington Cemetery District',
        expectedPrinted: 6,
        expectedSize: 6,
        expectedRows: 6,
        expectedStage: 'final' as const,
      },
      {
        file: 'wy-budget-south-bighorn-hospital.json',
        county: 'Big Horn',
        fallback: 'South Big Horn County Hospital District',
        expectedName: 'South Big Horn County Hospital District',
        expectedPrinted: 5,
        expectedSize: 5,
        expectedRows: 5,
        expectedStage: 'final' as const,
      },
      {
        file: 'wy-budget-mile-hi-isd.json',
        county: 'Natrona',
        fallback: 'Mile Hi Improvement and Service District',
        expectedName: 'Mile Hi Improvement and Service District',
        expectedPrinted: 3,
        expectedSize: 3,
        expectedRows: 2, // 1 term expired 2026-11-30
        expectedStage: 'proposed' as const,
      },
      {
        file: 'wy-budget-west-gros-ventre-water.json',
        county: 'Teton',
        fallback: 'West Gros Ventre Butte Water District',
        expectedName: 'West Gros Ventre Butte Water District', // normalizes printed "Disrict" typo
        expectedPrinted: 5,
        expectedSize: 5,
        expectedRows: 3, // 1 Open Position + 1 expired 2026-11-03 + 3 current through 2028-11-07
        expectedStage: 'final' as const,
      },
    ];

    for (const tc of cases) {
      const sample = await readSavedSample(join(FIXTURES_DIR, tc.file));
      const pages = JSON.parse(
        Buffer.from(sample.bytes).toString('utf8'),
      ) as readonly (readonly PdfLine[])[];
      const parsed = parseWyBudgetFormPages({
        pages,
        directory: WY_BUDGET_FORMS_DIRECTORY,
        folderCounty: tc.county,
        fallbackDistrictName: tc.fallback,
        sourceUrl: sample.meta.url,
        readOn: '2026-12-27',
        rejectCrossCountyMismatch: true,
      });

      expect(parsed.hasBoardTable, tc.file).toBe(true);
      expect(parsed.countyMismatch, tc.file).toBe(false);
      expect(parsed.printedCounty, tc.file).toBe(tc.county);
      expect(parsed.districtName, tc.file).toBe(tc.expectedName);
      expect(parsed.stage, tc.file).toBe(tc.expectedStage);
      expect(parsed.printedSeats, tc.file).toBe(tc.expectedPrinted);
      expect(parsed.bodySize, tc.file).toBe(tc.expectedSize);
      expect(parsed.rows, tc.file).toHaveLength(tc.expectedRows);
      for (const row of parsed.rows) {
        expect(rowCarriesContact(row), tc.file).toBe(false);
        expect(row.quote, tc.file).not.toMatch(/@|\b\d{3}[-.)\s]\d{3}[-.\s]\d{4}\b/u);
      }
    }
  });

  it('enforces s09-local office precedence so WY budget forms beat stale county lists even with fewer rows or later alphabetical key without adding seats', () => {
    type TestHolding = {
      readonly kind: string;
      readonly officeKey: string;
      readonly directory: string;
      readonly holder: string;
      readonly proof: { readonly source_url: string | null };
    };

    const mk = (
      officeKey: string,
      directory: string,
      holder: string,
      url = 'https://example.gov/',
    ): TestHolding => ({
      kind: 'directory',
      officeKey,
      directory,
      holder,
      proof: { source_url: url },
    });

    // 1. Teton West Gros Ventre Butte Water District: 2026 budget form has 3 current holders
    //    (+ 1 vacant + 1 expired), whereas stale wy-teton-local-directory lists 5 names.
    //    Without preferWyBudgetFormHoldings, leagueFallback would pick the 5-row stale county list!
    const tetonOffice = 'wy-west-gros-ventre-butte-water-district-board-of-directors';
    const tetonBudget = [
      mk(tetonOffice, WY_BUDGET_FORMS_DIRECTORY, 'Keith Soper', driveFileViewUrl('teton1')),
      mk(tetonOffice, WY_BUDGET_FORMS_DIRECTORY, 'Michelle Wolf', driveFileViewUrl('teton1')),
      mk(tetonOffice, WY_BUDGET_FORMS_DIRECTORY, 'Jason Wolff', driveFileViewUrl('teton1')),
    ];
    const tetonStaleCounty = [
      mk(tetonOffice, 'wy-teton-local-directory', 'Stale One'),
      mk(tetonOffice, 'wy-teton-local-directory', 'Stale Two'),
      mk(tetonOffice, 'wy-teton-local-directory', 'Stale Three'),
      mk(tetonOffice, 'wy-teton-local-directory', 'Stale Four'),
      mk(tetonOffice, 'wy-teton-local-directory', 'Stale Five'),
    ];

    // 2. Albany County tie (3 vs 3): 'wy-albany-local-directory' sorts BEFORE
    //    'wy-audit-special-district-budgets' alphabetically, yet budget form must win!
    const albanyOffice = 'wy-albany-county-fire-district-1-board-of-directors';
    const albanyBudget = [
      mk(albanyOffice, WY_BUDGET_FORMS_DIRECTORY, 'Matthew Burkhart', driveFileViewUrl('alb1')),
      mk(albanyOffice, WY_BUDGET_FORMS_DIRECTORY, 'Jon Essley', driveFileViewUrl('alb1')),
      mk(albanyOffice, WY_BUDGET_FORMS_DIRECTORY, 'James Jackson', driveFileViewUrl('alb1')),
    ];
    const albanyCounty = [
      mk(albanyOffice, 'wy-albany-local-directory', 'Old Albany A'),
      mk(albanyOffice, 'wy-albany-local-directory', 'Old Albany B'),
      mk(albanyOffice, 'wy-albany-local-directory', 'Old Albany C'),
    ];

    // 3. Conservation district with its own website (Tier 1 primary source): primary website wins
    //    over BOTH budget form and county list via leagueFallback; sources never add up.
    const consOffice = 'wy-laramie-rivers-conservation-district-board-of-supervisors';
    const consPrimary = [
      mk(consOffice, 'wy-conservation-websites', 'Primary Supervisor 1'),
      mk(consOffice, 'wy-conservation-websites', 'Primary Supervisor 2'),
    ];
    const consBudget = [
      mk(consOffice, WY_BUDGET_FORMS_DIRECTORY, 'Budget Supervisor 1'),
      mk(consOffice, WY_BUDGET_FORMS_DIRECTORY, 'Budget Supervisor 2'),
      mk(consOffice, WY_BUDGET_FORMS_DIRECTORY, 'Budget Supervisor 3'),
    ];

    // 4. District absent from budget forms: county directory still fills it cleanly.
    const uintaOnlyOffice = 'wy-evanston-cemetery-district-board-of-trustees';
    const uintaCounty = [mk(uintaOnlyOffice, 'wy-uinta-local-directory', 'Uinta Trustee 1')];

    const allHoldings = [
      ...tetonStaleCounty,
      ...tetonBudget,
      ...albanyCounty,
      ...albanyBudget,
      ...consPrimary,
      ...consBudget,
      ...uintaCounty,
    ];

    const resolved = preferWyBudgetFormHoldings(allHoldings, COUNTY_LOCAL_DIRECTORY_KEYS);
    expect(resolved.dropped).toBe(8); // 5 stale Teton + 3 old Albany county-list rows dropped

    const finalHoldings = leagueFallback(resolved.holdings, [], [], COUNTY_LOCAL_DIRECTORY_KEYS);

    const byOffice = (office: string) =>
      finalHoldings.filter((h) => h.officeKey === office).map((h) => [h.directory, h.holder]);

    expect(byOffice(tetonOffice)).toEqual([
      [WY_BUDGET_FORMS_DIRECTORY, 'Keith Soper'],
      [WY_BUDGET_FORMS_DIRECTORY, 'Michelle Wolf'],
      [WY_BUDGET_FORMS_DIRECTORY, 'Jason Wolff'],
    ]);
    expect(byOffice(albanyOffice)).toEqual([
      [WY_BUDGET_FORMS_DIRECTORY, 'Matthew Burkhart'],
      [WY_BUDGET_FORMS_DIRECTORY, 'Jon Essley'],
      [WY_BUDGET_FORMS_DIRECTORY, 'James Jackson'],
    ]);
    expect(byOffice(consOffice)).toEqual([
      ['wy-conservation-websites', 'Primary Supervisor 1'],
      ['wy-conservation-websites', 'Primary Supervisor 2'],
    ]);
    expect(byOffice(uintaOnlyOffice)).toEqual([['wy-uinta-local-directory', 'Uinta Trustee 1']]);

    // Pre-match stored DirectoryHolder filter also blocks stale county rows when the budget form
    // only emitted a size-only row (all printed chairs expired).
    const preFiltered = preferWyBudgetFormDirectoryHolders(
      [
        {
          directory: WY_BUDGET_FORMS_DIRECTORY,
          unit_name: 'Antelope Gap Rural Fire District',
          unit_county: 'Platte',
          unit_kind: 'special_district',
          name: null,
        },
        {
          directory: 'wy-platte-local-directory',
          unit_name: 'Antelope Gap Fire Protection District',
          unit_county: 'Platte',
          unit_kind: 'special_district',
          name: 'Stale Expired Trustee',
        },
        {
          directory: 'wy-platte-local-directory',
          unit_name: 'Wheatland Cemetery District',
          unit_county: 'Platte',
          unit_kind: 'special_district',
          name: 'Current Cemetery Trustee',
        },
      ],
      COUNTY_LOCAL_DIRECTORY_KEYS,
    );
    expect(preFiltered.map((r) => [r.directory, r.name])).toEqual([
      [WY_BUDGET_FORMS_DIRECTORY, null],
      ['wy-platte-local-directory', 'Current Cemetery Trustee'],
    ]);
  });

  it('falls back up to 2 prior FY folders (2026, 2025), keeps only post-2026 terms on fallback forms, resolves 69 settled spelling pairs, blocks 17 dissolved districts, and includes Weston County Hospital Board', async () => {
    const fyEntries: DriveFolderEntry[] = [
      {
        id: 'fy24',
        title: 'FY 2024',
        isFolder: true,
        lastModified: 'Jul 1',
        viewUrl: driveFolderUrl('fy24'),
        downloadUrl: driveFileDownloadUrl('fy24'),
      },
      {
        id: 'fy25',
        title: 'FY 2025',
        isFolder: true,
        lastModified: 'Jul 1',
        viewUrl: driveFolderUrl('fy25'),
        downloadUrl: driveFileDownloadUrl('fy25'),
      },
      {
        id: 'fy26',
        title: 'FY 2026',
        isFolder: true,
        lastModified: 'Jul 1',
        viewUrl: driveFolderUrl('fy26'),
        downloadUrl: driveFileDownloadUrl('fy26'),
      },
      {
        id: 'fy27',
        title: 'FY 2027',
        isFolder: true,
        lastModified: 'Jul 1',
        viewUrl: driveFolderUrl('fy27'),
        downloadUrl: driveFileDownloadUrl('fy27'),
      },
    ];
    // At most 2 prior years back from FY 2027 -> [2027, 2026, 2025] (excludes 2024)
    expect(pickFyFoldersWithFallback(fyEntries).map((f) => f.fyYear)).toEqual([2027, 2026, 2025]);

    // Prior-year FY 2026 fallback form keeps ONLY members whose printed term ends after 2026
    // (drops both <= 2026-12-31 AND blank/undated rows!)
    const fallbackPages = makeBudgetFormPages({
      fyLine: 'FY 7/1/25-6/30/26',
      districtTitle: 'Seven Mile Water and Sewer District',
      countyLine: 'Albany County',
      hearingDate: '7/16/2025',
      boardRows: [
        { name: 'Alice Prairie', term: '12/31/28', phone: '307-555-0111' },
        { name: 'Brian Meadow', term: '6/30/27', phone: '307-555-0112' },
        { name: 'Carol Expired', term: '12/31/26', phone: '307-555-0113' },
        { name: 'David Past', term: '11/04/26', phone: '307-555-0114' },
        { name: 'Elena Undated', phone: '307-555-0115' },
      ],
    });
    const fallbackParsed = parseWyBudgetFormPages({
      pages: fallbackPages,
      directory: WY_BUDGET_FORMS_DIRECTORY,
      folderCounty: 'Albany',
      fallbackDistrictName: 'Seven Mile Water and Sewer District',
      fallbackFyYear: 2026,
      sourceUrl: driveFileViewUrl('fallback1'),
      readOn: '2026-12-29',
      requireTermEndAfterYear: 2026,
    });
    expect(fallbackParsed.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Alice Prairie', '2028-12-31'],
      ['Brian Meadow', '2027-06-30'],
    ]);

    // Weston County Hospital District (7 members, no printed term ends on current FY 2027 form)
    expect(WY_SUPPLEMENTAL_BUDGET_FORMS).toHaveLength(1);
    expect(WY_SUPPLEMENTAL_BUDGET_FORMS[0]?.url).toBe(
      'https://www.westongov.com/wp-content/uploads/2026/08/WC-Hospital-Dist-FY-26.27-Final.pdf',
    );
    const westonHospitalPages = makeBudgetFormPages({
      districtTitle: 'Weston County Hospital District',
      countyLine: 'Weston County',
      boardRows: [
        { name: 'Alice One' },
        { name: 'Brian Two' },
        { name: 'Carol Three' },
        { name: 'David Four' },
        { name: 'Elena Five' },
        { name: 'Frank Six' },
        { name: 'Grace Seven' },
      ],
    });
    const westonForm = WY_SUPPLEMENTAL_BUDGET_FORMS[0];
    if (westonForm === undefined) throw new Error('missing Weston supplemental form');
    const westonParsed = parseWyBudgetFormPages({
      pages: westonHospitalPages,
      directory: WY_BUDGET_FORMS_DIRECTORY,
      folderCounty: 'Weston',
      fallbackDistrictName: 'Weston County Health Services',
      sourceUrl: westonForm.url,
      readOn: '2026-12-29',
      fallbackAsOf: '2026-05-05',
    });
    expect(westonParsed.districtName).toBe('Weston County Health Services');
    expect(westonParsed.bodySize).toBe(7);
    expect(westonParsed.rows).toHaveLength(7);

    // Settled spelling aliases resolve variant spellings to canonical Census unit names
    expect(
      resolveWyBudgetDistrictAlias('Laramie', 'Deike Estates Improvement and Service District'),
    ).toEqual({
      censusName: 'Dieke Estates Improvement and Service District',
      censusUnitKey: 'census:160070',
    });
    expect(resolveWyBudgetDistrictAlias('Teton', 'SPSC Improvement and Service Dist')).toEqual({
      censusName: 'South Park Service Center (spsc) Improvement & Service District',
      censusUnitKey: 'census:250043',
    });
    expect(resolveWyBudgetDistrictAlias('Laramie', 'Laramie County Fire District No 5')).toEqual({
      censusName: 'Pine Bluffs Fire District 5',
      censusUnitKey: 'census:140996',
    });
    expect(
      resolveWyBudgetDistrictAlias(
        'Park',
        'Park County Fire Protection District No 4 - Clark Fire Department',
      ),
    ).toEqual({
      censusName: 'Clark Fire Protection District',
      censusUnitKey: 'census:137041',
    });

    // 17 dissolved Wyoming districts are blocked from fallback resurrection and closed in unit-overrides.yaml
    expect(WY_DISSOLVED_SPECIAL_DISTRICTS.size).toBe(17);
    expect(isDissolvedWyDistrict('Campbell', 'South Douglas Highway Water & Sewer District')).toBe(
      true,
    );
    const dissolvedAttempt = parseWyBudgetFormPages({
      pages: makeBudgetFormPages({
        fyLine: 'FY 7/1/24-6/30/25',
        districtTitle: 'South Douglas Highway Water & Sewer District',
        countyLine: 'Campbell County',
        boardRows: [
          { name: 'Alice One', term: '12/31/28' },
          { name: 'Brian Two', term: '12/31/28' },
          { name: 'Carol Three', term: '12/31/28' },
        ],
      }),
      directory: WY_BUDGET_FORMS_DIRECTORY,
      folderCounty: 'Campbell',
      fallbackDistrictName: 'South Douglas Highway Water & Sewer District',
      sourceUrl: driveFileViewUrl('dissolved1'),
      readOn: '2026-12-29',
    });
    expect(dissolvedAttempt.rows).toEqual([]);

    // Verify all 8 missing districts added and 17 dissolved districts closed in data/unit-overrides.yaml
    const overrides = await loadUnitOverrides();
    const wyAdded = overrides.filter((o) => o.add === true && o.fips_state === '56');
    const wyDissolved = overrides.filter(
      (o) => o.exclude === true && o.ended_on !== undefined && o.reason.includes('Wyoming'),
    );
    expect(wyAdded).toHaveLength(8);
    expect(wyDissolved).toHaveLength(17);
  });
});
