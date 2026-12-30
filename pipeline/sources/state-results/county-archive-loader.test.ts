import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import ExcelJS from 'exceljs';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  COUNTY_ARCHIVE_PRIORITY_STATES,
  COUNTY_ARCHIVE_STATES,
  countyArchiveOfficialSource,
  entriesForState,
  evaluateArchiveOfficialGate,
  loadCountyArchiveManifest,
  parseOfficialCountyWorkbook,
  pinnedCountyArchiveUrl,
  readCountyArchiveFile,
  selectOfficialFilesFromFolder,
  stripPiiFromTallies,
  verifyCountyCopyMatch,
} from './county-archive-loader.ts';
import type { CountyArchiveManifestEntry } from './county-archive-loader.ts';
import { STATE_RESULTS_SOURCES } from './index.ts';

const PINNED_SHA = 'd4f9a2b7c1e0834567890abcdef1234567890abc';

const OFFICIAL_CSV = `# OFFICIAL CERTIFIED CANVASS RESULTS
county,precinct,office,district,party,candidate,votes
Ford,Pct 1,County Commissioner,1,REP,Chris Tasset,2450
Ford,Pct 1,County Commissioner,1,DEM,Morgan Rival,1320
Ford,Pct 1,County Clerk,,REP,Debbie Cox,3510
Ford,Pct 1,County Treasurer,,REP,treasurer@fordcounty.example,100
Ford,Pct 1,County Sheriff,,REP,Jane Phone (620) 555-0199,200
`;

const UNOFFICIAL_HEADER_CSV = `# UNOFFICIAL ELECTION NIGHT RESULTS
county,precinct,office,district,party,candidate,votes
Ford,Pct 1,County Commissioner,1,REP,Chris Tasset,1200
`;

const UNMARKED_CSV = `county,precinct,office,district,party,candidate,votes
La Paz,Pct 1,County Sheriff,,REP,William Ponce,4100
`;

