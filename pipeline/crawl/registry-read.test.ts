import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TestClock, makeFetcher, removeStateDirs } from '../lib/fetch/test-fakes.ts';
import type { Handler } from '../lib/fetch/test-fakes.ts';
import { crawlRegistry, fetchClassFor, listLinks, readRegistryList } from './registry-read.ts';
import { RegistryListSchema } from './registry-read.ts';

/** A Tuesday morning in North Carolina: crawl-class requests are fetched at any hour. */
const WEEKDAY_MORNING = '2026-11-24T16:00:00.000Z';
const LIST_URL = 'https://www.fixture-list.example.gov/election-offices';

const LIST_PAGE = `<!doctype html><html><head><title>Fixture election offices</title></head><body>
<nav><a href="/">Home</a></nav>
<main>
  <h1>Fixture state election offices</h1>
  <ul>
    <li><a href="https://elections.fixture-a.example.gov/">Fixture A   Board of
      Elections</a></li>
    <li><a href="http://www.fixture-b.example.gov/vote#top">Fixture B Elections Division</a></li>
    <li><a href="https://elections.fixture-a.example.gov/">Fixture A again</a></li>
    <li><a href="mailto:fixture@example.test">Write to us</a></li>
    <li><a href="tel:9195550100">Call us</a></li>
  </ul>
</main></body></html>`;

const dirs: string[] = [];

async function outDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'crawl-registry-'));
  dirs.push(dir);
  return dir;
}

async function fetcherFor(page: Handler, robots = 'User-agent: *\nAllow: /\n') {
  return makeFetcher({
    clock: new TestClock(WEEKDAY_MORNING),
    handler: (req, url) =>
      url.pathname === '/robots.txt'
        ? { status: 200, headers: { 'content-type': 'text/plain' }, body: robots }
        : page(req, url),
  });
}

afterEach(async () => {
  await removeStateDirs();
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe('crawlRegistry', () => {
  it('writes the list text and its links with their anchors', async () => {
    const { fetcher, bucket, transport } = await fetcherFor(() => ({
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: LIST_PAGE,
    }));
    const dir = await outDir();
    const result = await crawlRegistry(
      { fetcher, bucket, now: new Date(WEEKDAY_MORNING) },
      { category: 'election_authority', url: LIST_URL },
      dir,
    );
    expect(result.exitCode).toBe(0);
    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    expect(result.line).toBe(
      `${join(dir, files[0] ?? '')} links=3 text_chars=${String(
        'Fixture state election offices\nFixture A Board of Elections\nFixture B Elections Division\nFixture A again\nWrite to us\nCall us'
          .length,
      )}`,
    );
    const list = RegistryListSchema.parse(
      JSON.parse(await readFile(join(dir, files[0] ?? ''), 'utf8')),
    );
    expect(list.links).toEqual([
      { anchor: 'Home', url: 'https://www.fixture-list.example.gov/' },
      { anchor: 'Fixture A Board of Elections', url: 'https://elections.fixture-a.example.gov/' },
      { anchor: 'Fixture B Elections Division', url: 'http://www.fixture-b.example.gov/vote' },
    ]);
    expect(list).toMatchObject({
      category: 'election_authority',
      url: LIST_URL,
      final_url: LIST_URL,
      read_on: '2026-11-24',
      fetch_class: 'crawl',
      status: 200,
    });
    expect(list.text).toContain('Fixture B Elections Division');
    expect(list.text).not.toContain('Home');
    // The page was requested once, after robots.txt, with the crawl class's rules.
    expect(transport.pages().map((req) => req.url)).toEqual([LIST_URL]);
    expect(transport.robots()).toHaveLength(1);
  });

  it('reads and writes the list when robots.txt disallows it (D-982)', async () => {
    const { fetcher, bucket, transport } = await fetcherFor(
      () => ({ status: 200, headers: { 'content-type': 'text/html' }, body: LIST_PAGE }),
      'User-agent: *\nDisallow: /\n',
    );
    const dir = await outDir();
    const result = await crawlRegistry(
      { fetcher, bucket, now: new Date(WEEKDAY_MORNING) },
      { category: 'election_authority', url: LIST_URL },
      dir,
    );
    expect(result.exitCode).toBe(0);
    expect(await readdir(dir)).toHaveLength(1);
    expect(transport.robots()).toHaveLength(1);
    expect(transport.pages().map((req) => req.url)).toEqual([LIST_URL]);
  });

  it('reports a challenge as a refusal and writes nothing', async () => {
    const { fetcher, bucket } = await fetcherFor(() => ({
      status: 403,
      headers: { 'content-type': 'text/html', 'cf-mitigated': 'challenge' },
      body: '<html><title>Just a moment...</title></html>',
    }));
    const dir = await outDir();
    const result = await crawlRegistry(
      { fetcher, bucket, now: new Date(WEEKDAY_MORNING) },
      { category: 'court', url: LIST_URL },
      dir,
    );
    expect(result.exitCode).toBe(1);
    expect(result.line).toBe('crawl-registry refused: challenge');
    expect(await readdir(dir)).toEqual([]);
  });

  it('reads a plain-text list file with the dataset class and no links', async () => {
    const { fetcher, bucket, transport } = await fetcherFor(() => ({
      status: 200,
      headers: { 'content-type': 'text/csv' },
      body: 'office,site\nFixture Office,https://fixture.example.gov/\n',
    }));
    const result = await readRegistryList(
      { fetcher, bucket, now: new Date(WEEKDAY_MORNING) },
      { category: 'party', url: 'https://www.fixture-list.example.gov/offices.csv' },
    );
    expect(result.kind).toBe('read');
    if (result.kind === 'read') {
      expect(result.list.fetch_class).toBe('dataset');
      expect(result.list.links).toEqual([]);
      expect(result.list.text).toBe('office,site\nFixture Office,https://fixture.example.gov/\n');
    }
    expect(transport.pages()).toHaveLength(1);
  });

  it('refuses a body that is neither a page nor a text file', async () => {
    const { fetcher, bucket } = await fetcherFor(() => ({
      status: 200,
      headers: { 'content-type': 'image/png' },
      body: new Uint8Array([137, 80, 78, 71]),
    }));
    await expect(
      readRegistryList(
        { fetcher, bucket, now: new Date(WEEKDAY_MORNING) },
        { category: 'party', url: 'https://www.fixture-list.example.gov/map' },
      ),
    ).resolves.toEqual({ kind: 'refused', reason: 'unsupported_type' });
  });
});

describe('fetchClassFor', () => {
  it('reads a published file with the dataset class and a page with the crawl class', () => {
    expect(fetchClassFor('https://www.example.gov/list.pdf')).toBe('dataset');
    expect(fetchClassFor('https://www.example.gov/list.XLSX')).toBe('dataset');
    expect(fetchClassFor('https://www.example.gov/list')).toBe('crawl');
    expect(fetchClassFor('https://www.example.gov/list.aspx?f=a.pdf')).toBe('crawl');
  });
});

describe('listLinks', () => {
  it('keeps links to any site and drops mail and phone links', () => {
    expect(
      listLinks(
        '<a href="https://other.example.gov/x">Other</a><a href="mailto:a@example.test">Mail</a><a href="javascript:void(0)">Run</a>',
        'https://www.example.gov/',
      ),
    ).toEqual([{ anchor: 'Other', url: 'https://other.example.gov/x' }]);
  });
});
