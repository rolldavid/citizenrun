import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadOwnerSaves } from '../../lib/data-files-owner-saves.ts';
import { writeOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { matchSave, saveIdOf } from '../../owner-saves/match.ts';
import { storeBudget, storeLocalSave } from '../../owner-saves/store.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  KS_CONSERVATION_REPORT_URL,
  currentKsConservation,
  fetchKsConservation,
  ksConservation,
  ksConservationPageLines,
  ksConservationRowsDigest,
  parseKsConservation,
  parseKsConservationLines,
  parseKsConservationNotice,
  parseKsConservationNoticeSearchHtml,
  projectKsConservation,
  resolveKsConservationTermEnd,
  savedKsConservation,
} from './ks-conservation.ts';
import type { PdfItem } from './va.ts';

const now = new Date('2026-12-22T20:00:00.000Z');
const captured = new Date('2026-12-20T14:00:00.000Z');
const filename = 'ks-conservation-2026-12-20.json';
const cell = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 40 });

const syntheticPage: PdfItem[] = [
  cell(40, 760, 'Kansas Department of Agriculture'),
  cell(40, 740, 'Meadow County Conservation District'),
  cell(40, 720, '100 Main Street, Suite 2, Oakridge, KS 66001'),
  cell(40, 705, 'Phone: 785-555-0142  meadow@example.test'),
  cell(40, 690, 'District Manager: Pat Admin'),
  cell(40, 675, 'Staff: Robin Clerk'),
  cell(40, 655, 'Board Of Supervisors:'),
  cell(40, 640, 'Alex Rivera, Oakridge CHAIRPERSON'),
  cell(40, 625, 'Morgan Lee, Millbrook VICE CHAIRPERSON'),
  cell(40, 610, 'Casey Patel, Pinecrest TREASURER'),
  cell(40, 595, 'Jordan Kim, Northvale SECRETARY'),
  cell(40, 580, 'Taylor Brooks, Jr., Westfall BOARD MEMBER'),
  cell(40, 560, 'Staff: Dana Helper, Office Assistant'),
  cell(40, 540, 'Riverbend County Conservation District'),
  cell(40, 520, 'PO Box 42, Clearview, KS 66002'),
  cell(40, 505, 'Board Of Supervisors:'),
  cell(40, 490, 'Samira Vance, Clearview CHAIRPERSON'),
  cell(40, 475, 'Vacant, Clearview BOARD MEMBER'),
  cell(40, 460, 'Devon Ortiz, South Bend TREASURER'),
];

const twoColumnPage: PdfItem[] = [
  cell(36, 700, 'Cedar County Conservation District'),
  cell(36, 680, 'Board Of Supervisors:'),
  cell(36, 665, 'Jamie Foster, Brookside CHAIRPERSON'),
  cell(36, 650, 'District Manager: Chris Staff'),
  cell(320, 700, 'Prairie County Conservation District'),
  cell(320, 680, 'Board Of Supervisors:'),
  cell(320, 665, 'Riley Nguyen, Sunridge VICE CHAIRPERSON'),
];

