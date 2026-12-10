import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import type { Scripted } from '../lib/fetch/test-fakes.ts';
import { createRunContext } from '../lib/runner.ts';
import { RAW_ENV } from '../money/raw-testing.ts';
import { captureLogger } from './capture-log.ts';
import { classForUrl, filterWords, parseRecordCaptureArgs } from './records-capture-cli.ts';
import {
  RecordCaptureError,
  captureCsvExcerpt,
  captureRecordFixture,
  csvFields,
  excerptSentence,
  looksLikeXml,
} from './records-capture.ts';
import { SidecarSchema, readSavedSample, sidecarPath } from './saved-sample.ts';

const HOST = 'records.example.test';
const XML_URL = `https://${HOST}/evs/2026/roll323.xml`;
const CSV_URL = `https://${HOST}/static/HS119_rollcalls.csv`;
const NOW = new Date('2026-12-08T12:00:00.000Z');
const XML = Buffer.from(
  '<?xml version="1.0" encoding="UTF-8"?>\r\n<rollcall-vote><vote-metadata><rollcall-num>323</rollcall-num></vote-metadata></rollcall-vote>\r\n',
);
// A fixture CSV with a quoted comma, a doubled quote, a quoted line break and CRLF line ends.
const CSV = Buffer.from(
  [
    'congress,chamber,rollnumber,vote_desc\r\n',
    '119,House,322,"A bill, with a comma"\r\n',
    '119,House,323,"The ""short"" title"\r\n',
    '119,Senate,323,"Two\r\nlines"\r\n',
    '119,House,324,plain\r\n',
    '119,House,325,last row without a line end',
  ].join(''),
);
const dirs: string[] = [];

afterEach(async () => {
  await removeStateDirs();
});

afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'records-capture-'));
  dirs.push(dir);
  return dir;
}

