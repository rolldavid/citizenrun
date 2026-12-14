import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RecordCaptureError } from '../testing/records-capture.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  byPath,
  discoverContext,
  legistarText,
  streamingFetcher,
} from './__fixtures__/local-discover/zz-local-discover.ts';
import type { Answer } from './__fixtures__/local-discover/zz-local-discover.ts';
import { localCaseFolder, saveLocalCase } from './local-capture.ts';
import {
  INTAKE_FILE,
  IntakeReportSchema,
  intakeLines,
  runLocalIntakeWithResult,
} from './local-intake.ts';

const FOLDER = 'data/records/motion-rules/__fixtures__/legistar_a2gov';

let work: string;
let root: string;

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'zz-local-capture-'));
  root = join(work, 'repo');
  await mkdir(root, { recursive: true });
});

afterEach(async () => {
  await rm(work, { recursive: true, force: true });
});

/** The made-up Ann Arbor replies, by request path, and the script that answers them. */
async function a2govReplies(): Promise<Map<string, string>> {
  const votes = JSON.parse(await legistarText('zz-a2gov-votes.json')) as Record<string, unknown>; // item id to its vote rows
  const replies = new Map<string, string>([
    [
      '/v1/a2gov/Bodies',
      JSON.stringify([
        { BodyId: 1, BodyName: 'City Council', BodyTypeName: 'City Council', BodyActiveFlag: 1 },
      ]),
    ],
    [
      '/v1/a2gov/Events',
      JSON.stringify([
        {
          EventId: 7701,
          EventBodyId: 1,
          EventBodyName: 'City Council',
          EventDate: '2025-12-01T00:00:00',
          EventTime: '7:00 PM',
          EventComment: null,
          EventLastModifiedUtc: '2025-12-10T10:00:00.5',
          EventInSiteURL: 'https://a2gov.legistar.com/MeetingDetail.aspx?ID=7701',
        },
      ]),
    ],
    ['/v1/a2gov/Events/7701/EventItems', await legistarText('zz-a2gov-eventitems.json')],
    ['/v1/a2gov/Bodies/1/OfficeRecords', '[]'],
  ]);
  for (const [item, rows] of Object.entries(votes)) {
    replies.set(`/v1/a2gov/EventItems/${item}/Votes`, JSON.stringify(rows));
  }
  return replies;
}

function harness(script: (url: URL) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = streamingFetcher(bucket, script);
  return { ctx: discoverContext(bucket, fetcher), fetcher };
}

