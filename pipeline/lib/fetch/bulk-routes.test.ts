import { describe, expect, it } from 'vitest';
import {
  buildSocrataCountUrl,
  buildSocrataCsvPageUrls,
  californiaSessionZipUrl,
  californiaSessionZipYear,
  coloradoOllsTitleUrl,
  indianaCodeHtmlZipUrl,
  isDeprecatedSocrataDownloadUrl,
  normalizePublicDriveUrl,
  resolveCanonicalBulkRoute,
  verifyExportRowParity,
  verifySocrataParity,
} from './bulk-routes.ts';

describe('californiaSessionZipYear & californiaSessionZipUrl', () => {
  it('maps even years to the preceding odd legislative session year and keeps odd years unchanged', () => {
    expect(californiaSessionZipYear(2026)).toBe(2025);
    expect(californiaSessionZipYear(2025)).toBe(2025);
    expect(californiaSessionZipYear(2027)).toBe(2027);
    expect(californiaSessionZipYear(2024)).toBe(2023);
    expect(californiaSessionZipUrl(2026)).toBe(
      'https://downloads.leginfo.legislature.ca.gov/pubinfo_2025.zip',
    );
    expect(californiaSessionZipUrl(2027)).toBe(
      'https://downloads.leginfo.legislature.ca.gov/pubinfo_2027.zip',
    );
  });

  it('rejects invalid calendar years', () => {
    expect(() => californiaSessionZipYear(2026.5)).toThrow(RangeError);
    expect(() => californiaSessionZipYear(0)).toThrow(RangeError);
  });
});

describe('resolveCanonicalBulkRoute', () => {
  it('resolves leginfo.legislature.ca.gov to official downloads host and odd-year session ZIP', () => {
    const base = resolveCanonicalBulkRoute('https://leginfo.legislature.ca.gov/faces/codes.xhtml');
    expect(base.matched).toBe(true);
    if (base.matched) {
      expect(base.routeId).toBe('ca-leginfo-bulk');
      expect(base.bulkHost).toBe('https://downloads.leginfo.legislature.ca.gov/');
      expect(base.canonicalUrl).toBe('https://downloads.leginfo.legislature.ca.gov/');
    }

    const withYear = resolveCanonicalBulkRoute('https://leginfo.legislature.ca.gov/', {
      year: 2026,
    });
    expect(withYear.matched).toBe(true);
    if (withYear.matched) {
      expect(withYear.sessionYear).toBe(2025);
      expect(withYear.canonicalUrl).toBe(
        'https://downloads.leginfo.legislature.ca.gov/pubinfo_2025.zip',
      );
      expect(withYear.artifacts.some((a) => a.url.endsWith('pubinfo_2025.zip'))).toBe(true);
    }
  });

  it('resolves Colorado advance.lexis.com to official free OLLS CRS files', () => {
    const dir = resolveCanonicalBulkRoute('https://advance.lexis.com/');
    expect(dir.matched).toBe(true);
    if (dir.matched) {
      expect(dir.routeId).toBe('co-olls-crs');
      expect(dir.canonicalUrl).toBe('https://olls.info/crs/');
    }

    const titleHtm = resolveCanonicalBulkRoute('https://advance.lexis.com/', {
      state: 'co',
      year: 2026,
      title: 1,
      format: 'htm',
    });
    expect(titleHtm.matched).toBe(true);
    if (titleHtm.matched) {
      expect(titleHtm.canonicalUrl).toBe('https://olls.info/crs/crs2026-title-01.htm');
    }

    expect(coloradoOllsTitleUrl(2026, 0, 'pdf')).toBe('https://olls.info/crs/crs2026-title-00.pdf');

    // Does not hijack advance.lexis.com when explicitly scoped to another state
    const otherState = resolveCanonicalBulkRoute('https://advance.lexis.com/', { state: 'tn' });
    expect(otherState.matched).toBe(false);
  });

  it('resolves official Hawaii Revised Statutes and Constitution direct routes', () => {
    const hrs = resolveCanonicalBulkRoute('http://www.capitol.hawaii.gov/hrscurrent');
    expect(hrs.matched).toBe(true);
    if (hrs.matched) {
      expect(hrs.routeId).toBe('hi-hrs-current');
      expect(hrs.canonicalUrl).toBe('https://data.capitol.hawaii.gov/hrscurrent/');
    }

    const hrsDirect = resolveCanonicalBulkRoute(
      'https://data.capitol.hawaii.gov/hrscurrent/Vol01_Ch0001-0042F/',
    );
    expect(hrsDirect.matched).toBe(true);
    if (hrsDirect.matched) {
      expect(hrsDirect.canonicalUrl).toBe(
        'https://data.capitol.hawaii.gov/hrscurrent/Vol01_Ch0001-0042F/',
      );
    }

    const constitution = resolveCanonicalBulkRoute('http://lrb.hawaii.gov/constitution');
    expect(constitution.matched).toBe(true);
    if (constitution.matched) {
      expect(constitution.routeId).toBe('hi-lrb-constitution');
      expect(constitution.canonicalUrl).toBe('https://lrb.hawaii.gov/constitution/');
    }
  });

  it('resolves iga.in.gov and docs.api.iga.in.gov to official Indiana Code ZIP and OpenAPI JSON', () => {
    const code = resolveCanonicalBulkRoute('https://iga.in.gov/laws/ic/downloads', { year: 2026 });
    expect(code.matched).toBe(true);
    if (code.matched) {
      expect(code.routeId).toBe('in-iga-bulk');
      expect(code.canonicalUrl).toBe('https://iga.in.gov/ic/2026/2026-Indiana-Code-html.zip');
      expect(code.artifacts.map((a) => a.url)).toContain(
        'https://docs.api.iga.in.gov/Public-API.json',
      );
      expect(code.artifacts.map((a) => a.url)).toContain(indianaCodeHtmlZipUrl(2026));
    }

    const docs = resolveCanonicalBulkRoute('https://docs.api.iga.in.gov/');
    expect(docs.matched).toBe(true);
    if (docs.matched) {
      expect(docs.canonicalUrl).toBe('https://docs.api.iga.in.gov/Public-API.json');
    }
  });

  it('returns matched=false for unrelated or invalid URLs', () => {
    expect(resolveCanonicalBulkRoute('https://www.coloradosos.gov/pubs/elections/').matched).toBe(
      false,
    );
    expect(resolveCanonicalBulkRoute('not-a-url').matched).toBe(false);
  });
});