describe('Kansas Conservation Districts hand-saved projection', () => {
  it('extracts only district, supervisor name, and role while stripping staff, cities, and contact data', () => {
    const lines = ksConservationPageLines(syntheticPage);
    const rows = parseKsConservationLines(lines);
    expect(rows).toEqual([
      ['Meadow County Conservation District', 'Alex Rivera', 'CHAIRPERSON'],
      ['Meadow County Conservation District', 'Morgan Lee', 'VICE CHAIRPERSON'],
      ['Meadow County Conservation District', 'Casey Patel', 'TREASURER'],
      ['Meadow County Conservation District', 'Jordan Kim', 'SECRETARY'],
      ['Meadow County Conservation District', 'Taylor Brooks, Jr.', 'BOARD MEMBER'],
      ['Riverbend County Conservation District', 'Samira Vance', 'CHAIRPERSON'],
      ['Riverbend County Conservation District', 'Devon Ortiz', 'TREASURER'],
    ]);
    const serialized = JSON.stringify(rows);
    for (const forbidden of [
      'Oakridge',
      'Millbrook',
      'Clearview',
      'Pat Admin',
      'Robin Clerk',
      'Dana Helper',
      '100 Main Street',
      '785-555-0142',
      'meadow@example.test',
      'PO Box 42',
      'Vacant',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('splits two-column directory pages cleanly without interleaving counties', () => {
    const rows = parseKsConservationLines(ksConservationPageLines(twoColumnPage));
    expect(rows).toEqual([
      ['Cedar County Conservation District', 'Jamie Foster', 'CHAIRPERSON'],
      ['Prairie County Conservation District', 'Riley Nguyen', 'VICE CHAIRPERSON'],
    ]);
  });

  it('parses official uppercase headings, role-first rows with middle initials, and strips right-hand Staff column', () => {
    const sideBySideStaffPage: PdfItem[] = [
      cell(146, 736, 'Kansas Conservation Districts Directory'),
      cell(176, 714, 'MCPHERSON COUNTY CONSERVATION DISTRICT'),
      cell(162, 705, '100 Main Road ,Oakridge , KS, 66001-1234, Phone:(620) 555-0100'),
      cell(429, 693, 'staff@example.test'),
      cell(79, 673, 'Board Of Supervisors:'),
      cell(401, 673, 'Staff'),
      cell(34, 659, 'CHAIRPERSON'),
      cell(130, 659, 'Alex Rivera,Oakridge'),
      cell(322, 656, 'DISTRICT MANAGER'),
      cell(436, 656, 'Pat Admin'),
      cell(34, 647, 'VICE CHAIRPERSON'),
      cell(130, 647, 'Morgan Lee, W,Oakridge'),
      cell(322, 645, 'DISTRICT TECHNICIAN'),
      cell(436, 645, 'Robin Clerk'),
      cell(34, 636, 'BOARD MEMBER'),
      cell(130, 636, 'Casey Patel, Jr.,Millbrook'),
    ];
    const rows = parseKsConservationLines(ksConservationPageLines(sideBySideStaffPage));
    expect(rows).toEqual([
      ['McPherson County Conservation District', 'Alex Rivera', 'CHAIRPERSON'],
      ['McPherson County Conservation District', 'Morgan Lee', 'VICE CHAIRPERSON'],
      ['McPherson County Conservation District', 'Casey Patel Jr.', 'BOARD MEMBER'],
    ]);
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain('Pat Admin');
    expect(serialized).not.toContain('Robin Clerk');
    expect(serialized).not.toContain('Oakridge');
    expect(serialized).not.toContain('Millbrook');
  });

  it('enforces capture recency and rejects future or stale dates', () => {
    expect(currentKsConservation('2026-12-20T14:00:00.000Z', '2026-12-22', now)).toBe(true);
    expect(currentKsConservation('2026-01-15T12:00:00.000Z', '2026-12-22', now)).toBe(true);
    expect(currentKsConservation('2026-12-23T00:00:00.000Z', '2026-12-22', now)).toBe(false);
    expect(currentKsConservation('2025-12-01T00:00:00.000Z', '2026-12-22', now)).toBe(false);
    expect(currentKsConservation('not-a-date', '2026-12-22', now)).toBe(false);
  });

  it('projects synthetic PDF bytes into canonical JSON and round-trips through bucket storage', async () => {
    const fakePdf = Buffer.from('%PDF-1.4 synthetic kda conservation districts');
    const projected = await projectKsConservation(fakePdf, captured, now, {
      pdfItems: () => Promise.resolve([syntheticPage]),
    });
    expect(projected).not.toBeNull();
    if (!projected) return;
    expect(projected.name).toBe(filename);
    expect(projected.rows).toBe(7);
    expect(projected.districts).toBe(2);

    const parsed = parseKsConservation(projected.body, projected.name);
    expect(parsed).not.toBeNull();
    expect(parsed?.source_sha256).toBe(createHash('sha256').update(fakePdf).digest('hex'));
    expect(parsed?.rows).toHaveLength(7);

    // Reject altered or extra-field payloads and wrong filenames.
    expect(parseKsConservation(projected.body, 'ks-conservation-2026-12-21.json')).toBeNull();
    const withExtra = Buffer.from(JSON.stringify({ ...parsed, city: 'Oakridge' }));
    expect(parseKsConservation(withExtra, filename)).toBeNull();

    // Round-trip through bucket and savedKsConservation.
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, {}), now });
    const digest = createHash('sha256').update(projected.body).digest('hex');
    const saveId = saveIdOf(digest);
    const key = bucketKeys.ownerSave(ksConservation.folder, saveId, 'json');
    await bucket.putBytes(key, projected.body, 'application/json');
    await writeOwnerSavesIndex(ctx, {
      version: 1,
      generated_at: now.toISOString(),
      previous_generated_at: null,
      new_since_previous: 1,
      saves: [
        {
          version: 1,
          item_id: ksConservation.key,
          save_id: saveId,
          folder: ksConservation.folder,
          name: filename,
          sha256: digest,
          bytes: projected.body.length,
          content_type: 'application/json',
          saved_at: '2026-12-21T12:00:00.000Z',
          via: 'folder',
          seeded: null,
          seed_error: null,
        },
      ],
      unmatched_local: [],
    });
    const loaded = await savedKsConservation(ctx);
    expect(loaded).toEqual(parsed);
  });

  it('matches only the canonical JSON pattern in owner-saves.yaml and refuses raw PDFs or invalid JSON in storeLocalSave', async () => {
    const items = await loadOwnerSaves();
    expect(matchSave(ksConservation.folder, filename, items)?.id).toBe(ksConservation.key);
    expect(
      matchSave(ksConservation.folder, 'ks-conservation-districts-2026.pdf', items),
    ).toBeNull();

    const path = fileURLToPath(import.meta.url);
    const file = {
      path,
      bytes: (await stat(path)).size,
      mtime: now,
      folder: ksConservation.folder,
      name: filename,
    };
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, {}), now });
    const budget = storeBudget();
    await expect(storeLocalSave(ctx, file, budget)).rejects.toThrow('Invalid Kansas conservation');
    await expect(storeLocalSave(ctx, { ...file, folder: 'ks' }, budget)).rejects.toThrow(
      'Only the prepared Kansas conservation',
    );
    expect(budget.used).toBe(0);
    expect(await savedKsConservation(ctx)).toBeNull();
  });

  it('fetches live PDF from the open csims.kda.ks.gov mirror and uses stable row-based digests', async () => {
    expect(ksConservation.url).toBe(
      'https://csims.kda.ks.gov/CRReports/KansasConservationDistrictDirectoryforUpload',
    );
    const pdf1 = Buffer.from('%PDF-1.4 generated-2026-12-24-run-1');
    const pdf2 = Buffer.from('%PDF-1.4 generated-2026-12-24-run-2');

    const bucket1 = createMemoryBucket();
    const ctx1 = fixtureContext({
      bucket: bucket1,
      fetcher: fakeFetcher(bucket1, {
        [KS_CONSERVATION_REPORT_URL]: { body: pdf1, contentType: 'application/pdf' },
      }),
      now,
    });

    const bucket2 = createMemoryBucket();
    const ctx2 = fixtureContext({
      bucket: bucket2,
      fetcher: fakeFetcher(bucket2, {
        [KS_CONSERVATION_REPORT_URL]: { body: pdf2, contentType: 'application/pdf' },
      }),
      now,
    });

    const live1 = await fetchKsConservation(ctx1, {
      pdfItems: () => Promise.resolve([syntheticPage]),
    });
    const live2 = await savedKsConservation(ctx2, {
      pdfItems: () => Promise.resolve([syntheticPage]),
    });

    expect(live1).not.toBeNull();
    expect(live2).not.toBeNull();
    if (live1 === null || live2 === null) return;
    expect(live1.source_url).toBe(KS_CONSERVATION_REPORT_URL);
    expect(live1.rows).toHaveLength(7);
    // Rebuilt PDFs with different bytes still produce the same deterministic row digest.
    expect(live1.source_sha256).toBe(ksConservationRowsDigest(live1.rows));
    expect(live2.source_sha256).toBe(live1.source_sha256);
    expect(JSON.stringify(live1)).not.toMatch(/Oakridge|Pat Admin|100 Main Street|785-555-0142/);
  });

  it('parses K.S.A. 2-1907 annual meeting notices, filters false 1907/watershed hits, and guards state-list recency', () => {
    const searchHtml = `
      <input type='hidden' name='pubid0' value='32310'>
      <input type='hidden' name='pubdate0' value='2026-02-28'>
      <input type='hidden' name='filename0' value='32310-2026-02-28_1001.pdf'>
      <input type='hidden' name='link0' value='https://kansaspublicnotices.com/KSLegals/2026/32310-2026-02-28_1001.pdf'>
      <div class='row'><div class='col-12'><div class='row'><div class='col-8'><b>Times</b><small>02/28/2026</small><br />El Dorado, KS <b>County:</b> Butler</div></div><div class='row'><div class='col-12' id='synopsis0'><span class='excerpt'>conducted for 34 years and in 1907 moved into Augusta</span></div></div></div></div>
      <input type='hidden' name='pubid1' value='32576'>
      <input type='hidden' name='pubdate1' value='2026-02-18'>
      <input type='hidden' name='filename1' value='32576-2026-02-18_10011.txt'>
      <input type='hidden' name='link1' value='https://kansaspublicnotices.com/KSLegals/2026/32576-2026-02-18_10011.txt'>
      <div class='row'><div class='col-12'><div class='row'><div class='col-8'><b>Ottawa Herald</b><small>02/18/2026</small><br />Ottawa, KS <b>County:</b> Franklin</div></div><div class='row'><div class='col-12' id='synopsis1'><span class='excerpt'>Franklin County Conservation District, notice is hereby given that pursuant to K.S.A. 2-1907, an annual meeting will be held.</span></div></div></div></div>
      <input type='hidden' name='pubid2' value='31111'>
      <input type='hidden' name='pubdate2' value='2026-02-15'>
      <input type='hidden' name='filename2' value='31111-2026-02-15_1001.pdf'>
      <input type='hidden' name='link2' value='https://kansaspublicnotices.com/KSLegals/2026/31111-2026-02-15_1001.pdf'>
      <div class='row'><div class='col-12'><div class='row'><div class='col-8'><b>Gazette</b><small>02/15/2026</small><br />Topeka, KS <b>County:</b> Shawnee</div></div><div class='row'><div class='col-12' id='synopsis2'><span class='excerpt'>Cross Creek Watershed Joint District annual meeting under K.S.A. 24-1211</span></div></div></div></div>
    `;
    const hits = parseKsConservationNoticeSearchHtml(searchHtml);
    expect(hits).toHaveLength(1);
    expect(hits[0]?.url).toBe(
      'https://kansaspublicnotices.com/KSLegals/2026/32576-2026-02-18_10011.txt',
    );

    const noticeText = [
      'Legal Notice of Annual Meeting of the Franklin County Conservation District',
      'To all qualified electors residing within the boundaries of the Franklin County Conservation District, notice is hereby given that pursuant to K.S.A. 2-1907, as amended on the 26th day of February 2026, at 6:30 PM an annual meeting of the Franklin County Conservation District will be held.',
      'The supervisors shall conduct an election by secret ballot of qualified electors there present, of two supervisors to serve for a term of three years from the date of said meeting.',
      'The terms of Cecil Rockhold and Stephen Curtis are expiring.',
      'All in the county of Franklin in the State of Kansas.',
    ].join('\n');

    const parsed = parseKsConservationNotice({
      text: noticeText,
      sourceUrl: 'https://kansaspublicnotices.com/KSLegals/2026/32576-2026-02-18_10011.txt',
      paperCounty: 'Douglas',
    });
    expect(parsed).toMatchObject({
      district: 'Franklin County Conservation District',
      noticeCounty: 'Franklin',
      paperCounty: 'Douglas',
      crossCountyPaper: true,
      paperDate: '2026-02-18',
      meetingDate: '2026-02-26',
      meetingYear: 2026,
      meetingTime: '6:30 PM',
      seatsUp: 2,
      expiringNames: ['Cecil Rockhold', 'Stephen Curtis'],
    });

    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    // State directory captured AFTER the meeting -> supervisor holds renewed 3-year term to 2029-02-26.
    expect(
      resolveKsConservationTermEnd({
        district: 'Franklin County Conservation District',
        supervisorName: 'Cecil Rockhold',
        reportCapturedAt: '2026-12-20T14:00:00.000Z',
        notices: [parsed],
      })?.termEnd,
    ).toBe('2029-02-26');

    // State directory captured BEFORE or ON the meeting -> no Y+3 term end assigned.
    expect(
      resolveKsConservationTermEnd({
        district: 'Franklin County Conservation District',
        supervisorName: 'Cecil Rockhold',
        reportCapturedAt: '2026-02-26T14:00:00.000Z',
        notices: [parsed],
      }),
    ).toBeNull();

    // Watershed joint district notice is rejected even if it mentions annual meeting.
    expect(
      parseKsConservationNotice({
        text: 'Annual meeting of the Cross Creek Watershed Joint District under K.S.A. 24-1211.',
        sourceUrl: 'https://kansaspublicnotices.com/KSLegals/2026/31111-2026-02-15_1001.pdf',
      }),
    ).toBeNull();
  });
});
