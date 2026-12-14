import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { captureLogger } from '../../../testing/capture-log.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../test-fakes.ts';
import type { Scripted } from '../test-fakes.ts';
import type { TransportRequest } from '../transport.ts';
import { aspnetExport, readAspnetForm } from './aspnet-export.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const PAGE = readFileSync(join(FIXTURES, 'votewa-scheduled-races.html'), 'utf8');
const EXPORT = new Uint8Array(readFileSync(join(FIXTURES, 'votewa-scheduled-races.csv')));
const ACCESS_DENIED = readFileSync(join(FIXTURES, 'nh-export-access-denied.html'), 'utf8');
const PAGE_URL = 'https://voter.votewa.gov/ScheduledRaces.aspx';
const TARGET = 'ctl00$ContentPlaceHolder1$grdScheduled$ctl00$ctl02$ctl00$ExportToCsvButton';
const RAW_KEY = 'raw/filings/WA/zz-fixture/2026-12-09/195053Z.csv';
/** VoteWA's page has no generator field; the tests add one to stand for a page that has it. */
const GENERATOR = 'C2EE9ABB';
const WITH_GENERATOR = PAGE.replace(
  '<input type="hidden" name="__VIEWSTATE" ',
  `<input type="hidden" name="__VIEWSTATEGENERATOR" id="__VIEWSTATEGENERATOR" value="${GENERATOR}" />\n<input type="hidden" name="__VIEWSTATE" `,
);
/** ASP.NET's own answer text to a postback that fails event validation. */
const VALIDATION_ERROR = 'Invalid postback or callback argument. Event validation is enabled.';

function hidden(name: string): string {
  const match = new RegExp(`name="${name.replaceAll('$', '\\$')}" id="[^"]*" value="([^"]*)"`).exec(
    PAGE,
  );
  if (match?.[1] === undefined) {
    throw new Error(`no ${name} in the fixture`);
  }
  return match[1];
}

type Post = { headers: Readonly<Record<string, string>>; fields: URLSearchParams };

async function setup(opts: { page?: string; pageAnswer?: Scripted; postAnswer?: Scripted } = {}) {
  const posts: Post[] = [];
  const handler = (req: TransportRequest, url: URL): Scripted => {
    if (url.pathname === '/robots.txt') {
      return robotsAnswer(url);
    }
    if (req.method === 'GET') {
      return (
        opts.pageAnswer ?? {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
          body: opts.page ?? PAGE,
        }
      );
    }
    posts.push({
      headers: req.headers,
      fields: new URLSearchParams(Buffer.from(req.body ?? new Uint8Array()).toString('utf8')),
    });
    return (
      opts.postAnswer ?? {
        status: 200,
        headers: { 'content-type': 'text/csv; charset=utf-8;' },
        body: EXPORT,
      }
    );
  };
  const made = await makeFetcher({ handler });
  return { ...made, posts };
}

afterEach(async () => {
  await removeStateDirs();
});

