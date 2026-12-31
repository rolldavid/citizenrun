import { describe, expect, it } from 'vitest';
import {
  buildSingleBoardWatchQueue,
  detectBotChallenge,
  extractPageFreshnessDate,
  pageMentionsCounty,
  verifyWatchedBoardPage,
} from './watched-board-freshness.ts';

describe('watched single-board freshness & county verification', () => {
  it('accepts names ONLY when the page proves a date on or after lastChangeOfOffice', () => {
    const html = `
      <html>
        <head><title>Sample Township Supervisors - Adams County</title></head>
        <body>
          <h1>Sample Township, Adams County, PA</h1>
          <p>Reorganization Meeting: January 5, 2026</p>
          <ul><li>Alex Rivera, Supervisor</li><li>Jordan Patel, Supervisor</li></ul>
        </body>
      </html>
    `;
    const evalOk = verifyWatchedBoardPage({
      html,
      state: 'PA',
      county: 'Adams County',
      requireCountyMatch: true,
      lastChangeOfOffice: '2026-01-05',
      readOn: '2026-12-30',
    });
    expect(evalOk.verdict).toBe('accept_names');
    expect(evalOk.allowNames).toBe(true);
    expect(evalOk.saveAsWatched).toBe(true);
    expect(evalOk.provenDate).toBe('2026-01-05');
    expect(evalOk.dateSource).toBe('printed_date');
  });

  it('saves the address and waits (emitting ZERO names) when page has no date or an older pre-turnover date', () => {
    const staleHtml = `
      <html>
        <body>
          <h1>Sample Township, Adams County</h1>
          <p>Last Updated: November 10, 2025</p>
          <p>Morgan Brooks, Chair</p>
        </body>
      </html>
    `;
    const staleEval = verifyWatchedBoardPage({
      html: staleHtml,
      state: 'PA',
      county: 'Adams County',
      requireCountyMatch: true,
      lastChangeOfOffice: '2026-01-05',
      readOn: '2026-12-30',
    });
    expect(staleEval.verdict).toBe('save_address_and_wait');
    expect(staleEval.allowNames).toBe(false);
    expect(staleEval.saveAsWatched).toBe(true);
    expect(staleEval.provenDate).toBe('2025-11-10');

    const undatedHtml = `<html><body><h1>Sample Township, Adams County</h1><p>Board of Supervisors</p></body></html>`;
    const undatedEval = verifyWatchedBoardPage({
      html: undatedHtml,
      state: 'PA',
      county: 'Adams County',
      requireCountyMatch: true,
      lastChangeOfOffice: '2026-01-05',
      readOn: '2026-12-30',
    });
    expect(undatedEval.verdict).toBe('save_address_and_wait');
    expect(undatedEval.allowNames).toBe(false);
    expect(undatedEval.saveAsWatched).toBe(true);
    expect(undatedEval.provenDate).toBeNull();
  });

  it('rejects dynamic "today" footer timestamps unless proven by content-hash change', () => {
    const dynamicTodayHtml = `
      <html>
        <body>
          <h1>Sample District, Grand County</h1>
          <footer>Updated: 2026-12-30</footer>
        </body>
      </html>
    `;
    expect(extractPageFreshnessDate(dynamicTodayHtml, { readOn: '2026-12-30' })).toBeNull();

    const evalWait = verifyWatchedBoardPage({
      html: dynamicTodayHtml,
      state: 'CO',
      county: 'Grand County',
      requireCountyMatch: true,
      lastChangeOfOffice: '2026-05-01',
      readOn: '2026-12-30',
    });
    expect(evalWait.verdict).toBe('save_address_and_wait');
    expect(evalWait.allowNames).toBe(false);

    // With a verified content-hash change after lastChangeOfOffice, names ARE allowed.
    const evalChanged = verifyWatchedBoardPage({
      html: dynamicTodayHtml,
      state: 'CO',
      county: 'Grand County',
      requireCountyMatch: true,
      lastChangeOfOffice: '2026-05-01',
      readOn: '2026-12-30',
      storedPage: {
        url: 'https://sample-district.example.test/board',
        html: dynamicTodayHtml,
        checkedAt: '2026-12-30T10:00:00Z',
        contentSha256: 'a'.repeat(64),
        priorContentSha256: 'b'.repeat(64),
        priorCapturedAt: '2026-04-15T10:00:00Z',
        lastChangedAt: '2026-05-12T10:00:00Z',
      },
    });
    expect(evalChanged.verdict).toBe('accept_names');
    expect(evalChanged.allowNames).toBe(true);
    expect(evalChanged.dateSource).toBe('content_hash_change');
  });

  it('rejects same-name township pages from the wrong county', () => {
    const wrongCountyHtml = `
      <html>
        <body>
          <h1>Franklin Township, York County, Pennsylvania</h1>
          <p>Updated: February 1, 2026</p>
        </body>
      </html>
    `;
    expect(pageMentionsCounty(wrongCountyHtml, 'Greene County')).toBe(false);
    const evalWrong = verifyWatchedBoardPage({
      html: wrongCountyHtml,
      state: 'PA',
      county: 'Greene County',
      requireCountyMatch: true,
      lastChangeOfOffice: '2026-01-05',
      readOn: '2026-12-30',
    });
    expect(evalWrong.verdict).toBe('wrong_county');
    expect(evalWrong.allowNames).toBe(false);
    expect(evalWrong.saveAsWatched).toBe(false);
  });

  it('treats HTTP 200 anti-bot challenges and login walls as refusals', () => {
    const challengeHtml = `<html><head><title>Just a moment...</title></head><body>Client Challenge</body></html>`;
    expect(detectBotChallenge(challengeHtml, 200)).toBe(true);
    const refused = verifyWatchedBoardPage({
      html: challengeHtml,
      status: 200,
      state: 'TX',
      county: 'Travis County',
      requireCountyMatch: false,
      lastChangeOfOffice: '2026-01-01',
      readOn: '2026-12-30',
    });
    expect(refused.verdict).toBe('refused');
    expect(refused.allowNames).toBe(false);

    const loginHtml = `<html><body><h1>News</h1><p>Please subscribe to read this article.</p></body></html>`;
    const loginEval = verifyWatchedBoardPage({
      html: loginHtml,
      status: 200,
      state: 'MO',
      county: 'Lafayette County',
      requireCountyMatch: false,
      lastChangeOfOffice: '2026-01-01',
      readOn: '2026-12-30',
    });
    expect(loginEval.verdict).toBe('login_walled');
    expect(loginEval.allowNames).toBe(false);
  });

  it('builds a prioritized free watch queue from data/discovered/single-board-watches.json with new sites first', () => {
    const queue = buildSingleBoardWatchQueue();
    expect(queue.length).toBeGreaterThanOrEqual(450);
    // Priority 1 (new_site) precedes Priority 2 (new_page_on_held_site) precedes Priority 3 (held_address)
    for (let i = 1; i < queue.length; i += 1) {
      const curr = queue[i];
      const prev = queue[i - 1];
      expect(curr).toBeDefined();
      expect(prev).toBeDefined();
      if (curr !== undefined && prev !== undefined) {
        expect(curr.priority).toBeGreaterThanOrEqual(prev.priority);
      }
    }
    expect(queue.every((q) => q.entry.free_recurring)).toBe(true);
    expect(
      queue.every(
        (q) => q.entry.check_verdict !== 'refused' && q.entry.check_verdict !== 'gone_404',
      ),
    ).toBe(true);
  });
});
