import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  VoteMenuParseError,
  menuDate,
  parseVoteMenu,
  readVoteMenu,
  voteMenuUrl,
} from './senate-list.ts';

const MENU = join(
  import.meta.dirname,
  '..',
  'records',
  '__fixtures__',
  'congress-today',
  'vote_menu_119_2.xml',
);
const NOW = new Date('2026-12-08T12:00:00.000Z');

async function menuText(): Promise<string> {
  return Buffer.from((await readSavedSample(MENU)).bytes).toString('utf8');
}

describe('parseVoteMenu', () => {
  it('gives the saved list’s vote numbers in order, lowest first, with their days', async () => {
    const menu = parseVoteMenu(await menuText());
    expect(menu.congress).toBe(119);
    expect(menu.session).toBe(2);
    expect(menu.votes.map((vote) => vote.number)).toEqual([275, 276, 277, 278, 279, 280, 281]);
    expect(menu.votes.find((vote) => vote.number === 281)?.date).toBe('2026-12-01');
    expect(menu.votes.find((vote) => vote.number === 280)?.date).toBe('2026-11-30');
  });

  it('gives no votes for a session with none yet', () => {
    const empty =
      '<?xml version="1.0" encoding="UTF-8"?><vote_summary><congress>120</congress><session>1</session><congress_year>2027</congress_year></vote_summary>';
    expect(parseVoteMenu(empty)).toEqual({ congress: 120, session: 1, votes: [] });
  });

  it('refuses a body that is not a whole list', async () => {
    const text = await menuText();
    expect(() => parseVoteMenu(text.slice(0, 400))).toThrow(VoteMenuParseError);
    expect(() => parseVoteMenu('<!DOCTYPE html><html><body>Access denied</body></html>')).toThrow(
      VoteMenuParseError,
    );
  });

  it('reads the list’s day form', () => {
    expect(menuDate('09-Dec', '2026')).toBe('2026-12-09');
    expect(menuDate('1-Jan', '2027')).toBe('2027-01-01');
    expect(menuDate('December 9', '2026')).toBeNull();
  });
});

describe('readVoteMenu', () => {
  it('reads the session’s list with one adapter request', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [voteMenuUrl(119, 2)]: { body: await menuText(), contentType: 'text/xml' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const got = await readVoteMenu(ctx, 119, 2);
    expect(got.kind).toBe('ok');
    expect(got.kind === 'ok' ? got.menu.votes.length : 0).toBe(7);
    expect(fetcher.requests).toEqual([
      expect.objectContaining({
        url: 'https://www.senate.gov/legislative/LIS/roll_call_lists/vote_menu_119_2.xml',
        class: 'adapter',
      }),
    ]);
  });

  it('is refused on a 403, a challenge or an HTML page in place of the list', async () => {
    const bucket = createMemoryBucket();
    for (const answer of [
      { kind: 'error', status: 403, reason: 'http_status' } as const,
      { kind: 'challenge', status: 403 } as const,
      { body: '<html><body>Pardon our interruption</body></html>', contentType: 'text/html' },
    ]) {
      const fetcher = fakeFetcher(bucket, { [voteMenuUrl(119, 2)]: answer });
      const ctx = fixtureContext({ bucket, fetcher, now: NOW });
      expect((await readVoteMenu(ctx, 119, 2)).kind).toBe('refused');
    }
  });

  it('is unavailable for a list of another session or a network failure', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [voteMenuUrl(119, 1)]: { body: await menuText(), contentType: 'text/xml' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    expect((await readVoteMenu(ctx, 119, 1)).kind).toBe('unavailable');
    expect((await readVoteMenu(ctx, 119, 2)).kind).toBe('unavailable');
  });

  it('treats the Senate pre-session HTML not-available page as an empty list rather than refused', async () => {
    const bucket = createMemoryBucket();
    const notAvailableHtml =
      '<!DOCTYPE html><html><head><title>U.S. Senate: Page Not Found</title></head><body><p>The page you requested is currently not available.</p></body></html>';
    const fetcher = fakeFetcher(bucket, {
      [voteMenuUrl(120, 1)]: { body: notAvailableHtml, contentType: 'text/html' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    expect(await readVoteMenu(ctx, 120, 1)).toEqual({
      kind: 'ok',
      menu: { congress: 120, session: 1, votes: [] },
    });
  });

  it('treats the Senate "Roll Call Vote Unavailable" HTML placeholder before a session’s first vote as an empty list', async () => {
    const bucket = createMemoryBucket();
    const voteUnavailableHtml = `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>U.S. Senate: Roll Call Vote Unavailable</title>
  </head>
  <body>
    <main id="content">
      <h1>Roll Call Vote Unavailable</h1>
      <p>The roll call vote menu requested for the 120th Congress, 1st Session has not yet been posted.</p>
    </main>
  </body>
</html>`;
    const fetcher = fakeFetcher(bucket, {
      [voteMenuUrl(120, 1)]: { body: voteUnavailableHtml, contentType: 'text/html' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    expect(await readVoteMenu(ctx, 120, 1)).toEqual({
      kind: 'ok',
      menu: { congress: 120, session: 1, votes: [] },
    });

    // A refusal page that also happens to mention unavailable text must still read as refused.
    const refusedHtml =
      '<!DOCTYPE html><html><head><title>Access Denied</title></head><body><h1>Roll Call Vote Unavailable</h1><p>Access Denied</p></body></html>';
    const refusedFetcher = fakeFetcher(bucket, {
      [voteMenuUrl(120, 1)]: { body: refusedHtml, contentType: 'text/html' },
    });
    expect(
      (await readVoteMenu(fixtureContext({ bucket, fetcher: refusedFetcher, now: NOW }), 120, 1))
        .kind,
    ).toBe('refused');
  });
});