describe('aspnetExport', () => {
  it('posts the three hidden fields with the target and downloads the export to its raw key', async () => {
    const { fetcher, bucket, posts, transport } = await setup({ page: WITH_GENERATOR });
    const result = await aspnetExport(fetcher, {
      pageUrl: PAGE_URL,
      target: TARGET,
      variant: 'grid',
      sink: { rawKey: RAW_KEY },
    });
    expect(result).toMatchObject({ kind: 'ok', cacheKey: RAW_KEY, bytes: EXPORT.byteLength });
    expect(posts).toHaveLength(1);
    const post = posts[0];
    expect(post?.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(post?.fields.get('__EVENTTARGET')).toBe(TARGET);
    expect(post?.fields.get('__EVENTARGUMENT')).toBe('');
    expect(post?.fields.get('__VIEWSTATE')).toBe(hidden('__VIEWSTATE'));
    expect(post?.fields.get('__VIEWSTATE__')).toBe(hidden('__VIEWSTATE__'));
    expect(post?.fields.get('__VIEWSTATEGENERATOR')).toBe(GENERATOR);
    expect(post?.fields.get('__EVENTVALIDATION')).toBe(hidden('__EVENTVALIDATION'));
    expect(hidden('__EVENTVALIDATION').length).toBeGreaterThan(100);
    // The grid variant posts the form as a browser would: its selects and text boxes, but no
    // submit control.
    expect(post?.fields.has('ctl00$ContentPlaceHolder1$ddlYear')).toBe(true);
    expect(post?.fields.has('ctl00$ContentPlaceHolder1$ddlCounty')).toBe(true);
    expect(post?.fields.has(TARGET)).toBe(false);
    // The post goes to the form's action, on the page's host.
    expect(transport.pages().map((req) => `${req.method} ${req.path}`)).toEqual([
      'GET /ScheduledRaces.aspx',
      'POST /ScheduledRaces.aspx',
    ]);
    expect(await bucket.getBytes(RAW_KEY)).toEqual(EXPORT);
    // Neither the page nor the list entered the cache (7.1 rule 8).
    const keys: string[] = [];
    for await (const object of bucket.list('cache/raw/')) {
      keys.push(object.key);
    }
    expect(keys).toEqual([]);
  });

  it('the TRACER variant sends only the fresh state and the export control fields', async () => {
    const { fetcher, posts } = await setup();
    const result = await aspnetExport(fetcher, {
      pageUrl: PAGE_URL,
      target: TARGET,
      extraFields: { [TARGET]: ' ' },
      variant: 'tracer_results',
      sink: { rawKey: RAW_KEY },
    });
    expect(result.kind).toBe('ok');
    expect([...(posts[0]?.fields.keys() ?? [])]).toEqual([
      '__EVENTTARGET',
      '__EVENTARGUMENT',
      '__VIEWSTATE__',
      '__VIEWSTATE',
      '__EVENTVALIDATION',
      TARGET,
    ]);
    expect(posts[0]?.fields.get('__VIEWSTATE__')).toBe(hidden('__VIEWSTATE__'));
  });

  it('a 500 keeps bodyHead in memory and logs no body', async () => {
    const { fetcher } = await setup({
      postAnswer: { status: 500, headers: { 'content-type': 'text/html' }, body: VALIDATION_ERROR },
    });
    const { log, lines } = captureLogger();
    const result = await aspnetExport(fetcher, {
      pageUrl: PAGE_URL,
      target: TARGET,
      variant: 'tracer_results',
      sink: { rawKey: RAW_KEY },
      class: 'api',
      log,
    });
    expect(result).toMatchObject({ kind: 'error', status: 500, reason: 'http_status' });
    expect(result.kind === 'error' ? result.bodyHead : null).toContain(VALIDATION_ERROR);
    expect(lines.map((line) => line.parsed.event)).toEqual(['recipe.aspnet_export']);
    expect(lines[0]?.parsed).toMatchObject({
      host: 'voter.votewa.gov',
      variant: 'tracer_results',
      result: 'error',
      status: 500,
      reason: 'http_status',
    });
    for (const line of lines) {
      expect(line.raw).not.toContain('Invalid postback');
      expect(line.raw).not.toContain('ScheduledRaces');
    }
  });

  it('an adapter-class 500 is http_status without bodyHead (D-984 keeps it for api requests)', async () => {
    const { fetcher, bucket } = await setup({
      postAnswer: { status: 500, body: VALIDATION_ERROR },
    });
    const result = await aspnetExport(fetcher, {
      pageUrl: PAGE_URL,
      target: TARGET,
      variant: 'grid',
      sink: { rawKey: RAW_KEY },
    });
    expect(result).toEqual({ kind: 'error', status: 500, reason: 'http_status' });
    expect(await bucket.getBytes(RAW_KEY)).toBeNull();
  });

  it('a challenged page ends with the challenge and posts nothing', async () => {
    const { fetcher, posts } = await setup({
      pageAnswer: { status: 403, headers: { 'content-type': 'text/html' }, body: ACCESS_DENIED },
    });
    const result = await aspnetExport(fetcher, {
      pageUrl: PAGE_URL,
      target: TARGET,
      variant: 'grid',
      sink: { rawKey: RAW_KEY },
    });
    expect(result).toMatchObject({ kind: 'challenge', status: 403 });
    expect(posts).toEqual([]);
  });

  it('a page without form state, or without the control, is not posted', async () => {
    const plain = await setup({
      page: '<html><body><form action="./x.aspx"></form></body></html>',
    });
    expect(
      await aspnetExport(plain.fetcher, {
        pageUrl: PAGE_URL,
        target: TARGET,
        variant: 'grid',
        sink: 'cache',
      }),
    ).toEqual({ kind: 'format', reason: 'no_form_state' });
    expect(plain.posts).toEqual([]);
    await removeStateDirs();
    const other = await setup();
    expect(
      await aspnetExport(other.fetcher, {
        pageUrl: PAGE_URL,
        target: 'ctl00$NoSuchControl',
        variant: 'grid',
        sink: 'cache',
      }),
    ).toEqual({ kind: 'format', reason: 'no_target' });
    expect(other.posts).toEqual([]);
  });

  it('a form that posts to another host is not posted', async () => {
    const { fetcher, posts } = await setup({
      page: PAGE.replace('action="./ScheduledRaces.aspx"', 'action="https://other.example.test/x"'),
    });
    expect(
      await aspnetExport(fetcher, {
        pageUrl: PAGE_URL,
        target: TARGET,
        variant: 'grid',
        sink: 'cache',
      }),
    ).toEqual({ kind: 'format', reason: 'foreign_action' });
    expect(posts).toEqual([]);
  });

  it('the cache sink stores the answer in the raw cache', async () => {
    const { fetcher, bucket } = await setup();
    const result = await aspnetExport(fetcher, {
      pageUrl: PAGE_URL,
      target: TARGET,
      variant: 'grid',
      sink: 'cache',
    });
    expect(result.kind).toBe('ok');
    const key = result.kind === 'ok' ? result.cacheKey : '';
    expect(key).toMatch(/^cache\/raw\/[0-9a-f]{64}\.csv$/);
    expect(await bucket.getBytes(key)).toEqual(EXPORT);
  });
});

describe('readAspnetForm', () => {
  it('reads the action, the state fields and the successful controls; never a password', () => {
    const form = readAspnetForm(
      [
        '<form method="post" action="./List.aspx?e=1">',
        '<input type="hidden" name="__VIEWSTATE" value="vs" />',
        '<input type="hidden" name="__EVENTTARGET" value="" />',
        '<input type="text" name="q" value="a b" />',
        '<input type="password" name="pw" value="secret" />',
        '<input type="checkbox" name="c1" checked />',
        '<input type="checkbox" name="c2" />',
        '<input type="submit" name="go" value="Go" />',
        '<select name="s"><option value="1">One</option><option value="2" selected>Two</option></select>',
        '<textarea name="t">note</textarea>',
        '</form>',
      ].join(''),
      'https://host.example.test/app/Page.aspx',
    );
    expect(form).toEqual({
      action: 'https://host.example.test/app/List.aspx?e=1',
      state: [['__VIEWSTATE', 'vs']],
      controls: [
        ['__VIEWSTATE', 'vs'],
        ['__EVENTTARGET', ''],
        ['q', 'a b'],
        ['c1', 'on'],
        ['s', '2'],
        ['t', 'note'],
      ],
    });
  });
});
