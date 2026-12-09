import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSources } from '../lib/data-files.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import {
  fakeFetcher,
  fixtureContext as fakeContext,
  fixtureContext,
} from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { billTextUrl, billXmlToText, loadBillText } from './govinfo-text.ts';
import {
  BILLSTATUS_PATHS,
  BILLSTATUS_SPONSOR_PATHS,
  BillStatusShapeError,
  billStatusFileName,
  billStatusZipUrl,
  emptyBillStatusCounts,
  loadBillStatusGroup,
  loadBillStatuses,
  measureIdentifier,
  parseBillStatus,
  summaryText,
} from './govinfo.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'govinfo');
const CONGRESS_DIR = join(import.meta.dirname, '__fixtures__', 'congress');

afterEach(async () => {
  await removeStateDirs();
});

async function sample(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');
}

const STATUS_FILES = [
  ['BILLSTATUS-118hr6126.xml', 'congress:118:hr:6126'],
  ['BILLSTATUS-118hres771.xml', 'congress:118:hres:771'],
  ['BILLSTATUS-119sjres41.xml', 'congress:119:sjres:41'],
  ['BILLSTATUS-119hconres64.xml', 'congress:119:hconres:64'],
  ['BILLSTATUS-119hr1834.xml', 'congress:119:hr:1834'],
  ['BILLSTATUS-119hr1.xml', 'congress:119:hr:1'],
  ['BILLSTATUS-119hjres35.xml', 'congress:119:hjres:35'],
  ['BILLSTATUS-119hr6500.xml', 'congress:119:hr:6500'],
  ['BILLSTATUS-119sjres98.xml', 'congress:119:sjres:98'],
] as const;