async function listFolder(): Promise<string[]> {
  const dir = join(root, ...FOLDER.split('/'));
  return existsSync(dir) ? (await readdir(dir)).sort() : [];
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function runIntake(replies: Map<string, string>) {
  const { ctx, fetcher } = harness(byPath(replies));
  const out = join(work, 'out');
  const result = await runLocalIntakeWithResult(ctx, {
    client: 'a2gov',
    out,
    saveFixtures: true,
    repoRoot: root,
  });
  const report = IntakeReportSchema.parse(
    JSON.parse(await readFile(join(out, INTAKE_FILE), 'utf8')),
  );
  return { result, report, fetcher };
}

describe('records-local --intake --save-fixtures', () => {
  it('save-fixtures writes one case per action name, unchanged with sidecars, under legistar_<client>', async () => {
    const replies = await a2govReplies();
    const { result, report } = await runIntake(replies);
    expect(result.exitCode).toBe(0);
    expect(report.saved_fixtures.map((c) => [c.action_name, c.roll_call])).toEqual([
      ['Amended', 'legistar:a2gov:92001'],
      ['Amendment Failed', 'legistar:a2gov:92002'],
      ['Approved', 'legistar:a2gov:92004'],
      ['Approved as Amended', 'legistar:a2gov:92003'],
    ]);
    expect(await listFolder()).toHaveLength(4 * 6);
    for (const saved of report.saved_fixtures) {
      for (const rel of saved.files.filter((file) => !file.endsWith('.meta.json'))) {
        const { bytes, meta } = await readSavedSample(join(root, ...rel.split('/')));
        const path = new URL(meta.url).pathname;
        const expected = replies.get(path);
        expect(expected, rel).toBeDefined();
        expect(Buffer.from(bytes).toString('utf8')).toBe(expected);
        expect(meta.sha256).toBe(sha256(bytes));
        expect(meta.url.startsWith('https://webapi.legistar.com/v1/a2gov/')).toBe(true);
      }
    }
    // The items request carries the stage's query: no notes and no attachments.
    const items = report.saved_fixtures[0]?.files[0] ?? '';
    const meta = await readSavedSample(join(root, ...items.split('/')));
    expect(meta.meta.url).toContain('AgendaNote=0&MinutesNote=0&Attachments=0');
    const event = report.saved_fixtures[0]?.files[4] ?? '';
    expect((await readSavedSample(join(root, ...event.split('/')))).meta.url).toContain(
      '$filter=EventId%20eq%207701',
    );
  });

  it('an existing file is not overwritten', async () => {
    const dir = join(root, ...FOLDER.split('/'));
    await mkdir(dir, { recursive: true });
    const kept = join(dir, 'legistar_a2gov_92001.votes.json');
    await writeFile(kept, 'kept as it was');
    const { report } = await runIntake(await a2govReplies());
    expect(await readFile(kept, 'utf8')).toBe('kept as it was');
    expect(existsSync(`${kept}.meta.json`)).toBe(false);
    expect(report.saved_fixtures[0]?.files).toEqual([
      `${FOLDER}/legistar_a2gov_92001.items.json`,
      `${FOLDER}/legistar_a2gov_92001.items.json.meta.json`,
      `${FOLDER}/legistar_a2gov_92001.event.json`,
      `${FOLDER}/legistar_a2gov_92001.event.json.meta.json`,
    ]);
    // A case all of whose files exist is saved no more and not listed.
    const again = await runIntake(await a2govReplies());
    expect(again.report.saved_fixtures).toEqual([]);
    expect(intakeLines(again.result, true).at(-1)).toBe('fixtures_saved=0 privacy_read=pending');
  });

  it('no expected.yaml is written', async () => {
    await runIntake(await a2govReplies());
    const files = await listFolder();
    expect(files.length).toBeGreaterThan(0);
    expect(files).not.toContain('expected.yaml');
    expect(files.every((name) => name.endsWith('.json'))).toBe(true);
  });

  it("the report lists each case's files", async () => {
    const { result, report } = await runIntake(await a2govReplies());
    const listed = report.saved_fixtures.flatMap((c) => c.files);
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.map((rel) => rel.slice(FOLDER.length + 1)).sort()).toEqual(await listFolder());
    for (const saved of report.saved_fixtures) {
      const stem = `${FOLDER}/${saved.roll_call.replaceAll(':', '_')}`;
      expect(saved.files).toEqual(
        ['items', 'votes', 'event'].flatMap((suffix) => [
          `${stem}.${suffix}.json`,
          `${stem}.${suffix}.json.meta.json`,
        ]),
      );
      for (const rel of saved.files) expect(existsSync(join(root, ...rel.split('/')))).toBe(true);
    }
    const lines = intakeLines(result, true);
    expect(lines.at(-1)).toBe(
      `fixtures_saved=${String(report.saved_fixtures.length)} privacy_read=pending`,
    );
    expect(report.saved_fixtures).toHaveLength(4);
    // Without --save-fixtures nothing is saved and no such line is printed.
    expect(intakeLines(result, false).some((line) => line.startsWith('fixtures_saved='))).toBe(
      false,
    );
  });

  it('saveLocalCase returns what it wrote, in request order, and removes a case it could not finish', async () => {
    const base = 'https://webapi.legistar.com/v1/a2gov';
    const { ctx } = harness((url) =>
      url.pathname.endsWith('/Votes') ? undefined : { body: '[]', contentType: 'application/json' },
    );
    const written = await saveLocalCase(ctx, {
      repoRoot: root,
      client: 'a2gov',
      source: 'legistar',
      rollCallKey: 'legistar:a2gov:92004',
      requests: [
        { url: `${base}/Events?$filter=EventId%20eq%207701`, suffix: 'event' },
        { url: `${base}/Events/7701/EventItems`, suffix: 'items' },
      ],
    });
    expect(written).toEqual([
      `${localCaseFolder('a2gov')}/legistar_a2gov_92004.event.json`,
      `${localCaseFolder('a2gov')}/legistar_a2gov_92004.event.json.meta.json`,
      `${localCaseFolder('a2gov')}/legistar_a2gov_92004.items.json`,
      `${localCaseFolder('a2gov')}/legistar_a2gov_92004.items.json.meta.json`,
    ]);
    await expect(
      saveLocalCase(ctx, {
        repoRoot: root,
        client: 'a2gov',
        source: 'legistar',
        rollCallKey: 'legistar:a2gov:92003',
        requests: [
          { url: `${base}/Events/7701/EventItems`, suffix: 'items' },
          { url: `${base}/EventItems/92003/Votes`, suffix: 'votes' },
        ],
      }),
    ).rejects.toBeInstanceOf(RecordCaptureError);
    expect((await listFolder()).some((name) => name.includes('92003'))).toBe(false);
    // A case of another client, or a reply its source has no file for, is refused.
    await expect(
      saveLocalCase(ctx, {
        repoRoot: root,
        client: 'a2gov',
        source: 'legistar',
        rollCallKey: 'legistar:seattle:81003',
        requests: [],
      }),
    ).rejects.toThrow();
    await expect(
      saveLocalCase(ctx, {
        repoRoot: root,
        client: 'a2gov',
        source: 'legistar',
        rollCallKey: 'legistar:a2gov:92003',
        requests: [{ url: `${base}/Events/7701`, suffix: 'meeting' }],
      }),
    ).rejects.toThrow();
  });
});
