import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import type { PipelineEnv } from '../../env.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CA_COUNTY_2026_SOURCES,
  CA_COUNTY_DEFAULT_TERM_START,
  CA_JUNE_2026_DATE,
  CA_LA_COUNTY_TERM_START,
  CA_NOVEMBER_2026_DATE,
  caCountyFilesSource,
  caCountyTermStart,
  evaluateCaCountyFileCertification,
  findCaCounty2026Source,
  isCaJuneMajorityWin,
  listCaJune2026Counties,
  listCaJuneElectingCounties,
  listCaMissingJune2026Counties,
  listCaNovember2026Counties,
  parseCaCountyFile,
  sanitizeCaCountyTallies,
  selectCaArchiveFile,
} from './ca-county-files.ts';
import { classifyCaCountyTitle, resolveCaCountyContests } from './ca-county.ts';
import { parseCountyCanvassLines } from './county-canvass-pdf.ts';
import type { InventoryResolveContext } from './contest.ts';
import { runStateResults } from './index.ts';
import { ExportSidecarSchema, exportKey } from './store.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

function requireCounty(fips: string) {
  const found = findCaCounty2026Source(fips);
  if (found === null) throw new Error(`missing CA county fixture: ${fips}`);
  return found;
}

function makeUnit(fips: string, county: string): UnitIndexEntry {
  return {
    key: `census:${fips}0`,
    kind: 'county',
    name: county,
    folded: foldUnitName(county, []),
    countyGeoids: [fips],
    active: true,
  };
}

function makeCountyOffices(
  prefix: string,
  unitKey: string,
  fips: string,
  label: string,
): ContestOffice[] {
  const countyDistrict = `tiger:county:${fips}`;
  return [
    {
      slug: `ca-${prefix}-sup-1`,
      title: `${label} Board of Supervisors, District 1`,
      jurisdictionKey: unitKey,
      districtKey: `parent_fallback:${unitKey}:district-1`,
      officeTypeId: 'county-commission',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-sup-3`,
      title: `${label} Board of Supervisors, District 3`,
      jurisdictionKey: unitKey,
      districtKey: `parent_fallback:${unitKey}:district-3`,
      officeTypeId: 'county-commission',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-auditor`,
      title: `${label} Auditor`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'county-row-other',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-treasurer`,
      title: `${label} Treasurer`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'county-treasurer',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-tax-collector`,
      title: `${label} Tax Collector`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'county-row-other',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-sheriff`,
      title: `${label} Sheriff`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'sheriff',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-assessor`,
      title: `${label} Assessor`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'county-assessor',
      seats: 1,
      placeholder: false,
    },
    {
      slug: `ca-${prefix}-supt`,
      title: `${label} Superintendent of Schools`,
      jurisdictionKey: unitKey,
      districtKey: countyDistrict,
      officeTypeId: 'school-superintendent',
      seats: 1,
      placeholder: false,
    },
  ];
}