describe('GovInfo bill status', () => {
  it('every saved sample has its sidecar and matches it', async () => {
    const names = (await readdir(DIR)).filter((name) => !name.endsWith('.meta.json'));
    expect(names).toHaveLength(12);
    for (const name of names) {
      const { meta } = await readSavedSample(join(DIR, name));
      expect(meta.url).toMatch(/^https:\/\/www\.govinfo\.gov\/bulkdata\/BILL(STATUS|S)\//);
      expect(meta.url.endsWith(`/${name}`)).toBe(true);
      expect(meta.originalSha256).toBeUndefined();
    }
  });

  it('the element paths read are the recorded fields', async () => {
    const entry = (await loadSources()).find((source) => source.id === 'govinfo-billstatus');
    expect(entry?.fields).toEqual(BILLSTATUS_PATHS);
  });

  it('every saved file parses', async () => {
    for (const [name, key] of STATUS_FILES) {
      const status = parseBillStatus(await sample(name), key);
      expect(status.measureKey).toBe(key);
      expect(status.title.length).toBeGreaterThan(0);
      expect(status.versions.length).toBeGreaterThan(0);
    }
  });

  it('bill status gives versions with codes and dates', async () => {
    const counts = emptyBillStatusCounts();
    const hr6500 = parseBillStatus(
      await sample('BILLSTATUS-119hr6500.xml'),
      'congress:119:hr:6500',
      counts,
    );
    const codes = hr6500.versions.map((version) => version.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toEqual(['enr', 'eas', 'pcs', 'eh', 'rh', 'ih']);
    expect(hr6500.versions.find((version) => version.code === 'eh')).toEqual({
      code: 'eh',
      date: '2026-01-12',
      label: 'Engrossed in House',
    });
    // GovInfo gives the enrolled bill no date; it is kept and counted, never given one.
    expect(hr6500.versions.find((version) => version.code === 'enr')?.date).toBeNull();
    expect(counts.version_no_date).toBe(1);
    // The public law has no BILLS file name, so no code.
    expect(counts.version_no_code).toBe(1);

    const hr1834 = parseBillStatus(
      await sample('BILLSTATUS-119hr1834.xml'),
      'congress:119:hr:1834',
    );
    expect(hr1834.versions.find((version) => version.code === 'eh')).toEqual({
      code: 'eh',
      date: '2026-01-08',
      label: 'Engrossed in House',
    });
    expect(hr1834.officialTitle).toBe('To advance policy priorities that will break the gridlock.');
  });

  it('recorded votes carry chamber, session and roll number', async () => {
    const hr6126 = parseBillStatus(
      await sample('BILLSTATUS-118hr6126.xml'),
      'congress:118:hr:6126',
    );
    expect(hr6126.recordedVotes).toEqual([
      { chamber: 'House', congress: 118, session: 1, rollNumber: 577, date: '2023-11-02' },
      { chamber: 'Senate', congress: 118, session: 1, rollNumber: 309, date: '2023-11-14' },
    ]);
    const hr6500 = parseBillStatus(
      await sample('BILLSTATUS-119hr6500.xml'),
      'congress:119:hr:6500',
    );
    // The vote's own date is a UTC instant (2026-01-13T00:05Z); the action's date is the day.
    expect(hr6500.recordedVotes.find((vote) => vote.rollNumber === 14)?.date).toBe('2026-01-12');
  });

  it('summaries are plain text', async () => {
    let seen = 0;
    for (const [name, key] of STATUS_FILES) {
      for (const summary of parseBillStatus(await sample(name), key).summaries) {
        expect(summary.text).not.toContain('<');
        expect(summary.text).not.toContain('&nbsp;');
        expect(summary.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        seen += 1;
      }
    }
    expect(seen).toBeGreaterThan(5);
    const hr6500 = parseBillStatus(
      await sample('BILLSTATUS-119hr6500.xml'),
      'congress:119:hr:6500',
    );
    expect(hr6500.summaries[0]?.text.startsWith('AGOA Extension Act\n')).toBe(true);
    expect(summaryText('<p>A&amp;B&nbsp;C</p><p>D</p>')).toBe('A&B C\nD');
  });

  it('policy area and subjects are read; sponsors only by bioguide id', async () => {
    const xml = await sample('BILLSTATUS-119hr6500.xml');
    const hr6500 = parseBillStatus(xml, 'congress:119:hr:6500');
    expect(hr6500.policyArea).toBe('Economics and Public Finance');
    expect(hr6500.subjects.length).toBe(249);
    expect(Object.keys(hr6500).sort()).toEqual([
      'identifier',
      'measureKey',
      'measureType',
      'officialTitle',
      'policyArea',
      'recordedVotes',
      'sponsors',
      'subjects',
      'summaries',
      'title',
      'versions',
    ]);
    // Milestone 15 reads sponsors for sponsorship rows: ids and roles, never a name.
    const out = JSON.stringify(hr6500);
    for (const name of xml.matchAll(/<fullName>([^<]+)<\/fullName>/g)) {
      expect(out.includes(name[1] ?? '')).toBe(false);
    }
  });

  it('a file missing a required path fails the measure with billstatus_shape', async () => {
    const text = await sample('BILLSTATUS-119hr1834.xml');
    const cut = text.replace(/<textVersions>[\s\S]*<\/textVersions>/, '');
    expect(cut).not.toContain('<textVersions>');
    let thrown: unknown = null;
    try {
      parseBillStatus(cut, 'congress:119:hr:1834');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BillStatusShapeError);
    expect((thrown as BillStatusShapeError).code).toBe('billstatus_shape');
    expect((thrown as BillStatusShapeError).path).toBe('billStatus/bill/textVersions');
    // A file of another measure fails too.
    expect(() => parseBillStatus(text, 'congress:119:hr:1835')).toThrow(BillStatusShapeError);
  });

  it('loadBillStatuses reads the wanted measures from the zip and counts the rest', async () => {
    const zip = storedZip([
      {
        name: billStatusFileName(119, 'hr', 1834),
        data: Buffer.from(await sample('BILLSTATUS-119hr1834.xml')),
      },
      {
        name: billStatusFileName(119, 'hr', 6500),
        data: Buffer.from(
          (await sample('BILLSTATUS-119hr6500.xml')).replace(
            /<actions>[\s\S]*?<\/actions>\s*<sponsors>/,
            '<sponsors>',
          ),
        ),
      },
    ]);
    const bucket = createMemoryBucket();
    const { fetcher } = await makeFetcher({
      bucket,
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : url.href === billStatusZipUrl(119, 'hr')
            ? { status: 200, headers: { 'content-type': 'application/zip' }, body: zip }
            : { status: 404, body: 'none' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-11-30T12:00:00.000Z') });
    const found = await loadBillStatuses(ctx, 119, 'hr', new Set([1834, 6500, 9999]));
    expect([...found.keys()]).toEqual(['congress:119:hr:1834']);
    expect(found.get('congress:119:hr:1834')?.recordedVotes).toHaveLength(1);
  });
});

/** Every saved file under a folder, recursively, sidecars left out. */
async function savedFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await savedFiles(path)));
    else if (!entry.name.endsWith('.meta.json')) out.push(path);
  }
  return out;
}

describe('GovInfo for the records stage', () => {
  it('every Congress fixture has a sidecar whose sha256 is its bytes', async () => {
    const files = await savedFiles(CONGRESS_DIR);
    expect(files.length).toBeGreaterThanOrEqual(15);
    for (const path of files) {
      const { bytes, meta } = await readSavedSample(path);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(meta.sha256);
    }
  });

  it('H.R. 6500 has both versions', async () => {
    const hr6500 = parseBillStatus(
      await sample('BILLSTATUS-119hr6500.xml'),
      'congress:119:hr:6500',
    );
    // The January House text and the Senate's August text, each with its code and date.
    expect(hr6500.versions.find((v) => v.code === 'eh')?.date).toBe('2026-01-12');
    expect(hr6500.versions.find((v) => v.code === 'eas')?.date).toBe('2026-08-08');
    expect(hr6500.recordedVotes.map((v) => `${v.chamber}:${String(v.rollNumber)}`)).toEqual(
      expect.arrayContaining(['House:14', 'House:286']),
    );
  });

  it('recorded votes', async () => {
    const hr1834 = parseBillStatus(
      await sample('BILLSTATUS-119hr1834.xml'),
      'congress:119:hr:1834',
    );
    expect(hr1834.recordedVotes).toContainEqual({
      chamber: 'House',
      congress: 119,
      session: 2,
      rollNumber: 11,
      date: '2026-01-08',
    });
  });

  it('sponsors', async () => {
    const xml = await sample('BILLSTATUS-119hr6500.xml');
    const hr6500 = parseBillStatus(xml, 'congress:119:hr:6500');
    expect(hr6500.sponsors).toEqual([
      { bioguide: 'S001195', role: 'primary' },
      { bioguide: 'S001172', role: 'co' },
    ]);
    // No saved file has a withdrawn cosponsor, so one is marked withdrawn here.
    const withdrawn = xml.replace(
      '<sponsorshipDate>2025-12-09</sponsorshipDate>',
      '<sponsorshipDate>2025-12-09</sponsorshipDate><sponsorshipWithdrawnDate>2026-01-02</sponsorshipWithdrawnDate>',
    );
    expect(withdrawn).not.toBe(xml);
    expect(parseBillStatus(withdrawn, 'congress:119:hr:6500').sponsors).toEqual([
      { bioguide: 'S001195', role: 'primary' },
    ]);
    expect(BILLSTATUS_SPONSOR_PATHS).toContain('billStatus/bill/cosponsors/item/bioguideId');
  });

  it('identifier and type', async () => {
    const hjres = parseBillStatus(
      await sample('BILLSTATUS-119hjres35.xml'),
      'congress:119:hjres:35',
    );
    expect(hjres.identifier).toBe('H.J.Res. 35');
    expect(hjres.measureType).toBe('joint_resolution');
    expect(measureIdentifier('hconres', 64)).toBe('H.Con.Res. 64');
    expect(measureIdentifier('s', 9)).toBe('S. 9');
    const hres = parseBillStatus(
      await sample('BILLSTATUS-118hres771.xml'),
      'congress:118:hres:771',
    );
    expect([hres.identifier, hres.measureType]).toEqual(['H.Res. 771', 'resolution']);
  });

  it('BILLS text', async () => {
    const xml = await sample('BILLS-119hr1834eh.xml');
    const converted = billXmlToText(xml);
    expect(xml).toContain('dublinCore');
    expect(converted.text).not.toMatch(/dc:|dublinCore|Text: Engrossed/);
    expect(converted.text.normalize('NFC')).toBe(converted.text);
    // The length the converter gave on the saved file.
    expect(converted.text.length).toBe(1043);
    const hr6126 = billXmlToText(
      Buffer.from(
        (await readSavedSample(join(CONGRESS_DIR, 'bills', 'BILLS-118hr6126eh.xml'))).bytes,
      ).toString('utf8'),
    );
    expect(hr6126.text.length).toBeGreaterThan(1000);
    const divisions = billXmlToText(
      '<bill><legis-body><division><enum>A</enum><header>Trade</header><section><text>One.</text></section></division></legis-body></bill>',
    );
    expect(divisions.text.split('\n')).toContain('DIVISION A—Trade');
  });

  it('session fallback', async () => {
    const xml = await sample('BILLS-119hr1834eh.xml');
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [billTextUrl(119, 2, 'hr', 1834, 'enr')]: {
        kind: 'error',
        status: 404,
        reason: 'http_status',
      },
      [billTextUrl(119, 1, 'hr', 1834, 'enr')]: { body: xml, contentType: 'text/xml' },
    });
    const ctx = fakeContext({ bucket, fetcher, now: new Date('2026-11-30T12:00:00.000Z') });
    const loaded = await loadBillText(ctx, {
      congress: 119,
      type: 'hr',
      number: 1834,
      code: 'enr',
      versionDate: null,
      session: 2,
    });
    expect(fetcher.requests.map((req) => req.url)).toEqual([
      billTextUrl(119, 2, 'hr', 1834, 'enr'),
      billTextUrl(119, 1, 'hr', 1834, 'enr'),
    ]);
    expect(loaded.url).toBe(billTextUrl(119, 1, 'hr', 1834, 'enr'));
    expect(loaded.rawSha256).toBe(createHash('sha256').update(xml).digest('hex'));
  });

  it('loadBillStatusGroup reads the wanted entries front to back', async () => {
    const zip = storedZip([
      {
        name: billStatusFileName(119, 'hr', 1),
        data: Buffer.from(await sample('BILLSTATUS-119hr1.xml')),
      },
      {
        name: billStatusFileName(119, 'hr', 1834),
        data: Buffer.from(await sample('BILLSTATUS-119hr1834.xml')),
      },
    ]);
    const bucket = createMemoryBucket();
    const { fetcher } = await makeFetcher({
      bucket,
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : url.href === billStatusZipUrl(119, 'hr')
            ? {
                status: 200,
                headers: {
                  'content-type': 'application/zip',
                  'last-modified': 'Mon, 30 Nov 2026 01:00:00 GMT',
                },
                body: zip,
              }
            : { status: 404, body: 'none' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-11-30T12:00:00.000Z') });
    const group = await loadBillStatusGroup(ctx, 119, 'hr', new Set([1834, 4242]));
    expect([...group.statuses.keys()]).toEqual(['congress:119:hr:1834']);
    expect(group.edition).toBe('2026-11-30');
    expect(group.counts.missing).toBe(1);
    const none = await loadBillStatusGroup(ctx, 119, 'sres', new Set([5]));
    expect(none).toMatchObject({ edition: null });
    expect(none.counts.missing).toBe(1);
  });
});
