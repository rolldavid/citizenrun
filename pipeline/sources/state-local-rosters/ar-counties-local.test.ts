import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AR_COUNTIES_ROBOTS_URL,
  robotsAllowsArCounties,
  runArCountiesLocal,
} from './ar-counties-local.ts';
import type { ArCountiesFetchFn } from './ar-counties-local.ts';

function mockResponse(body: string, status = 200, url?: string) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    ...(url !== undefined ? { url } : {}),
    text: () => Promise.resolve(body),
  });
}

describe('ar-counties-local', () => {
  it('evaluates robots.txt rules for /county-search/ and /counties/', () => {
    expect(robotsAllowsArCounties('User-agent: *\nAllow: /\n')).toBe(true);
    expect(robotsAllowsArCounties('User-agent: *\nDisallow: /counties/\n')).toBe(false);
    expect(robotsAllowsArCounties('User-agent: *\nDisallow: /\n')).toBe(false);
    expect(
      robotsAllowsArCounties('User-agent: Amazonbot\nDisallow: /\nUser-agent: *\nAllow: /\n'),
    ).toBe(true);
  });

  it('aborts without fetching county pages when robots.txt disallows access', async () => {
    const requested: string[] = [];
    const fetchImpl: ArCountiesFetchFn = (url) => {
      requested.push(url);
      return mockResponse('User-agent: *\nDisallow: /counties/\n', 200, url);
    };
    const result = await runArCountiesLocal({
      today: '2027-01-02',
      delayMs: 0,
      fetchImpl,
      sleepImpl: () => Promise.resolve(),
    });
    expect(result.ok).toBe(false);
    expect(result.robotsAllowed).toBe(false);
    expect(requested).toEqual([AR_COUNTIES_ROBOTS_URL]);
  });

  it('reads index and county pages with rate limiting, Cleburne "and" split, challenge skipping, and turnover gating', async () => {
    const indexHtml = `
      <ul>
        <li><a href="/counties/cleburne/">Cleburne County</a></li>
        <li><a href="/counties/arkansas/">Arkansas County</a></li>
        <li><a href="/counties/benton/">Benton County</a></li>
      </ul>
    `;
    const cleburneHtml = `
      <div class="content-grid">
        <p><strong>County Sheriff</strong><br />Morgan Avery<br />Phone: (501) 555-0100<br />100 Example St</p>
      </div>
      <div class="content-grid col-md-12">
        <p><strong>Justices of the Peace</strong><br />
        Avery Example, Jordan Sample and Riley Newcomer</p>
      </div>
    `;
    const arkansasHtml = `
      <div class="content-grid">
        <p><strong>County Sheriff</strong><br />Casey Fixture<br />Phone: (870) 555-0101</p>
      </div>
      <div class="content-grid col-md-12">
        <p><strong>Justices of the Peace</strong><br />Taylor Placeholder, Drew Mock</p>
      </div>
    `;
    const challengeHtml =
      '<html><head><title>Just a moment...</title></head><body>cf-browser-verification</body></html>';

    const sleepCalls: number[] = [];
    const fetchImpl: ArCountiesFetchFn = (url) => {
      if (url === AR_COUNTIES_ROBOTS_URL) {
        return mockResponse('User-agent: *\nAllow: /\n', 200, url);
      }
      if (url.endsWith('/county-search/')) {
        return mockResponse(indexHtml, 200, url);
      }
      if (url.endsWith('/counties/cleburne/')) {
        return mockResponse(cleburneHtml, 200, url);
      }
      if (url.endsWith('/counties/arkansas/')) {
        return mockResponse(arkansasHtml, 200, url);
      }
      if (url.endsWith('/counties/benton/')) {
        return mockResponse(challengeHtml, 200, url);
      }
      return mockResponse('Not Found', 404, url);
    };

    const tmpDir = mkdtempSync(join(tmpdir(), 'ar-local-'));
    const outPath = join(tmpDir, 'ar-out.json');
    try {
      const result = await runArCountiesLocal({
        today: '2027-01-05',
        delayMs: 250,
        outPath,
        knownNewWinners: [
          {
            countyName: 'Cleburne County',
            officeTitle: 'Justice of the Peace',
            seat: 'District 3',
            winnerName: 'Riley Newcomer',
          },
        ],
        fetchImpl,
        sleepImpl: (ms) => {
          sleepCalls.push(ms);
          return Promise.resolve();
        },
      });

      expect(result.ok).toBe(true);
      expect(result.robotsAllowed).toBe(true);
      expect(result.countiesParsed).toBe(2);
      expect(result.rowOfficers).toBe(2);
      expect(result.justicesOfThePeace).toBe(5);
      expect(result.droppedContact).toBe(0);
      expect(result.renewedCounties).toEqual(['Cleburne County']);
      expect(result.heldCounties).toEqual(['Arkansas County']);
      expect(result.refused).toEqual(['https://www.arcounties.org/counties/benton/']);
      expect(sleepCalls).toEqual([250, 250, 250]);

      const cleburneJps = result.rows.filter(
        (r) => r.unit.name === 'Cleburne County' && r.officeTitle === 'Justice of the Peace',
      );
      expect(cleburneJps.map((r) => [r.seat, r.holder?.full, r.termEnd])).toEqual([
        ['District 1', 'Avery Example', null],
        ['District 2', 'Jordan Sample', null],
        ['District 3', 'Riley Newcomer', null],
      ]);

      const arkansasRows = result.rows.filter((r) => r.unit.name === 'Arkansas County');
      expect(arkansasRows.every((r) => r.termEnd === '2026-12-31')).toBe(true);

      const written = readFileSync(outPath, 'utf8');
      expect(written).not.toMatch(/555-0100|555-0101|Example St/);
      const parsedOut = JSON.parse(written) as { rows: unknown[] };
      expect(parsedOut.rows).toHaveLength(7);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