/** Builds a minimal valid in-memory XLSX workbook with a single worksheet of string rows. */
function makeMinimalXlsx(sheetName: string, rows: readonly (readonly string[])[]): Uint8Array {
  const esc = (s: string) =>
    s
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const colLetter = (idx: number): string => String.fromCharCode(65 + idx);
  const sheetRows = rows
    .map((cells, rIdx) => {
      const rNum = String(rIdx + 1);
      const cellXml = cells
        .map(
          (val, cIdx) =>
            `<c r="${colLetter(cIdx)}${rNum}" t="inlineStr"><is><t>${esc(val)}</t></is></c>`,
        )
        .join('');
      return `<row r="${rNum}">${cellXml}</row>`;
    })
    .join('');

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '</Types>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';
  const workbook =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
    '</workbook>';
  const wbRels =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '</Relationships>';
  const worksheet =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetData>${sheetRows}</sheetData>` +
    '</worksheet>';

  return new Uint8Array(
    storedZip([
      { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
      { name: '_rels/.rels', data: Buffer.from(rels, 'utf8') },
      { name: 'xl/workbook.xml', data: Buffer.from(workbook, 'utf8') },
      { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(wbRels, 'utf8') },
      { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(worksheet, 'utf8') },
    ]),
  );
}

describe('California 58-county 2026 registry', () => {
  it('registers all 58 counties with exact June/November coverage, publishers, term starts, and statutory exceptions', () => {
    expect(CA_COUNTY_2026_SOURCES).toHaveLength(58);
    expect(new Set(CA_COUNTY_2026_SOURCES.map((c) => c.fips)).size).toBe(58);
    expect(new Set(CA_COUNTY_2026_SOURCES.map((c) => c.county)).size).toBe(58);

    // 17 county-hosted June URLs + 53 archive-backed June counties = 55 of 58 counties with June files.
    const juneCountySites = CA_COUNTY_2026_SOURCES.filter(
      (c) => c.june?.countySiteUrl !== undefined,
    );
    const juneArchive = CA_COUNTY_2026_SOURCES.filter((c) => c.june?.archiveEntry !== undefined);
    expect(juneCountySites).toHaveLength(17);
    expect(juneArchive).toHaveLength(53);
    expect(listCaJune2026Counties()).toHaveLength(55);

    // 54 June-electing counties (San Diego excluded by Charter § 401.3).
    expect(listCaJuneElectingCounties()).toHaveLength(54);
    expect(listCaJuneElectingCounties().some((c) => c.fips === '06073')).toBe(false);

    // 3 missing-June counties: Del Norte, Lassen, Plumas.
    expect(listCaMissingJune2026Counties().map((c) => c.county)).toEqual([
      'Del Norte County',
      'Lassen County',
      'Plumas County',
    ]);
    for (const missing of listCaMissingJune2026Counties()) {
      expect(missing.missingJuneReason).toBe('no_june_2026_file_published');
    }

    // All 58 counties have a November 3, 2026 runoff source.
    expect(listCaNovember2026Counties()).toHaveLength(58);
    expect(CA_COUNTY_2026_SOURCES.every((c) => c.november.archiveEntry !== undefined)).toBe(true);

    // County is always the publisher even for archive-backed counties (Placer, Fresno, Mendocino).
    for (const entry of CA_COUNTY_2026_SOURCES) {
      expect(entry.publisher).toContain(entry.county);
      expect(entry.publisher.toLowerCase()).not.toContain('openelections');
    }
    for (const fips of ['06019', '06045', '06061']) {
      const entry = findCaCounty2026Source(fips);
      expect(entry?.june?.countySiteUrl).toBeUndefined();
      expect(entry?.june?.archiveEntry).toBeDefined();
    }

    // Term start dates: Los Angeles began December 7, 2026; all other 57 counties begin January 4, 2027.
    expect(caCountyTermStart('06037')).toBe(CA_LA_COUNTY_TERM_START);
    expect(caCountyTermStart('Los Angeles County')).toBe('2026-12-07');
    for (const entry of CA_COUNTY_2026_SOURCES) {
      if (entry.fips === '06037') {
        expect(entry.termStart).toBe('2026-12-07');
      } else {
        expect(entry.termStart).toBe(CA_COUNTY_DEFAULT_TERM_START);
      }
    }

    // Orange and Sierra June county-site URLs are flagged as unofficial traps.
    expect(findCaCounty2026Source('06059')?.june?.countySiteUnofficialTrap).toBe(true);
    expect(findCaCounty2026Source('06091')?.june?.countySiteUnofficialTrap).toBe(true);
    expect(findCaCounty2026Source('06073')?.juneElects).toBe(false);
  });
});

describe('Cal. Elec. Code § 8140 majority check & unofficial-file guard', () => {
  it('requires strictly greater than 50% of all votes cast to win outright in June', () => {
    expect(isCaJuneMajorityWin(501, 1000)).toBe(true);
    expect(isCaJuneMajorityWin(500, 1000)).toBe(false);
    expect(isCaJuneMajorityWin(499, 1000)).toBe(false);
    expect(isCaJuneMajorityWin(12500, 12500)).toBe(true);
    expect(isCaJuneMajorityWin(0, 0)).toBe(false);
    expect(isCaJuneMajorityWin(0, 100)).toBe(false);
  });

  it('rejects Orange and Sierra "Unofficial Results" and any preliminary file while accepting certified editions', async () => {
    // Orange County Run 22 trap: link/title says "Official cumulative report" while page prints "Unofficial Results".
    const orangeUnofficialCsv = Buffer.from(
      [
        'Official cumulative report, run 22 - Unofficial Results',
        'Contest,Candidate,Total Votes',
        'County Supervisor, District 1,Janet Nguyen,120000',
        'County Supervisor, District 1,Vicente Sarmiento,80000',
      ].join('\n'),
      'utf8',
    );
    const orangeRejected = await parseCaCountyFile(orangeUnofficialCsv, {
      county: '06059',
      electionDate: CA_JUNE_2026_DATE,
      format: 'csv',
    });
    expect(orangeRejected.status).toBe('rejected_unofficial');
    expect(orangeRejected.certified).toBe(false);
    expect(orangeRejected.tallies).toEqual([]);

    // Sierra County June cumulative report trap: prints "Unofficial Results" in header.
    const sierraUnofficialTxt = Buffer.from(
      [
        'SIERRA COUNTY JUNE 2, 2026 PRIMARY ELECTION',
        'Unofficial Results - Cumulative Report',
        'County Assessor',
        'Vote For 1',
        'Laura Marshall 1,240',
        'Total Votes Cast 1,240',
      ].join('\n'),
      'utf8',
    );
    const sierraRejected = await parseCaCountyFile(sierraUnofficialTxt, {
      county: '06091',
      electionDate: CA_JUNE_2026_DATE,
      format: 'txt',
    });
    expect(sierraRejected.status).toBe('rejected_unofficial');
    expect(sierraRejected.certified).toBe(false);
    expect(sierraRejected.tallies).toEqual([]);

    // Preliminary edition is also rejected.
    expect(evaluateCaCountyFileCertification('Preliminary Election Results Report').accepted).toBe(
      false,
    );
    expect(evaluateCaCountyFileCertification('Preliminary Election Results Report').reason).toBe(
      'rejected_preliminary',
    );

    // Certified Statement of Votes Cast for Orange County IS accepted.
    const orangeCertifiedCsv = Buffer.from(
      [
        'ORANGE COUNTY CERTIFIED OFFICIAL FINAL RESULTS - JUNE 2, 2026',
        'Contest,Candidate,Total Votes',
        '"County Supervisor, District 1",Janet Nguyen,125000',
        '"County Supervisor, District 1",Vicente Sarmiento,75000',
      ].join('\n'),
      'utf8',
    );
    const orangeAccepted = await parseCaCountyFile(orangeCertifiedCsv, {
      county: '06059',
      electionDate: CA_JUNE_2026_DATE,
      format: 'csv',
    });
    expect(orangeAccepted.status).toBe('ok');
    expect(orangeAccepted.certified).toBe(true);
    expect(orangeAccepted.tallies).toHaveLength(1);
    expect(orangeAccepted.tallies[0]?.candidates[0]?.name).toBe('Janet Nguyen');

    // Certified XLSX accepted, Unofficial XLSX rejected.
    const unofficialXlsx = makeMinimalXlsx('Unofficial Results', [
      ['Unofficial Cumulative Results - Sierra County'],
      ['Contest', 'Candidate', 'Total Votes'],
      ['County Sheriff', 'Mike Fisher', '1200'],
    ]);
    const officialXlsx = makeMinimalXlsx('Official Canvass', [
      ['Sierra County Official Canvass - June 2, 2026'],
      ['Contest', 'Candidate', 'Total Votes'],
      ['County Sheriff', 'Mike Fisher', '1200'],
    ]);
    expect(
      (
        await parseCaCountyFile(unofficialXlsx, {
          county: '06091',
          electionDate: CA_JUNE_2026_DATE,
        })
      ).status,
    ).toBe('rejected_unofficial');
    const officialXlsxParsed = await parseCaCountyFile(officialXlsx, {
      county: '06091',
      electionDate: CA_JUNE_2026_DATE,
    });
    expect(officialXlsxParsed.status).toBe('ok');
    expect(officialXlsxParsed.certified).toBe(true);
    expect(officialXlsxParsed.tallies[0]?.candidates[0]?.name).toBe('Mike Fisher');
  });

  it('parses XML and HTML/text county files and strips all personal contact info (zero PII)', async () => {
    const xml = Buffer.from(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<ElectionResult>\n' +
        '  <ElectionName>Official Final Results - June 2, 2026 Primary</ElectionName>\n' +
        '  <Contest text="County Assessor" voteFor="1" isQuestion="false">\n' +
        '    <Choice text="Elena Morales elena@example.com 555-234-5678" totalVotes="18400" />\n' +
        '    <Choice text="Devon Brooks" totalVotes="9100" />\n' +
        '    <Choice text="Write-In" totalVotes="50" />\n' +
        '  </Contest>\n' +
        '</ElectionResult>\n',
      'utf8',
    );
    const parsedXml = await parseCaCountyFile(xml, {
      county: '06047',
      electionDate: CA_JUNE_2026_DATE,
      format: 'xml',
    });
    expect(parsedXml.status).toBe('ok');
    expect(parsedXml.certified).toBe(true);
    expect(parsedXml.tallies).toHaveLength(1);
    expect(parsedXml.tallies[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Devon Brooks', 9100],
      ['Elena Morales', 18400],
    ]);
    expect(parsedXml.tallies[0]?.writeInTotal).toBe(50);

    const html = Buffer.from(
      '<html><head><title>Official Canvass - June 2, 2026</title></head><body><pre>\n' +
        'Official Final Results\n' +
        'County Sheriff\n' +
        'Vote For 1\n' +
        'Robert Luna 410,000\n' +
        'Alex Villanueva 220,000\n' +
        'Total Votes Cast 630,000\n' +
        '</pre></body></html>',
      'utf8',
    );
    const parsedHtml = await parseCaCountyFile(html, {
      county: '06037',
      electionDate: CA_JUNE_2026_DATE,
      format: 'html',
    });
    expect(parsedHtml.status).toBe('ok');
    expect(parsedHtml.certified).toBe(true);
    expect(parsedHtml.termStart).toBe('2026-12-07');
    expect(parsedHtml.tallies[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Alex Villanueva', 220000],
      ['Robert Luna', 410000],
    ]);
  });

  it('selects non-unofficial archive files in priority order and skips unofficial archive copies', () => {
    const orange = findCaCounty2026Source('06059');
    if (orange === null) throw new Error('missing Orange County');
    const blobs = [
      {
        path: '2026/primary/2026 Orange County, CA precinct-level results/Unofficial_Run22.csv',
        size: 1000,
      },
      {
        path: '2026/primary/2026 Orange County, CA precinct-level results/Official_Statement_of_Votes.xlsx',
        size: 2000,
      },
      {
        path: '2026/primary/2026 Orange County, CA precinct-level results/Official_Summary.pdf',
        size: 3000,
      },
    ];
    expect(selectCaArchiveFile(blobs, orange, CA_JUNE_2026_DATE)).toEqual({
      path: '2026/primary/2026 Orange County, CA precinct-level results/Official_Statement_of_Votes.xlsx',
      format: 'xlsx',
    });

    // If only an unofficial file exists in the archive, selectCaArchiveFile returns null.
    const [firstBlob] = blobs;
    expect(firstBlob).toBeDefined();
    expect(
      selectCaArchiveFile(firstBlob === undefined ? [] : [firstBlob], orange, CA_JUNE_2026_DATE),
    ).toBeNull();
  });
});

describe('caCountyFilesSource end-to-end with runStateResults', () => {
  it('enforces June >50% outright wins vs <=50% runoff holds, San Diego Charter § 401.3, Orange unofficial rejection, combined multi-post titles, and bare Treasurer guard', async () => {
    const bucket = createMemoryBucket();
    const fresno = requireCounty('06019');
    const orange = requireCounty('06059');
    const sanDiego = requireCounty('06073');

    const source = caCountyFilesSource([fresno, orange, sanDiego]);

    // 1. Fresno County June 2, 2026 certified CSV:
    //    - District 1 Supervisor: 60% outright win (>50%) -> winner: true
    //    - District 3 Supervisor: 45% / 35% / 20% (<=50%) -> winner: false on all (waits for Nov runoff)
    //    - Exact 50.0% Sheriff: 5000 / 3000 / 2000 -> winner: false on all (Cal. Elec. Code § 8140 needs >50%)
    //    - Combined Auditor-Controller-Treasurer-Tax Collector: 70% outright win -> fills all 3 posts!
    //    - Bare "TREASURER": State Treasurer -> NEVER mapped to county treasurer!
    const fresnoJuneCsv = Buffer.from(
      [
        'FRESNO COUNTY OFFICIAL FINAL RESULTS - JUNE 2, 2026 PRIMARY ELECTION',
        'Contest,Candidate,Election Day,Vote by Mail',
        '"County Supervisor, District 1",Maria Castellanos,12000,18000',
        '"County Supervisor, District 1",David Kim,8000,12000',
        '"County Supervisor, District 3",Samuel Ortega,9000,9000',
        '"County Supervisor, District 3",Hannah Cho,7000,7000',
        '"County Supervisor, District 3",Marcus Bell,4000,4000',
        'County Sheriff,John Zanoni,2500,2500',
        'County Sheriff,Patel Singh,1500,1500',
        'County Sheriff,Claire Reed,1000,1000',
        'Auditor-Controller-Treasurer-Tax Collector,Oscar Garcia,21000,14000',
        'Auditor-Controller-Treasurer-Tax Collector,Nina Patel,9000,6000',
        'TREASURER,Fiona Ma,30000,20000',
      ].join('\n'),
      'utf8',
    );
    const fresnoJuneKey = exportKey(
      source,
      CA_JUNE_2026_DATE,
      '2026-07-10',
      '06019-primary-archive.csv',
    );
    const fWritten = await bucket.putBytes(fresnoJuneKey, fresnoJuneCsv, 'text/csv');
    await bucket.putJson(
      `${fresnoJuneKey}.json`,
      {
        url: 'https://raw.githubusercontent.com/openelections/openelections-sources-ca/abc/2026/primary/fresno.csv',
        fetched_at: '2026-07-10T12:00:00.000Z',
        sha256: fWritten.sha256,
        etag: null,
        last_modified: null,
        bytes: fWritten.bytes,
      },
      ExportSidecarSchema,
    );

    // 2. Fresno County November 3, 2026 runoff CSV for District 3 Supervisor & Sheriff:
    const fresnoNovCsv = Buffer.from(
      [
        'FRESNO COUNTY CERTIFIED OFFICIAL CANVASS - NOVEMBER 3, 2026 GENERAL ELECTION',
        'Contest,Candidate,Total Votes',
        '"County Supervisor, District 3",Samuel Ortega,24000',
        '"County Supervisor, District 3",Hannah Cho,21000',
        'County Sheriff,John Zanoni,28000',
        'County Sheriff,Patel Singh,22000',
      ].join('\n'),
      'utf8',
    );
    const fresnoNovKey = exportKey(
      source,
      CA_NOVEMBER_2026_DATE,
      '2026-12-10',
      '06019-general-archive.csv',
    );
    const fNovWritten = await bucket.putBytes(fresnoNovKey, fresnoNovCsv, 'text/csv');
    await bucket.putJson(
      `${fresnoNovKey}.json`,
      {
        url: 'https://raw.githubusercontent.com/openelections/openelections-sources-ca/abc/2026/general/fresno.csv',
        fetched_at: '2026-12-10T12:00:00.000Z',
        sha256: fNovWritten.sha256,
        etag: null,
        last_modified: null,
        bytes: fNovWritten.bytes,
      },
      ExportSidecarSchema,
    );

    // 3. Orange County UNOFFICIAL June 2, 2026 file -> must emit ZERO rows!
    const orangeUnofficial = Buffer.from(
      [
        'Unofficial Results - Orange County June 2, 2026',
        'Contest,Candidate,Total Votes',
        'County Assessor,Claude Parrish,180000',
      ].join('\n'),
      'utf8',
    );
    const orangeKey = exportKey(
      source,
      CA_JUNE_2026_DATE,
      '2026-07-10',
      '06059-primary-county.csv',
    );
    const oWritten = await bucket.putBytes(orangeKey, orangeUnofficial, 'text/csv');
    await bucket.putJson(
      `${orangeKey}.json`,
      {
        url: 'https://ocvote.gov/fileadmin/live/pri2026/Run_22/cumulative.csv',
        fetched_at: '2026-07-10T12:00:00.000Z',
        sha256: oWritten.sha256,
        etag: null,
        last_modified: null,
        bytes: oWritten.bytes,
      },
      ExportSidecarSchema,
    );

    // 4. San Diego County June 2, 2026 (even with 70% majority -> Charter § 401.3 forbids June winners!)
    //    AND San Diego County November 3, 2026 runoff (elects normally!).
    const sdJuneCsv = Buffer.from(
      [
        'SAN DIEGO COUNTY CERTIFIED OFFICIAL CANVASS - JUNE 2, 2026',
        'Contest,Candidate,Total Votes',
        'County Sheriff,Kelly Martinez,210000',
        'County Sheriff,John Hemmerling,90000',
      ].join('\n'),
      'utf8',
    );
    const sdJuneKey = exportKey(
      source,
      CA_JUNE_2026_DATE,
      '2026-07-10',
      '06073-primary-archive.csv',
    );
    const sdJWritten = await bucket.putBytes(sdJuneKey, sdJuneCsv, 'text/csv');
    await bucket.putJson(
      `${sdJuneKey}.json`,
      {
        url: 'https://raw.githubusercontent.com/openelections/openelections-sources-ca/abc/2026/primary/sandiego.csv',
        fetched_at: '2026-07-10T12:00:00.000Z',
        sha256: sdJWritten.sha256,
        etag: null,
        last_modified: null,
        bytes: sdJWritten.bytes,
      },
      ExportSidecarSchema,
    );

    const sdNovCsv = Buffer.from(
      [
        'SAN DIEGO COUNTY CERTIFIED OFFICIAL CANVASS - NOVEMBER 3, 2026',
        'Contest,Candidate,Total Votes',
        'County Sheriff,Kelly Martinez,310000',
        'County Sheriff,John Hemmerling,240000',
      ].join('\n'),
      'utf8',
    );
    const sdNovKey = exportKey(
      source,
      CA_NOVEMBER_2026_DATE,
      '2026-12-10',
      '06073-general-archive.csv',
    );
    const sdNWritten = await bucket.putBytes(sdNovKey, sdNovCsv, 'text/csv');
    await bucket.putJson(
      `${sdNovKey}.json`,
      {
        url: 'https://raw.githubusercontent.com/openelections/openelections-sources-ca/abc/2026/general/sandiego.csv',
        fetched_at: '2026-12-10T12:00:00.000Z',
        sha256: sdNWritten.sha256,
        etag: null,
        last_modified: null,
        bytes: sdNWritten.bytes,
      },
      ExportSidecarSchema,
    );

    const fresnoUnit = makeUnit('06019', 'Fresno County');
    const orangeUnit = makeUnit('06059', 'Orange County');
    const sdUnit = makeUnit('06073', 'San Diego County');
    const units = [fresnoUnit, orangeUnit, sdUnit];
    const parse: ParseContext = {
      state: 'CA',
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00Z',
      jurisdictions: [],
      districts: [],
      offices: [
        ...makeCountyOffices('fresno', fresnoUnit.key, '06019', 'Fresno County'),
        ...makeCountyOffices('orange', orangeUnit.key, '06059', 'Orange County'),
        ...makeCountyOffices('sd', sdUnit.key, '06073', 'San Diego County'),
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const inventory: InventoryResolveContext = { rules: [], units, offices: [] };

    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-26T12:00:00.000Z'),
      bucket,
      fetcher: {
        fetch: () => Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' }),
        download: () => Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' }),
        stream: () => Promise.reject(new Error('unused')),
      },
      log: captureLogger().log,
    });

    const outcome = await runStateResults(ctx, 'CA', {
      parseContext: parse,
      certificationByElectionKey: new Map(),
      inventory,
      sources: [source],
    });

    expect(outcome.refusedByGuard).toBe(0);
    const byKey = new Map(outcome.rows.map((r) => [r.source_key, r]));

    // Fresno June District 1: 30,000 / 50,000 = 60% (>50%) -> wins outright in June!
    const fSup1June = byKey.get('ca-fresno-sup-1|2026-06-02|primary|');
    expect(fSup1June?.certified).toBe(true);
    expect(fSup1June?.candidates?.find((c) => c.winner)?.name).toBe('Maria Castellanos');
    expect(fSup1June?.winner_votes).toBe(30000);

    // Fresno June District 3: 18,000 / 40,000 = 45% (<=50%) -> NO June winner!
    const fSup3June = byKey.get('ca-fresno-sup-3|2026-06-02|primary|');
    expect(fSup3June?.candidates?.some((c) => c.winner)).toBe(false);
    expect(fSup3June?.winner_votes).toBeNull();

    // Fresno June Sheriff: 5,000 / 10,000 = exact 50.0% (<=50%) -> NO June winner!
    const fSheriffJune = byKey.get('ca-fresno-sheriff|2026-06-02|primary|');
    expect(fSheriffJune?.candidates?.some((c) => c.winner)).toBe(false);
    expect(fSheriffJune?.winner_votes).toBeNull();

    // Fresno November runoffs: Samuel Ortega (Sup 3) and John Zanoni (Sheriff) win!
    expect(
      byKey.get('ca-fresno-sup-3|2026-11-03|general|')?.candidates?.find((c) => c.winner)?.name,
    ).toBe('Samuel Ortega');
    expect(
      byKey.get('ca-fresno-sheriff|2026-11-03|general|')?.candidates?.find((c) => c.winner)?.name,
    ).toBe('John Zanoni');

    // Combined multi-post title fills all 3 posts (Auditor, Tax Collector, Treasurer) with Oscar Garcia (70% >50%)!
    for (const slug of ['ca-fresno-auditor', 'ca-fresno-tax-collector', 'ca-fresno-treasurer']) {
      const row = byKey.get(`${slug}|2026-06-02|primary|`);
      expect(row?.candidates?.find((c) => c.winner)?.name, slug).toBe('Oscar Garcia');
    }

    // Bare "TREASURER" (Fiona Ma) never leaked into Fresno Treasurer!
    expect(
      byKey
        .get('ca-fresno-treasurer|2026-06-02|primary|')
        ?.candidates?.some((c) => c.name === 'Fiona Ma'),
    ).toBe(false);

    // Orange County unofficial June file produced ZERO rows!
    expect(outcome.rows.filter((r) => r.office_key.startsWith('ca-orange-'))).toEqual([]);

    // San Diego County Charter § 401.3: ZERO June rows, but November runoff Sheriff wins!
    expect(byKey.get('ca-sd-sheriff|2026-06-02|primary|')).toBeUndefined();
    expect(
      byKey.get('ca-sd-sheriff|2026-11-03|general|')?.candidates?.find((c) => c.winner)?.name,
    ).toBe('Kelly Martinez');
  });

  it('gracefully skips Del Norte, Lassen, Plumas and San Diego on June fetchDate while fetching them in November', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const sha = 'a'.repeat(40);
    const treePayload = JSON.stringify({
      tree: [
        {
          path: '2026/general/2026 Del Norte County, CA precinct-level results/Official_Results.csv',
          type: 'blob',
          size: 500,
        },
        {
          path: '2026/general/2026 Lassen County, CA precinct-level results/Official_Results.csv',
          type: 'blob',
          size: 500,
        },
        {
          path: '2026/general/2026 Plumas County, CA precinct-level results/Official_Results.csv',
          type: 'blob',
          size: 500,
        },
        {
          path: '2026/general/2026 San Diego County, CA precinct-level results/Official_Results.csv',
          type: 'blob',
          size: 500,
        },
        {
          path: '2026/primary/2026 Orange County, CA precinct-level results/Official_Certified.csv',
          type: 'blob',
          size: 500,
        },
      ],
    });

    const fetcher: Fetcher = {
      async fetch(req) {
        requests.push(req);
        const body = req.url.endsWith('/commits/HEAD')
          ? Buffer.from(JSON.stringify({ sha }), 'utf8')
          : Buffer.from(treePayload, 'utf8');
        const cacheKey = `cache/raw/${String(requests.length)}.json`;
        const written = await bucket.putBytes(cacheKey, body, 'application/json');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey,
        };
      },
      async download(req, key) {
        requests.push(req);
        const body = Buffer.from(
          'Official Final Results\nContest,Candidate,Total Votes\nCounty Sheriff,Alex Rivera,1000\n',
          'utf8',
        );
        const written = await bucket.putBytes(key, body, 'text/csv');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/csv',
          etag: null,
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: key,
        };
      },
      stream: () => Promise.reject(new Error('unused')),
    };

    const subset = [
      requireCounty('06015'), // Del Norte (no June)
      requireCounty('06035'), // Lassen (no June)
      requireCounty('06063'), // Plumas (no June)
      requireCounty('06073'), // San Diego (Charter § 401.3: June excluded)
      requireCounty('06059'), // Orange (countySiteUnofficialTrap: bypasses trapped county URL)
    ];
    const source = caCountyFilesSource(subset);
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-26T12:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });

    // June fetchDate: skips Del Norte, Lassen, Plumas, San Diego; bypasses Orange's trapped ocvote.gov URL and fetches certified archive copy.
    const juneStored = await source.fetchDate(ctx, CA_JUNE_2026_DATE, null);
    expect(juneStored?.objectKey).toContain('06059-primary-archive.csv');
    expect(requests.some((r) => r.url.includes('ocvote.gov'))).toBe(false);
    expect(requests.some((r) => r.url.includes('Del%20Norte'))).toBe(false);
    expect(requests.some((r) => r.url.includes('Lassen'))).toBe(false);
    expect(requests.some((r) => r.url.includes('Plumas'))).toBe(false);
    expect(requests.some((r) => r.url.includes('San%20Diego'))).toBe(false);

    // November fetchDate: fetches Del Norte, Lassen, Plumas, and San Diego runoff files cleanly!
    const novStored = await source.fetchDate(ctx, CA_NOVEMBER_2026_DATE, null);
    expect(novStored?.objectKey).toContain('06015-general-archive.csv');
    expect(requests.some((r) => r.url.includes('Del%20Norte'))).toBe(true);
    expect(requests.some((r) => r.url.includes('Lassen'))).toBe(true);
    expect(requests.some((r) => r.url.includes('Plumas'))).toBe(true);
    expect(requests.some((r) => r.url.includes('San%20Diego'))).toBe(true);
  });

  it('refuses Butte County certificate-page lines and no-letter candidates so ca-butte-county-clerk gets 0 false contests', () => {
    // Synthetic Statement of Vote layout modeled on Butte County's November 3, 2026 certified PDF:
    // page 1 is the County Clerk-Recorder certificate of canvass with a punctuation-only line next
    // to a 2,002 figure, followed by a genuine ballot contest on page 2.
    const butteCertificateAndBallot = [
      'STATE OF CALIFORNIA',
      'COUNTY OF BUTTE',
      'CERTIFICATE OF COUNTY CLERK TO RESULTS OF THE CANVASS',
      'I, Jane Sample, County Clerk-Recorder / Registrar of Voters of the County of Butte, State of California, do hereby certify that in pursuance of the provisions of Elections Code Section 15300 et seq., I did canvass the returns of the votes cast in the General Election held on November 3, 2026.',
      'That the statement of votes cast, to which this certificate is attached, shows the whole number of votes cast in said County.',
      'IN WITNESS WHEREOF, I have hereunto set my hand and affixed my official seal this 1st day of December, 2026.',
      '_____ 2,002',
      '--- 2,002 100.00%',
      'Total Votes 2,002',
      'County Clerk-Recorder / Registrar of Voters, County of Butte, State of California',
      'OFFICIAL FINAL RESULTS - NOVEMBER 3, 2026 GENERAL ELECTION',
      'Supervisor, District 2',
      'Vote For 1',
      'Peter Durfee 14,210 56.84%',
      'Alex Rivera 10,790 43.16%',
      'Total Votes 25,000',
    ];

    const parsed = parseCountyCanvassLines(butteCertificateAndBallot, {
      sourceId: 'ca-county-files',
      jurisdictionText: 'Butte County',
      electionLabel: 'November 3, 2026 Statewide General Election',
      requireExplicitCertification: false,
      requirePrintedTotal: false,
      skipBallotQuestions: true,
    });
    const sanitized = sanitizeCaCountyTallies(parsed.tallies);

    // Only the genuine Supervisor District 2 contest survives; zero certificate-page contests.
    expect(sanitized.map((t) => t.contestName)).toEqual(['Supervisor, District 2']);

    // Direct defense-in-depth checks on ca-county-files sanitizer and ca-county classifier/resolver:
    // even if a malformed tally with a certificate heading or no-letter candidate (2,002 votes)
    // is constructed directly, it is refused and never mapped to ca-butte-county-clerk.
    const butteUnit = makeUnit('06007', 'Butte County');
    const butteClerkOffice: ContestOffice = {
      slug: 'ca-butte-county-clerk',
      title: 'Butte County Clerk-Recorder',
      officeTypeId: 'county-clerk',
      jurisdictionKey: butteUnit.key,
      districtKey: 'tiger:county:06007',
      placeholder: false,
      seats: 1,
    };
    const parse: ParseContext = {
      state: 'CA',
      today: '2026-12-26',
      checkedAt: '2026-12-26T00:00:00Z',
      jurisdictions: [],
      districts: [],
      offices: [butteClerkOffice],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const inventory: InventoryResolveContext = { rules: [], units: [butteUnit], offices: [] };
    const sourceMeta = { id: 'ca-county-files', severalPerDate: true } as const;

    const fakeCertHeadingTally = {
      contestName: 'CERTIFICATE OF COUNTY CLERK TO RESULTS OF THE CANVASS',
      jurisdictionText: 'Butte County',
      districtText: null,
      partyText: null,
      electionLabel: 'November 3, 2026 Statewide General Election',
      magnitude: 1,
      candidates: [{ name: '—', partyText: null, votes: 2002, writeIn: false }],
      writeInTotal: 0,
    };
    const fakeNoLetterOnValidTitle = {
      contestName: 'County Clerk-Recorder',
      jurisdictionText: 'Butte County',
      districtText: null,
      partyText: null,
      electionLabel: 'November 3, 2026 Statewide General Election',
      magnitude: 1,
      candidates: [{ name: '---', partyText: null, votes: 2002, writeIn: false }],
      writeInTotal: 0,
    };

    expect(sanitizeCaCountyTallies([fakeCertHeadingTally, fakeNoLetterOnValidTitle])).toEqual([]);
    expect(
      classifyCaCountyTitle(fakeCertHeadingTally.contestName, {
        countyFips: '06007',
        countyName: 'Butte County',
        electionDate: CA_NOVEMBER_2026_DATE,
      }).posts,
    ).toEqual([]);
    expect(
      resolveCaCountyContests(
        fakeCertHeadingTally,
        CA_NOVEMBER_2026_DATE,
        parse,
        sourceMeta,
        inventory,
      ),
    ).toEqual([]);
    expect(
      resolveCaCountyContests(
        fakeNoLetterOnValidTitle,
        CA_NOVEMBER_2026_DATE,
        parse,
        sourceMeta,
        inventory,
      ),
    ).toEqual([]);
    // Genuine County Clerk-Recorder ballot title with a real candidate still classifies and resolves.
    expect(
      classifyCaCountyTitle('County Clerk-Recorder', {
        countyFips: '06007',
        countyName: 'Butte County',
        electionDate: CA_NOVEMBER_2026_DATE,
      }).posts.map((p) => p.kind),
    ).toEqual(['recorder', 'clerk']);
  });

  it('sends Authorization Bearer token to api.github.com in loadArchiveTree when GITHUB_TOKEN is set and falls back cleanly when unset', async () => {
    const sha = 'b'.repeat(40);
    const treePayload = JSON.stringify({
      tree: [
        {
          path: '2026/general/2026 Los Angeles County, CA precinct-level results/Official_Certified.zip',
          type: 'blob',
          size: 1200,
        },
      ],
    });
    const runWithEnv = async (envOverrides: Partial<PipelineEnv>) => {
      const bucket = createMemoryBucket();
      const apiRequests: FetchRequest[] = [];
      const logger = captureLogger();
      const fetcher: Fetcher = {
        async fetch(req) {
          apiRequests.push(req);
          const body = req.url.endsWith('/commits/HEAD')
            ? Buffer.from(JSON.stringify({ sha }), 'utf8')
            : Buffer.from(treePayload, 'utf8');
          const cacheKey = `cache/raw/${String(apiRequests.length)}.json`;
          const written = await bucket.putBytes(cacheKey, body, 'application/json');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/json',
            etag: null,
            lastModified: null,
            sha256: written.sha256,
            bytes: written.bytes,
            cacheKey,
          };
        },
        async download(req, key) {
          const zipBytes = new Uint8Array(
            storedZip([
              {
                name: 'Official_Summary.csv',
                data: Buffer.from(
                  'Official Certified Results\nContest,Candidate,Total Votes\nCounty Sheriff,Alex Sample,50000\n',
                  'utf8',
                ),
              },
            ]),
          );
          const written = await bucket.putBytes(key, zipBytes, 'application/zip');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/zip',
            etag: null,
            lastModified: null,
            sha256: written.sha256,
            bytes: written.bytes,
            cacheKey: key,
          };
        },
        stream: () => Promise.reject(new Error('unused')),
      };
      const source = caCountyFilesSource([requireCounty('06037')]);
      const ctx = createRunContext({
        env: Object.freeze({ ...ENV, ...envOverrides }),
        now: new Date('2026-12-26T12:00:00.000Z'),
        bucket,
        fetcher,
        log: logger.log,
      });
      const stored = await source.fetchDate(ctx, CA_NOVEMBER_2026_DATE, null);
      return { stored, apiRequests, lines: logger.lines };
    };

    const withToken = await runWithEnv({ GITHUB_TOKEN: 'fixture-token-value' });
    expect(withToken.stored?.objectKey).toContain('06037-general-archive.zip');
    expect(withToken.apiRequests).toHaveLength(2);
    for (const req of withToken.apiRequests) {
      expect(req.url.startsWith('https://api.github.com/')).toBe(true);
      expect(req.headers?.['Authorization']).toBe('Bearer fixture-token-value');
    }

    const withoutToken = await runWithEnv({});
    expect(withoutToken.stored?.objectKey).toContain('06037-general-archive.zip');
    expect(withoutToken.apiRequests).toHaveLength(2);
    for (const req of withoutToken.apiRequests) {
      expect(req.headers?.['Authorization']).toBeUndefined();
    }
  });

  it('selects and unzips certified .zip county archives while rejecting unofficial .zip payloads and logging missing counties', async () => {
    const la = requireCounty('06037');
    const selected = selectCaArchiveFile(
      [
        {
          path: '2026/general/2026 Los Angeles County, CA precinct-level results/Unofficial_Results.zip',
          size: 400,
        },
        {
          path: '2026/general/2026 Los Angeles County, CA precinct-level results/Official_Statement_Of_Vote.zip',
          size: 1500,
        },
      ],
      la,
      CA_NOVEMBER_2026_DATE,
    );
    expect(selected).toEqual({
      path: '2026/general/2026 Los Angeles County, CA precinct-level results/Official_Statement_Of_Vote.zip',
      format: 'zip',
    });

    const certifiedZip = new Uint8Array(
      storedZip([
        {
          name: '__MACOSX/._Official_Results.csv',
          data: Buffer.from('binary-junk', 'utf8'),
        },
        {
          name: 'Official_Results.csv',
          data: Buffer.from(
            [
              'Official Statement of Votes Cast - November 3, 2026',
              'Contest,Candidate,Total Votes',
              '"County Supervisor, District 1",Morgan Example,85000',
              '"County Supervisor, District 1",Jordan Sample,45000',
            ].join('\n'),
            'utf8',
          ),
        },
      ]),
    );
    const parsed = await parseCaCountyFile(certifiedZip, {
      county: la,
      electionDate: CA_NOVEMBER_2026_DATE,
      fileNameOrUrl: '06037-general-archive.zip',
    });
    expect(parsed.status).toBe('ok');
    expect(parsed.certified).toBe(true);
    expect(parsed.format).toBe('zip');
    expect(parsed.tallies).toHaveLength(1);
    expect(parsed.tallies[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Jordan Sample', 45000],
      ['Morgan Example', 85000],
    ]);

    // Unofficial content inside a zip archive must still be rejected cleanly.
    const unofficialZip = new Uint8Array(
      storedZip([
        {
          name: 'Results.csv',
          data: Buffer.from(
            [
              'Unofficial Results - Do Not Certify',
              'Contest,Candidate,Total Votes',
              'County Sheriff,Alex Sample,50000',
            ].join('\n'),
            'utf8',
          ),
        },
      ]),
    );
    const rejected = await parseCaCountyFile(unofficialZip, {
      county: la,
      electionDate: CA_NOVEMBER_2026_DATE,
      fileNameOrUrl: '06037-general-archive.zip',
    });
    expect(rejected.status).toBe('rejected_unofficial');
    expect(rejected.tallies).toEqual([]);

    // When the archive tree returns 403/unavailable, fetchDate logs the missing county cleanly.
    const bucket = createMemoryBucket();
    const logger = captureLogger();
    const failingFetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 403, reason: 'http_status' }),
      download: () => Promise.resolve({ kind: 'error', status: 403, reason: 'http_status' }),
      stream: () => Promise.reject(new Error('unused')),
    };
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-26T12:00:00.000Z'),
      bucket,
      fetcher: failingFetcher,
      log: logger.log,
    });
    const source = caCountyFilesSource([la]);
    expect(await source.fetchDate(ctx, CA_NOVEMBER_2026_DATE, null)).toBeNull();
    expect(
      logger.lines.some(
        (line) =>
          line.parsed.event === 'ca_county_files.no_file' &&
          line.parsed.fips === '06037' &&
          line.parsed.reason === 'archive_unavailable',
      ),
    ).toBe(true);
  });

  it('parses (2) magnitude, prefers Contest Total and final RCV round, drops Voters Cast, and alarms on 0-contest accepted files', async () => {
    const sf = requireCounty('06075');

    // 1. Multi-seat title magnitude `(2)`, `Contest Total` summary row over precinct slices,
    //    final RCV round selection, and San Francisco `Voters Cast` furniture rejection.
    const rcvAndTotalCsv = Buffer.from(
      [
        'Official Certified Statement of Vote - November 3, 2026',
        'Precinct,Contest,Candidate,Round,Total Votes',
        'Pct 101,Member of City Council (2),Alex Cedar,1,400',
        'Pct 102,Member of City Council (2),Alex Cedar,1,600',
        'Contest Total,Member of City Council (2),Alex Cedar,1,1000',
        'Contest Total,Member of City Council (2),Morgan Birch,1,950',
        'Contest Total,Member of City Council (2),Voters Cast,1,1950',
        'Contest Total,Mayor,Jordan Pine,1,5000',
        'Contest Total,Mayor,Casey Elm,1,4500',
        'Contest Total,Mayor,Jordan Pine,3,6200',
        'Contest Total,Mayor,Casey Elm,3,5800',
        'Contest Total,Mayor,Continuing Ballots,3,12000',
      ].join('\n'),
      'utf8',
    );
    const parsed = await parseCaCountyFile(rcvAndTotalCsv, {
      county: sf,
      electionDate: CA_NOVEMBER_2026_DATE,
      fileNameOrUrl: '06075-general-official.csv',
    });
    expect(parsed.status).toBe('ok');
    const council = parsed.tallies.find((t) => t.contestName === 'Member of City Council');
    expect(council?.magnitude).toBe(2);
    expect(council?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Alex Cedar', 1000],
      ['Morgan Birch', 950],
    ]);
    const mayor = parsed.tallies.find((t) => t.contestName === 'Mayor');
    expect(mayor?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Casey Elm', 5800],
      ['Jordan Pine', 6200],
    ]);

    // 2. Certified file with zero parsed contests returns alarm_zero_contests and throws in parseStored.
    const emptyCertifiedCsv = Buffer.from(
      [
        'Official Certified Statement of Vote - November 3, 2026',
        'Contest,Candidate,Total Votes',
      ].join('\n'),
      'utf8',
    );
    const alarmed = await parseCaCountyFile(emptyCertifiedCsv, {
      county: sf,
      electionDate: CA_NOVEMBER_2026_DATE,
      fileNameOrUrl: '06075-general-empty.csv',
    });
    expect(alarmed.status).toBe('alarm_zero_contests');
    expect(alarmed.tallies).toEqual([]);

    const source = caCountyFilesSource([sf]);
    await expect(
      source.parseStored?.(
        {
          date: CA_NOVEMBER_2026_DATE,
          objectKey: 'datasets/ca-county-files-20261103/2026-12-26/06075-general-empty.csv',
          url: 'https://sfelections.org/results/20261103/official.csv',
          sha256: 'c'.repeat(64),
          etag: null,
          lastModified: null,
          fetchedAt: '2026-12-26T12:00:00.000Z',
        },
        emptyCertifiedCsv,
      ),
    ).rejects.toThrow();
  });
});