describe('normalizePublicDriveUrl', () => {
  it('converts public Drive file/view and open?id links to direct uc?export=download URLs', () => {
    const view = normalizePublicDriveUrl(
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing',
    );
    expect(view.normalized).toBe(true);
    if (view.normalized) {
      expect(view.kind).toBe('drive_file');
      expect(view.fileId).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz');
      expect(view.downloadUrl).toBe(
        'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz',
      );
    }

    const open = normalizePublicDriveUrl(
      'https://drive.google.com/open?id=1ZyXwVuTsRqPoNmLkJiHgFeDcBa',
    );
    expect(open.normalized).toBe(true);
    if (open.normalized) {
      expect(open.downloadUrl).toBe(
        'https://drive.google.com/uc?export=download&id=1ZyXwVuTsRqPoNmLkJiHgFeDcBa',
      );
    }
  });

  it('converts public Google Docs edit links to direct DOCX export URLs', () => {
    const doc = normalizePublicDriveUrl(
      'https://docs.google.com/document/d/1DocIdExample1234567890/edit?usp=sharing',
    );
    expect(doc.normalized).toBe(true);
    if (doc.normalized) {
      expect(doc.kind).toBe('google_doc');
      expect(doc.exportFormat).toBe('docx');
      expect(doc.downloadUrl).toBe(
        'https://docs.google.com/document/d/1DocIdExample1234567890/export?format=docx',
      );
    }

    const sheet = normalizePublicDriveUrl(
      'https://docs.google.com/spreadsheets/d/1SheetIdExample1234567890/edit',
    );
    expect(sheet.normalized).toBe(true);
    if (sheet.normalized) {
      expect(sheet.kind).toBe('google_sheet');
      expect(sheet.downloadUrl).toBe(
        'https://docs.google.com/spreadsheets/d/1SheetIdExample1234567890/export?format=xlsx',
      );
    }
  });

  it('refuses auth, private workspace, account-scoped, folder, and non-Drive links', () => {
    const authLinks = [
      'https://accounts.google.com/ServiceLogin?continue=https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view',
      'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?authuser=1',
      'https://drive.google.com/a/agency.gov/file/d/1AbCdEfGhIjKlMnOp/view',
      'https://docs.google.com/document/u/0/d/1AbCdEfGhIjKlMnOp/edit',
      'https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp&access_token=secret',
    ];
    for (const url of authLinks) {
      const res = normalizePublicDriveUrl(url);
      expect(res.normalized).toBe(false);
      if (!res.normalized) {
        expect(res.reason).toBe('auth_or_private_link');
      }
    }

    const folder = normalizePublicDriveUrl(
      'https://drive.google.com/drive/folders/1FolderIdExample123456',
    );
    expect(folder.normalized).toBe(false);
    if (!folder.normalized) {
      expect(folder.reason).toBe('folder_not_direct_file');
    }

    const other = normalizePublicDriveUrl('https://dlg.colorado.gov/special-district-elections');
    expect(other.normalized).toBe(false);
    if (!other.normalized) {
      expect(other.reason).toBe('not_google_drive');
    }
  });
});