async function contextServing(page: Scripted) {
  const { fetcher, transport, bucket } = await makeFetcher({
    handler: (_req, url) => (url.pathname === '/robots.txt' ? robotsAnswer(url) : page),
  });
  const { log } = captureLogger();
  const ctx = createRunContext({ env: RAW_ENV, now: NOW, bucket, fetcher, log });
  return { ctx, transport, bucket };
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describe('captureRecordFixture', () => {
  it('writes the body unchanged with its sidecar', async () => {
    const { ctx } = await contextServing({
      status: 200,
      headers: { 'content-type': 'text/xml' },
      body: XML,
      chunkSize: 17,
    });
    const dest = join(await tempDir(), 'congress', 'house_119_2_323.xml');
    const saved = await captureRecordFixture(ctx, { url: XML_URL, class: 'adapter', dest });
    expect(saved).toEqual({ sha256: sha256(XML), bytes: XML.length });
    expect(Buffer.compare(await readFile(dest), XML)).toBe(0);
    const sidecar = JSON.parse(await readFile(sidecarPath(dest), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(sidecar).toEqual({
      url: XML_URL,
      fetchedAt: NOW.toISOString(),
      sha256: sha256(XML),
      contentType: 'text/xml',
    });
    expect(Object.keys(sidecar)).toEqual(['url', 'fetchedAt', 'sha256', 'contentType']);
    await expect(readSavedSample(dest)).resolves.toMatchObject({ meta: { sha256: sha256(XML) } });
  });

  it('a 403, a challenge page or a body that is not XML is not saved', async () => {
    const answers: readonly [Scripted, string][] = [
      [{ status: 403, body: 'Forbidden' }, 'challenge'],
      [
        {
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: '<html><head><title>Just a moment...</title></head></html>',
        },
        'not_xml',
      ],
      [
        {
          status: 503,
          headers: { 'content-type': 'text/html' },
          body: '<html><head><title>Just a moment...</title></head></html>',
        },
        'challenge',
      ],
      [
        { status: 200, headers: { 'content-type': 'text/html' }, body: '<!DOCTYPE html><p>x</p>' },
        'not_xml',
      ],
      [
        { status: 200, body: '<xml>Error sanitizing file "roll999.xml". Please try again.</xml>' },
        'not_xml',
      ],
      [{ status: 500, body: 'error' }, 'error:http_status'],
    ];
    const seen: [string, number | null][] = [];
    for (const [answer, kind] of answers) {
      const { ctx } = await contextServing(answer);
      const dir = await tempDir();
      const dest = join(dir, 'senate_119_2_279.xml');
      const error = await captureRecordFixture(ctx, { url: XML_URL, class: 'adapter', dest }).catch(
        (caught: unknown) => caught,
      );
      expect(error, kind).toBeInstanceOf(RecordCaptureError);
      seen.push([(error as RecordCaptureError).kind, (error as RecordCaptureError).status]);
      expect(await readdir(dir)).toEqual([]);
      await removeStateDirs();
    }
    expect(seen).toEqual(answers.map(([answer, kind]) => [kind, answer.status]));
  });

  it('looksLikeXml', () => {
    expect(looksLikeXml(XML)).toBe(true);
    expect(looksLikeXml(Buffer.from('﻿  <roll_call_vote>'))).toBe(true);
    expect(looksLikeXml(Buffer.from('<html lang="en">'))).toBe(false);
    expect(looksLikeXml(Buffer.from('Forbidden'))).toBe(false);
    expect(looksLikeXml(Buffer.from('<xml>Error sanitizing file "rollNNN.xml".</xml>'))).toBe(
      false,
    );
  });
});

describe('captureCsvExcerpt', () => {
  it('excerpt keeps header and chosen rows byte for byte and records the original hash', async () => {
    const { ctx } = await contextServing({
      status: 200,
      headers: { 'content-type': 'text/csv' },
      body: CSV,
      chunkSize: 7,
    });
    const dest = join(await tempDir(), 'HS119_rollcalls.csv');
    const result = await captureCsvExcerpt(ctx, {
      url: CSV_URL,
      class: 'dataset',
      dest,
      keep: (row) => row['rollnumber'] === '323' || row['rollnumber'] === '325',
      filter: filterWords('rollnumber', ['323', '325']),
    });
    expect(result).toEqual({ originalSha256: sha256(CSV), rowsKept: 3 });
    const expected = Buffer.from(
      [
        'congress,chamber,rollnumber,vote_desc\r\n',
        '119,House,323,"The ""short"" title"\r\n',
        '119,Senate,323,"Two\r\nlines"\r\n',
        '119,House,325,last row without a line end',
      ].join(''),
    );
    expect(Buffer.compare(await readFile(dest), expected)).toBe(0);
    const sidecar = JSON.parse(await readFile(sidecarPath(dest), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(Object.keys(sidecar).sort()).toEqual(
      ['contentType', 'fetchedAt', 'originalSha256', 'sha256', 'transformations', 'url'].sort(),
    );
    expect(sidecar['originalSha256']).toBe(sha256(CSV));
    expect(sidecar['sha256']).toBe(sha256(expected));
    expect(sidecar['transformations']).toEqual([
      'kept the header and the 3 rows where rollnumber is 323 or 325',
    ]);
  });

  it('excerpt sidecar passes SidecarSchema', async () => {
    const { ctx } = await contextServing({ status: 200, body: CSV });
    const dest = join(await tempDir(), 'HS119_rollcalls.csv');
    await captureCsvExcerpt(ctx, {
      url: CSV_URL,
      class: 'dataset',
      dest,
      keep: (row) => row['rollnumber'] === '324',
      filter: 'rollnumber is 324',
    });
    const sidecar = JSON.parse(await readFile(sidecarPath(dest), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(SidecarSchema.safeParse(sidecar).success).toBe(true);
    expect(SidecarSchema.safeParse({ ...sidecar, original_bytes: CSV.length }).success).toBe(false);
    expect(sidecar['contentType']).toBe('application/octet-stream');
    await expect(readSavedSample(dest)).resolves.toBeDefined();
  });

  it('a refused download writes nothing', async () => {
    const { ctx } = await contextServing({ status: 403, body: 'Forbidden' });
    const dir = await tempDir();
    await expect(
      captureCsvExcerpt(ctx, {
        url: CSV_URL,
        class: 'dataset',
        dest: join(dir, 'x.csv'),
        keep: () => true,
      }),
    ).rejects.toBeInstanceOf(RecordCaptureError);
    expect(await readdir(dir)).toEqual([]);
  });

  it('csvFields and the transformation sentence', () => {
    expect(csvFields('a,"b, c","d ""e""",')).toEqual(['a', 'b, c', 'd "e"', '']);
    expect(excerptSentence(1, 'rollnumber is 323')).toBe(
      'kept the header and the 1 row where rollnumber is 323',
    );
    expect(() => excerptSentence(2, 'x'.repeat(200))).toThrow(RangeError);
  });
});

describe('the capture command line', () => {
  it('parses its flags', () => {
    expect(parseRecordCaptureArgs(['--url', XML_URL, '--dest', 'a.xml'])).toEqual({
      url: XML_URL,
      dest: 'a.xml',
      keep: null,
    });
    expect(
      parseRecordCaptureArgs([
        '--url',
        CSV_URL,
        '--dest',
        'a.csv',
        '--keep-column',
        'rollnumber',
        '--keep-values',
        '323,324',
      ]),
    ).toEqual({
      url: CSV_URL,
      dest: 'a.csv',
      keep: { column: 'rollnumber', values: ['323', '324'] },
    });
    for (const argv of [
      ['--url', XML_URL],
      ['--url', 'http://records.example.test/a.xml', '--dest', 'a.xml'],
      ['--url', XML_URL, '--dest', 'a.xml', '--keep-column', 'x'],
      ['--url', XML_URL, '--dest', 'a.xml', '--class', 'dataset'],
      ['--url', XML_URL, '--dest'],
    ]) {
      expect(parseRecordCaptureArgs(argv), argv.join(' ')).toBeNull();
    }
  });

  it('takes the class from the host registry, else crawl', () => {
    expect(classForUrl('https://clerk.house.gov/evs/2026/roll323.xml')).toBe('adapter');
    expect(classForUrl('https://voteview.com/static/data/out/rollcalls/HS119_rollcalls.csv')).toBe(
      'dataset',
    );
    expect(classForUrl('https://www.ncleg.gov/x')).toBe('crawl');
    expect(filterWords('rollnumber', ['323'])).toBe('rollnumber is 323');
    expect(filterWords('rollnumber', ['1', '2', '3'])).toBe('rollnumber is 1, 2 or 3');
  });
});