describe('shared 11-state public-archive county official-file loader', () => {
  it('loads and validates the 11-state manifest with all 752 county archive entries and priority states', async () => {
    const manifest = await loadCountyArchiveManifest();
    expect(manifest).toHaveLength(752);

    const statesPresent = [...new Set(manifest.map((e) => e.state))].sort();
    expect(statesPresent).toEqual([...COUNTY_ARCHIVE_STATES].sort());
    for (const st of COUNTY_ARCHIVE_PRIORITY_STATES) {
      expect(entriesForState(manifest, st).length, st).toBeGreaterThan(0);
    }

    // Every entry maps to a county unit key; MO entries are pinned to the verified archive SHA while other states remain unpinned until verified.
    expect(manifest.every((e) => /^census:\d+$/u.test(e.unit_key))).toBe(true);
    const moEntries = entriesForState(manifest, 'MO');
    expect(moEntries).toHaveLength(66);
    expect(
      moEntries.every((e) => e.commit_sha === '55a323f8e48b48584e6d94995e319c9cc561c38a'),
    ).toBe(true);
    expect(manifest.filter((e) => e.state !== 'MO').every((e) => e.commit_sha === null)).toBe(true);

    // All 6 Nebraska uncertified/unofficial entries are explicitly blocked in the manifest.
    const neBlocked = entriesForState(manifest, 'NE').filter(
      (e) => e.name_hint === 'unofficial_blocked',
    );
    expect(neBlocked).toHaveLength(6);
    expect(neBlocked.map((e) => e.county).sort()).toEqual([
      'Garden County',
      'Keya Paha County',
      'Loup County',
      'Morrill County',
      'Red Willow County',
      'Rock County',
    ]);
  });

  it('accepts official, certified, and canvass files and rejects unofficial, preliminary, and unmarked files', () => {
    // Official / certified / canvass markers accepted when no unofficial/preliminary marker exists.
    expect(
      evaluateArchiveOfficialGate({
        archivePath: '2026/general/Apache Official Results by precinct.pdf',
      }),
    ).toEqual({
      accepted: true,
      certified: true,
      reason: 'accepted_official',
      matchedIn: 'filename',
    });

    expect(
      evaluateArchiveOfficialGate({
        archivePath: '2026/general/Cochise GE Canvass.pdf',
      }),
    ).toMatchObject({ accepted: true, certified: true, reason: 'accepted_official' });

    expect(
      evaluateArchiveOfficialGate({
        archivePath: '2026/general/Atchison MO Certified Results Official 11.03.26.pdf',
      }),
    ).toMatchObject({ accepted: true, certified: true, reason: 'accepted_official' });

    expect(
      evaluateArchiveOfficialGate({
        archivePath: '2026/general/Navajo CanvassGE2026recordedA.pdf',
      }),
    ).toMatchObject({ accepted: true, certified: true, reason: 'accepted_official' });

    // Unmarked filename accepted ONLY when its page/header explicitly says official/certified/canvass.
    expect(
      evaluateArchiveOfficialGate({
        archivePath: '2026/general/LaPazCo-Bo26111613340.pdf',
      }),
    ).toEqual({
      accepted: false,
      certified: false,
      reason: 'missing_official_marker',
      matchedIn: null,
    });

    expect(
      evaluateArchiveOfficialGate({
        archivePath: '2026/general/LaPazCo-Bo26111613340.pdf',
        pageOrHeaderText: 'LA PAZ COUNTY OFFICIAL CANVASS OF GENERAL ELECTION',
      }),
    ).toEqual({
      accepted: true,
      certified: true,
      reason: 'accepted_official',
      matchedIn: 'header',
    });

    // Reject ALL Nebraska unofficial filenames (including underscore-delimited `_unofficial_`).
    const neUnofficialFiles = [
      '2026/general/Garden_2026general_unofficial_results_statehosted.pdf',
      '2026/general/Keya_Paha_2026general_unofficial_results_statehosted.pdf',
      '2026/general/Morrill_County_2026general_GN26_unofficial_results.pdf',
      '2026/general/Red_Willow_County_2026general_GN26-Unofficial-Results.pdf',
      '2026/general/Rock_County_2026general_GN-2026-Unofficial-Results.pdf',
    ];
    for (const archivePath of neUnofficialFiles) {
      expect(evaluateArchiveOfficialGate({ archivePath }), archivePath).toEqual({
        accepted: false,
        certified: false,
        reason: 'rejected_unofficial',
        matchedIn: null,
      });
    }

    // Manifest-blocked entry (e.g., Loup County NE) is refused even when filename contains "official".
    expect(
      evaluateArchiveOfficialGate({
        archivePath: '2026/general/Loup_County_2026general_official_results.pdf',
        manifestHint: 'unofficial_blocked',
      }),
    ).toEqual({
      accepted: false,
      certified: false,
      reason: 'rejected_manifest_blocked',
      matchedIn: null,
    });

    // Header saying UNOFFICIAL overrides filename saying Official or Canvassed (Orange CA / Marquette WI trap).
    expect(
      evaluateArchiveOfficialGate({
        archivePath: '2026/general/Marquette_Canvassed_Official_Results.pdf',
        pageOrHeaderText: 'November 3, 2026 General Election — Unofficial Results',
      }),
    ).toEqual({
      accepted: false,
      certified: false,
      reason: 'rejected_unofficial',
      matchedIn: null,
    });

    // Preliminary in filename or header is unconditionally rejected.
    expect(
      evaluateArchiveOfficialGate({
        archivePath: '2026/general/2026_Preliminary_Canvass_Results.pdf',
      }),
    ).toEqual({
      accepted: false,
      certified: false,
      reason: 'rejected_preliminary',
      matchedIn: null,
    });

    expect(
      evaluateArchiveOfficialGate({
        archivePath: '2026/general/Official_Summary.pdf',
        pageOrHeaderText: 'PRELIMINARY SUMMARY REPORT — SUBJECT TO CANVASS',
      }),
    ).toEqual({
      accepted: false,
      certified: false,
      reason: 'rejected_preliminary',
      matchedIn: null,
    });
  });

  it('filters Ford County KS mixed folders by keeping official files, rejecting unofficial/preliminary, and holding unmarked files', () => {
    const selection = selectOfficialFilesFromFolder('2026/general/Ford', [
      'Ford_2026_Official_Canvass.pdf',
      'Ford_2026_Unofficial_Election_Night.pdf',
      'Ford_2026_Preliminary_Summary.pdf',
      'Ford_2026_Precinct_Report.pdf',
    ]);

    expect(selection.accepted).toEqual(['2026/general/Ford/Ford_2026_Official_Canvass.pdf']);
    expect(selection.needsHeaderCheck).toEqual(['2026/general/Ford/Ford_2026_Precinct_Report.pdf']);
    expect(selection.rejected).toEqual([
      {
        path: '2026/general/Ford/Ford_2026_Preliminary_Summary.pdf',
        reason: 'rejected_preliminary',
      },
      {
        path: '2026/general/Ford/Ford_2026_Unofficial_Election_Night.pdf',
        reason: 'rejected_unofficial',
      },
    ]);
  });

  it('generates pinned raw GitHub URLs only for 40-hex commit SHAs and single explicit files', () => {
    expect(
      pinnedCountyArchiveUrl({
        repo: 'openelections-sources-tx',
        commitSha: PINNED_SHA,
        filePath: '2026/general/2026 Anderson County, TX precinct-level results.pdf',
      }),
    ).toBe(
      `https://raw.githubusercontent.com/openelections/openelections-sources-tx/${PINNED_SHA}/2026/general/2026%20Anderson%20County%2C%20TX%20precinct-level%20results.pdf`,
    );

    // Unpinned refs rejected.
    expect(
      pinnedCountyArchiveUrl({
        repo: 'openelections-sources-tx',
        commitSha: 'master',
        filePath: '2026/general/Anderson_Official.pdf',
      }),
    ).toBeNull();
    expect(
      pinnedCountyArchiveUrl({
        repo: 'openelections-sources-tx',
        commitSha: 'main',
        filePath: '2026/general/Anderson_Official.pdf',
      }),
    ).toBeNull();
    expect(
      pinnedCountyArchiveUrl({
        repo: 'openelections-sources-tx',
        commitSha: 'abc1234',
        filePath: '2026/general/Anderson_Official.pdf',
      }),
    ).toBeNull();

    // Wildcards, directory paths, path traversal, and invalid repos rejected.
    expect(
      pinnedCountyArchiveUrl({
        repo: 'openelections-sources-ks',
        commitSha: PINNED_SHA,
        filePath: '2026/general/Ford',
      }),
    ).toBeNull();
    expect(
      pinnedCountyArchiveUrl({
        repo: 'openelections-sources-ks',
        commitSha: PINNED_SHA,
        filePath: '2026/general/*.pdf',
      }),
    ).toBeNull();
    expect(
      pinnedCountyArchiveUrl({
        repo: 'openelections-sources-ks',
        commitSha: PINNED_SHA,
        filePath: '../secrets.csv',
      }),
    ).toBeNull();
    expect(
      pinnedCountyArchiveUrl({
        repo: 'untrusted-repo',
        commitSha: PINNED_SHA,
        filePath: '2026/general/Official.pdf',
      }),
    ).toBeNull();
  });

  it('enforces exact byte-size and SHA-256 comparison against known county copies', () => {
    const bytes = new Uint8Array(Buffer.from(OFFICIAL_CSV, 'utf8'));
    const sha256 = createHash('sha256').update(bytes).digest('hex');

    expect(verifyCountyCopyMatch(bytes)).toMatchObject({
      matched: true,
      status: 'no_reference_copy',
      actualBytes: bytes.byteLength,
      actualSha256: sha256,
    });

    expect(
      verifyCountyCopyMatch(bytes, {
        expectedBytes: bytes.byteLength,
        countyCopyUrl: 'https://www.fordcounty.net/elections/2026-official.csv',
      }),
    ).toMatchObject({
      matched: true,
      status: 'size_matched',
      actualBytes: bytes.byteLength,
    });

    expect(
      verifyCountyCopyMatch(bytes, {
        expectedBytes: bytes.byteLength,
        expectedSha256: sha256,
      }),
    ).toMatchObject({
      matched: true,
      status: 'sha256_and_size_matched',
    });

    // Byte size off by 1 byte -> refused!
    expect(
      verifyCountyCopyMatch(bytes, {
        expectedBytes: bytes.byteLength + 1,
      }),
    ).toMatchObject({
      matched: false,
      status: 'size_mismatch',
    });

    // Matching size but wrong checksum -> refused!
    expect(
      verifyCountyCopyMatch(bytes, {
        expectedBytes: bytes.byteLength,
        expectedSha256: '0'.repeat(64),
      }),
    ).toMatchObject({
      matched: false,
      status: 'sha256_mismatch',
    });
  });

  it('preserves county as publisher, enforces byte-size and header guards, strips PII, and skips network on preflight rejection', async () => {
    const fordFolderEntry: CountyArchiveManifestEntry = {
      state: 'KS',
      county: 'Ford County',
      unit_key: 'census:190231',
      county_fips: '20057',
      repo: 'openelections-sources-ks',
      election_date: '2026-11-03',
      election_dir: '2026/general',
      entry_kind: 'folder',
      format: 'folder',
      archive_path: '2026/general/Ford',
      name_hint: 'needs_header_check',
      commit_sha: PINNED_SHA,
      county_copy_url: 'https://www.fordcounty.net/elections/2026-official-canvass.csv',
    };

    const officialPath = '2026/general/Ford/Ford_2026_Official_Canvass.csv';
    const unofficialFilePath = '2026/general/Ford/Ford_2026_Unofficial_Summary.csv';
    const conflictingHeaderPath = '2026/general/Ford/Ford_2026_Official_HeaderConflict.csv';
    const officialUrl = pinnedCountyArchiveUrl({
      repo: fordFolderEntry.repo,
      commitSha: PINNED_SHA,
      filePath: officialPath,
    });
    const conflictUrl = pinnedCountyArchiveUrl({
      repo: fordFolderEntry.repo,
      commitSha: PINNED_SHA,
      filePath: conflictingHeaderPath,
    });
    if (officialUrl === null || conflictUrl === null) throw new Error('unexpected null URL');

    const officialBytes = Buffer.from(OFFICIAL_CSV, 'utf8');
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [officialUrl]: { body: OFFICIAL_CSV, contentType: 'text/csv' },
      [conflictUrl]: { body: UNOFFICIAL_HEADER_CSV, contentType: 'text/csv' },
    });
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-12-26T12:00:00Z'),
    });

    // 1. Unpinned entry refused without network.
    const unpinned = await readCountyArchiveFile(
      ctx,
      { ...fordFolderEntry, commit_sha: null },
      {
        explicitFilePath: officialPath,
      },
    );
    expect(unpinned).toMatchObject({ kind: 'rejected', reason: 'unpinned_commit_sha' });

    // 2. Folder entry without explicit single file path refused.
    const missingFile = await readCountyArchiveFile(ctx, fordFolderEntry);
    expect(missingFile).toMatchObject({ kind: 'rejected', reason: 'invalid_file_path' });

    // 3. Unofficial filename rejected at preflight before any network request.
    const preflightRejected = await readCountyArchiveFile(ctx, fordFolderEntry, {
      explicitFilePath: unofficialFilePath,
    });
    expect(preflightRejected).toMatchObject({ kind: 'rejected', reason: 'rejected_unofficial' });

    // 4. Byte-size mismatch against known county copy refused.
    const sizeBad = await readCountyArchiveFile(ctx, fordFolderEntry, {
      explicitFilePath: officialPath,
      copyReference: { expectedBytes: officialBytes.byteLength + 99 },
    });
    expect(sizeBad).toMatchObject({ kind: 'rejected', reason: 'size_mismatch' });

    // 5. Filename says Official but header says UNOFFICIAL -> rejected!
    const headerConflict = await readCountyArchiveFile(ctx, fordFolderEntry, {
      explicitFilePath: conflictingHeaderPath,
    });
    expect(headerConflict).toMatchObject({ kind: 'rejected', reason: 'rejected_unofficial' });

    // 6. Pinned official file with matching byte size succeeds, credits county as publisher, and strips PII!
    const ok = await readCountyArchiveFile(ctx, fordFolderEntry, {
      explicitFilePath: officialPath,
      copyReference: {
        expectedBytes: officialBytes.byteLength,
        countyCopyUrl: fordFolderEntry.county_copy_url,
      },
    });
    expect(ok.kind).toBe('ok');
    if (ok.kind !== 'ok') return;
    expect(ok.record.publisher).toBe('Ford County');
    expect(ok.record.publisherRole).toBe('county');
    expect(ok.record.unitKey).toBe('census:190231');
    expect(ok.record.countyFips).toBe('20057');
    expect(ok.record.archiveMirror).toBe('openelections/openelections-sources-ks');
    expect(ok.record.gate).toMatchObject({ accepted: true, certified: true, matchedIn: 'both' });
    expect(ok.record.copyVerification).toMatchObject({ matched: true, status: 'size_matched' });
    expect(ok.record.tallies).toHaveLength(2);
    expect(JSON.stringify(ok.record)).not.toMatch(/fordcounty\.example|555-0199/iu);
  });

  it('strips PII from tallies and registers county-archive-official across all 11 states', async () => {
    const { tallies, strippedCount } = stripPiiFromTallies([
      {
        contestName: 'County Clerk',
        jurisdictionText: 'Apache County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          { name: 'clerk@apache.example', partyText: null, votes: 100, writeIn: false },
          { name: 'Larry Noble', partyText: 'DEM', votes: 14500, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
    expect(strippedCount).toBe(1);
    expect(tallies).toHaveLength(1);
    expect(tallies[0]?.candidates.map((c) => c.name)).toEqual(['Larry Noble']);

    // Registered in STATE_RESULTS_SOURCES for all 11 states after statewide/Clarity/Enhanced Voting sources.
    for (const state of COUNTY_ARCHIVE_STATES) {
      const list = STATE_RESULTS_SOURCES[state] ?? [];
      const found = list.find((s) => s.id === 'county-archive-official');
      expect(found, state).toBeDefined();
      expect(found?.severalPerDate, state).toBe(true);
      expect(found?.countyScoped, state).toBe(true);
      expect(list.at(-1)?.id, state).toBe('county-archive-official');
    }

    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now: new Date('2026-12-26T12:00:00Z'),
    });

    const caSource = countyArchiveOfficialSource('CA');
    const txSource = countyArchiveOfficialSource('TX');
    expect(await caSource.listDates(ctx)).toEqual(['2026-06-02', '2026-11-03']);
    expect(await txSource.listDates(ctx)).toEqual(['2026-11-03']);

    // Stored export gating through parseStored & certifiedStored.
    const ksSource = countyArchiveOfficialSource('KS');
    const officialBytes = new Uint8Array(Buffer.from(OFFICIAL_CSV, 'utf8'));
    const unmarkedBytes = new Uint8Array(Buffer.from(UNMARKED_CSV, 'utf8'));
    const officialStored = {
      date: '2026-11-03',
      objectKey:
        'datasets/ks-county-archive-official-20261103/2026-12-26/census-190231-Ford_Official_Canvass.csv',
      url: `https://raw.githubusercontent.com/openelections/openelections-sources-ks/${PINNED_SHA}/2026/general/Ford/Ford_Official_Canvass.csv`,
      sha256: createHash('sha256').update(officialBytes).digest('hex'),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T12:00:00.000Z',
    };
    const unmarkedStored = {
      ...officialStored,
      objectKey: 'datasets/ks-county-archive-official-20261103/2026-12-26/LaPaz_Results.csv',
      url: `https://raw.githubusercontent.com/openelections/openelections-sources-az/${PINNED_SHA}/2026/general/LaPaz_Results.csv`,
      sha256: createHash('sha256').update(unmarkedBytes).digest('hex'),
    };

    expect(await ksSource.certifiedStored?.(officialStored, officialBytes)).toBe(true);
    const parsedOfficial = await ksSource.parseStored?.(officialStored, officialBytes);
    expect(parsedOfficial).toHaveLength(2);

    expect(await ksSource.certifiedStored?.(unmarkedStored, unmarkedBytes)).toBe(false);
    await expect(ksSource.parseStored?.(unmarkedStored, unmarkedBytes)).rejects.toThrow(
      /official\/certified\/canvass gate/iu,
    );
  });

  it('requires a printed total when parsing official county canvass PDFs (rejects unverified 2-column spills)', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    const lines = [
      'OFFICIAL ELECTION RESULTS - RALLS COUNTY, MISSOURI',
      'November 3, 2026 General Election',
      'RECORDER OF DEEDS',
      'Vote For 1',
      'Alex Sample (REP) 4,120',
      'Jordan Rival (DEM) 1,980',
      'COUNTY CLERK',
      'Vote For 1',
      'Morgan Clerk (REP) 4,850',
      'Total Votes 4,850',
    ];
    let y = 750;
    for (const line of lines) {
      page.drawText(line, { x: 40, y, size: 10, font });
      y -= 16;
    }
    const pdfBytes = new Uint8Array(await doc.save());

    const moSource = countyArchiveOfficialSource('MO');
    const stored = {
      date: '2026-11-03',
      objectKey:
        'datasets/mo-county-archive-official-20261103/2026-12-29/census-190814-Ralls_Official_Canvass.pdf',
      url: `https://raw.githubusercontent.com/openelections/openelections-sources-mo/${PINNED_SHA}/2026/general/Ralls_Official_Canvass.pdf`,
      sha256: createHash('sha256').update(pdfBytes).digest('hex'),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-29T12:00:00.000Z',
    };

    const tallies = (await moSource.parseStored?.(stored, pdfBytes)) ?? [];
    expect(tallies.map((t) => t.contestName)).toEqual(['COUNTY CLERK']);
    expect(tallies[0]?.candidates.map((c) => c.name)).toEqual(['Morgan Clerk']);
    expect(tallies.some((t) => /recorder\s+of\s+deeds/iu.test(t.contestName))).toBe(false);
    expect(JSON.stringify(tallies)).not.toContain('unverified_no_total');
  });

  it('accepts Final Results for Canvassing Authority and write-in unofficial lines while reading .xlsx county workbooks', async () => {
    expect(
      evaluateArchiveOfficialGate({
        archivePath: '2026/general/Fixture_County.pdf',
        pageOrHeaderText:
          'Final Results for Canvassing Authority\nCounty Judge\nJordan Vance 500\nWrite-In (Unofficial) 2\nTotal Votes 502',
      }),
    ).toEqual({
      accepted: true,
      certified: true,
      reason: 'accepted_official',
      matchedIn: 'header',
    });

    // Build a synthetic TX county canvass workbook with both a Summary sheet and a Precincts sheet.
    const wb = new ExcelJS.Workbook();
    const summary = wb.addWorksheet('Official Summary');
    summary.addRow(['Final Results for Canvassing Authority']);
    summary.addRow([
      'Contest',
      'Candidate',
      'Party',
      'Vote For',
      'Early Voting',
      'Election Day',
      'Total',
    ]);
    summary.addRow(['County Judge', 'Jordan Vance', 'REP', 1, 800, 400, 1200]);
    summary.addRow(['County Judge', 'Avery Quill', 'DEM', 1, 500, 350, 850]);
    summary.addRow(['County Judge', 'Write-In', '', 1, 2, 3, 5]);
    const pct = wb.addWorksheet('Precinct 1');
    pct.addRow(['Contest', 'Candidate', 'Party', 'Total']);
    pct.addRow(['County Judge', 'Jordan Vance', 'REP', 200]);
    pct.addRow(['County Judge', 'Avery Quill', 'DEM', 300]);

    const xlsxBytes = new Uint8Array(await wb.xlsx.writeBuffer());

    const direct = parseOfficialCountyWorkbook(xlsxBytes, {
      state: 'TX',
      county: 'Fixture County',
      electionDate: '2026-11-03',
    });
    expect(direct).toHaveLength(1);
    expect(direct[0]?.contestName).toBe('County Judge');
    expect(direct[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Avery Quill', 850],
      ['Jordan Vance', 1200],
    ]);
    expect(direct[0]?.writeInTotal).toBe(5);

    // End-to-end read through readCountyArchiveFile with pinned commit SHA.
    const entry: CountyArchiveManifestEntry = {
      state: 'TX',
      county: 'Fixture County',
      unit_key: 'census:199999',
      repo: 'openelections-sources-tx',
      election_date: '2026-11-03',
      election_dir: '2026/general',
      entry_kind: 'file',
      format: 'xlsx',
      archive_path: '2026/general/Fixture_County_Official.xlsx',
      name_hint: 'official',
      commit_sha: PINNED_SHA,
    };
    const expectedUrl = pinnedCountyArchiveUrl({
      repo: entry.repo,
      commitSha: PINNED_SHA,
      filePath: entry.archive_path,
    });
    expect(expectedUrl).not.toBeNull();
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [expectedUrl ?? '']: {
        body: xlsxBytes,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });
    const res = await readCountyArchiveFile(ctx, entry);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.record.tallies).toHaveLength(1);
    expect(res.record.tallies[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Avery Quill', 850],
      ['Jordan Vance', 1200],
    ]);
  });
});
