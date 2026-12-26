import { describe, expect, it, vi } from 'vitest';
import { checkPage, checkVotingPages, problemsOf } from './check-voting-pages.ts';
import type { VotingPageRow } from './check-voting-pages.ts';

const URL_OF = 'https://www.elections.example.gov/where';
const HOSTS = ['example.gov'];
type Answer = () => Response;
const answer =
  (status: number, headers: Record<string, string> = {}, body = ''): Answer =>
  () =>
    new Response([301, 302].includes(status) ? null : body, { status, headers });

/** A site that answers each address in turn with what is given for it. */
const site = (answers: Record<string, Answer | Error>) =>
  vi.fn((url: string): Promise<Response> => {
    const given = answers[url] ?? answer(500);
    return given instanceof Error ? Promise.reject(given) : Promise.resolve(given());
  });

const stateOf = async (answers: Record<string, Answer | Error>) =>
  (await checkPage(URL_OF, HOSTS, site(answers))).state;

describe('checkPage', () => {
  it('finds a page that answers there, and one that does not gone', async () => {
    expect(await stateOf({ [URL_OF]: answer(200) })).toBe('there');
    expect(await stateOf({ [URL_OF]: answer(404) })).toBe('gone');
    expect(await stateOf({ [URL_OF]: answer(410) })).toBe('gone');
    const noHost = new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
    expect(await stateOf({ [URL_OF]: noHost })).toBe('gone');
  });

  it('takes a refusal, a fault and a silence as not checked', async () => {
    for (const status of [401, 403, 429, 500, 503]) {
      expect(await stateOf({ [URL_OF]: answer(status) }), String(status)).toBe('not checked');
    }
    for (const status of [200, 404]) {
      const wall = '<script src="/captcha.js"></script><p>One moment</p>';
      expect(await stateOf({ [URL_OF]: answer(status, {}, wall) })).toBe('not checked');
    }
    // A page with words of its own that also carries such a script is there.
    const whole = `<script src="/captcha.js"></script><p>${'Where to vote. '.repeat(60)}</p>`;
    expect(await stateOf({ [URL_OF]: answer(200, {}, whole) })).toBe('there');
    expect(
      await stateOf({ [URL_OF]: answer(302, { location: 'https://validate.perfdrive.com/?a=1' }) }),
    ).toBe('not checked');
    expect(await stateOf({ [URL_OF]: new DOMException('late', 'TimeoutError') })).toBe(
      'not checked',
    );
    expect(await stateOf({ [URL_OF]: answer(302, { location: URL_OF }) })).toBe('not checked');
  });

  it('calls a redirect for good to another page a move, and one off the state a move at once', async () => {
    const elsewhere = 'https://www.elections.example.gov/';
    const away = 'https://parked.example.com/where';
    expect(
      await stateOf({ [URL_OF]: answer(301, { location: '/' }), [elsewhere]: answer(200) }),
    ).toBe('moved');
    expect(await stateOf({ [URL_OF]: answer(302, { location: away }), [away]: answer(200) })).toBe(
      'moved',
    );
  });

  it('takes a page that breaks off as not checked', async () => {
    const broken: Answer = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new TypeError('terminated', { cause: { code: 'ECONNRESET' } }));
          },
        }),
      );
    expect(await checkPage(URL_OF, HOSTS, site({ [URL_OF]: broken }))).toEqual({
      state: 'not checked',
      why: 'ECONNRESET',
    });
  });

  it("calls a redirect to the site's home page a move, also one for now, unless home was asked", async () => {
    for (const home of ['/', '/en-us/', '/index.html', '/Home']) {
      const at = new URL(home, URL_OF).toString();
      const answers = { [URL_OF]: answer(302, { location: home }), [at]: answer(200) };
      expect(await stateOf(answers), home).toBe('moved');
    }
    const root = 'https://vote.example.gov/';
    const start = 'https://vote.example.gov/home';
    const asked = site({ [root]: answer(302, { location: '/home' }), [start]: answer(200) });
    expect((await checkPage(root, HOSTS, asked)).state).toBe('there');
  });

  it('takes a waiting room outside the site as not checked', async () => {
    const location = 'https://example.queue-it.net/?c=example&t=1';
    expect(await stateOf({ [URL_OF]: answer(302, { location }) })).toBe('not checked');
  });

  it('follows a redirect for now, and one that names the same page', async () => {
    const session = 'https://www.elections.example.gov/lookup?s=1';
    expect(
      await stateOf({ [URL_OF]: answer(302, { location: '/lookup?s=1' }), [session]: answer(200) }),
    ).toBe('there');
    expect(
      await stateOf({ [URL_OF]: answer(302, { location: '/lookup?s=1' }), [session]: answer(404) }),
    ).toBe('gone');
    const same = 'https://elections.example.gov/where/';
    expect(await stateOf({ [URL_OF]: answer(301, { location: same }), [same]: answer(200) })).toBe(
      'there',
    );
  });
});

describe('checkVotingPages', () => {
  const row = (state: string, url: string | null, page?: string): VotingPageRow => ({
    state,
    url,
    hosts: HOSTS,
    checked_on: '2026-12-26',
    checked_with: 'request',
    ...(page === undefined
      ? {}
      : { not_for: { offices: ['mayor'], page, says: 'Ask the clerk.' } }),
  });

  it('asks each address once and names the rows that are gone or moved', async () => {
    const other = 'https://law.example.gov/7';
    const ask = site({ [URL_OF]: answer(200), [other]: answer(404) });
    const checks = await checkVotingPages(
      [row('AA', URL_OF, URL_OF), row('BB', null), row('CC', null, other)],
      ask,
    );
    expect(ask).toHaveBeenCalledTimes(2);
    expect(checks.map(({ rows, state }) => [rows, state])).toEqual([
      [['AA', 'AA not_for'], 'there'],
      [['CC not_for'], 'gone'],
    ]);
    expect(problemsOf(checks)).toEqual([`CC not_for: gone, status 404: ${other}`]);
  });

  it('has nothing to say of pages that refuse, unless all of them do', async () => {
    const other = 'https://law.example.gov/7';
    const refused = await checkVotingPages(
      [row('AA', URL_OF), row('BB', other)],
      site({ [URL_OF]: answer(403), [other]: answer(200) }),
    );
    expect(problemsOf(refused)).toEqual([]);
    const all = await checkVotingPages([row('AA', URL_OF)], site({ [URL_OF]: answer(403) }));
    expect(problemsOf(all)).toEqual(['No address answered: nothing was checked.']);
  });
});
