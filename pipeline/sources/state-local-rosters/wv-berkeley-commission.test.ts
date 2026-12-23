import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  WV_BERKELEY_COMMISSION,
  WV_BERKELEY_URL,
  parseBerkeleyCommission,
  readBerkeleyCommission,
} from './wv-berkeley-commission.ts';

function card(name: string, role: string, district: string, email: string) {
  return `
    <li class="widgetItem h-card">
      <h3 class="widgetTitle field p-name">${name}</h3>
      <div class="field p-job-title">${role}</div>
      <div class="field u-email"><a href="mailto:${email}">Email ${name}</a></div>
      <div class="field p-note"><p>${district}</p></div>
    </li>`;
}

const FIXTURE_HTML = `<!DOCTYPE html>
<html lang="en">
<body>
  <ol class="semanticList">
    ${card('Jordan Vance', 'Commission President', 'Norborne District', 'jvance@example.test')}
    ${card('Avery Patel', 'Commission Vice-President', 'Valley District', 'apatel@example.test')}
    ${card('Morgan Chen', 'Commission Member', 'Shenandoah District', 'mchen@example.test')}
    ${card('Casey Rivera', 'Commission Member', 'Tuscarora District', 'crivera@example.test')}
    ${card('H.D. Brooks', 'Commission Member', 'Adam Stephen District', 'hbrooks@example.test')}
  </ol>
  <p>The Berkeley County Commission is comprised of five members elected by countywide vote to serve six-year terms.</p>
</body>
</html>`;

describe('wv-berkeley-commission', () => {
  it('parses all five commissioners, drops email addresses, and records body size and term years', () => {
    const parsed = parseBerkeleyCommission(FIXTURE_HTML, '2026-12-22');
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(5);
    expect(
      parsed?.rows.map((row) => [
        row.unit.name,
        row.officeTitle,
        row.role,
        row.holder?.full,
        row.bodySize,
        row.termYears,
      ]),
    ).toEqual([
      ['Berkeley County', 'County Commissioner', 'Vice-President', 'Avery Patel', 5, 6],
      ['Berkeley County', 'County Commissioner', 'Member', 'Casey Rivera', 5, 6],
      ['Berkeley County', 'County Commissioner', 'Member', 'H.D. Brooks', 5, 6],
      ['Berkeley County', 'County Commissioner', 'President', 'Jordan Vance', 5, 6],
      ['Berkeley County', 'County Commissioner', 'Member', 'Morgan Chen', 5, 6],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('@');
      expect(row.seat).toBeNull();
    }
  });

  it('skips vacant entries and fails closed when no commission cards exist', () => {
    const withVacant = FIXTURE_HTML.replace('Morgan Chen', 'Vacant');
    const parsed = parseBerkeleyCommission(withVacant, '2026-12-22');
    expect(parsed?.rows).toHaveLength(4);
    expect(parsed?.unread).toEqual(['Commission Member | Vacant']);
    expect(parseBerkeleyCommission('<html><body>empty</body></html>', '2026-12-22')).toBeNull();
    expect(parseBerkeleyCommission(FIXTURE_HTML, 'invalid')).toBeNull();
  });

  it('reads through the fetcher and maps refusals cleanly', async () => {
    const okCtx = {
      today: '2026-12-22',
      fetcher: {
        fetch: () =>
          Promise.resolve({
            kind: 'ok',
            status: 200,
            finalUrl: WV_BERKELEY_URL,
            cacheKey: 'cache/berkeley.html',
            contentType: 'text/html',
          }),
      },
      bucket: {
        getBytes: () => Promise.resolve(new TextEncoder().encode(FIXTURE_HTML)),
      },
    } as unknown as RunContext;

    const ok = await readBerkeleyCommission(okCtx);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.directory).toBe(WV_BERKELEY_COMMISSION.key);
      expect(ok.rows).toHaveLength(5);
      expect(ok.counts.droppedContact).toBe(0);
    }

    const refusedCtx = {
      today: '2026-12-22',
      fetcher: {
        fetch: () =>
          Promise.resolve({
            kind: 'error',
            status: 403,
            code: 'http_status',
            message: 'forbidden',
          }),
      },
    } as unknown as RunContext;

    expect(await readBerkeleyCommission(refusedCtx)).toEqual({
      kind: 'refused',
      directory: WV_BERKELEY_COMMISSION.key,
      url: WV_BERKELEY_URL,
      status: 403,
    });
  });
});