describe('Socrata paginated resource helpers', () => {
  it('detects deprecated HTTP 410 rows.csv?accessType=DOWNLOAD URLs', () => {
    expect(
      isDeprecatedSocrataDownloadUrl(
        'https://data.hawaii.gov/api/views/jexd-xzjd/rows.csv?accessType=DOWNLOAD',
      ),
    ).toBe(true);
    expect(
      isDeprecatedSocrataDownloadUrl(
        'https://data.hawaii.gov/resource/jexd-xzjd.csv?$limit=50000&$offset=0',
      ),
    ).toBe(false);
  });

  it('builds exact paginated /resource/{datasetId}.csv URLs and count(*) URL', () => {
    expect(buildSocrataCountUrl('data.hawaii.gov', 'jexd-xzjd')).toBe(
      'https://data.hawaii.gov/resource/jexd-xzjd.json?$select=count(*)',
    );

    const contributionsPages = buildSocrataCsvPageUrls(
      'https://data.hawaii.gov',
      'jexd-xzjd',
      140_927,
    );
    expect(contributionsPages).toEqual([
      'https://data.hawaii.gov/resource/jexd-xzjd.csv?$limit=50000&$offset=0',
      'https://data.hawaii.gov/resource/jexd-xzjd.csv?$limit=50000&$offset=50000',
      'https://data.hawaii.gov/resource/jexd-xzjd.csv?$limit=50000&$offset=100000',
    ]);

    expect(buildSocrataCsvPageUrls('data.hawaii.gov', 'jexd-xzjd', 0)).toEqual([]);
    expect(buildSocrataCsvPageUrls('data.hawaii.gov', 'jexd-xzjd', 100_000, 50_000)).toHaveLength(
      2,
    );
  });

  it('rejects malformed dataset IDs or invalid pagination parameters', () => {
    expect(() => buildSocrataCsvPageUrls('data.hawaii.gov', 'invalid-id', 100)).toThrow(RangeError);
    expect(() => buildSocrataCsvPageUrls('data.hawaii.gov', 'jexd-xzjd', -1)).toThrow(RangeError);
    expect(() => buildSocrataCsvPageUrls('data.hawaii.gov', 'jexd-xzjd', 100, 0)).toThrow(
      RangeError,
    );
  });

  it('verifies exact row parity and catches silent truncation or overcounts', () => {
    expect(verifySocrataParity(140_927, 140_927)).toMatchObject({ ok: true, delta: 0 });

    const truncated = verifySocrataParity(140_927, 50_000);
    expect(truncated.ok).toBe(false);
    expect(truncated.delta).toBe(-90_927);
    expect(truncated.reason).toContain('truncation');

    const overcount = verifySocrataParity(1000, 1005);
    expect(overcount.ok).toBe(false);
    expect(overcount.delta).toBe(5);
  });
});

describe('verifyExportRowParity', () => {
  it('passes when DataTables recordsTotal === parsedRows and xlsxRows === parsedRows + headerRows', () => {
    const arCandidateTable = verifyExportRowParity({ recordsTotal: 4, parsedRows: 4 });
    expect(arCandidateTable).toMatchObject({ ok: true, status: 'matched', errors: [] });

    const paExport = verifyExportRowParity({
      recordsTotal: 1296,
      parsedRows: 1296,
      xlsxRows: 1298,
      headerRows: 2,
    });
    expect(paExport).toMatchObject({
      ok: true,
      status: 'matched',
      expectedXlsxRows: 1298,
      errors: [],
    });
  });

  it('fails on recordsTotal or XLSX row mismatches', () => {
    const bad = verifyExportRowParity({
      recordsTotal: 1296,
      parsedRows: 100,
      xlsxRows: 1298,
      headerRows: 2,
    });
    expect(bad.ok).toBe(false);
    expect(bad.status).toBe('mismatch');
    expect(bad.errors).toHaveLength(2);
  });

  it('distinguishes HTTP 200 empty-body failures from official zero-row historical scopes', () => {
    const emptyBodyFailure = verifyExportRowParity({
      recordsTotal: 0,
      parsedRows: 0,
      emptyBody: true,
    });
    expect(emptyBodyFailure.ok).toBe(false);
    expect(emptyBodyFailure.errors[0]).toContain('empty-body');

    const unconfirmedZero = verifyExportRowParity({ parsedRows: 0 });
    expect(unconfirmedZero.ok).toBe(false);

    const officialZero = verifyExportRowParity({
      recordsTotal: 0,
      parsedRows: 0,
      officialZeroRowScope: true,
    });
    expect(officialZero).toEqual({
      ok: true,
      status: 'official_zero_scope',
      errors: [],
    });
  });
});
