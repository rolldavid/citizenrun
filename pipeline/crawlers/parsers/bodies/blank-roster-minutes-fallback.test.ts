import { describe, expect, it } from 'vitest';
import { directoryPath } from '../../../lib/body-paths.ts';
import { isBoardSitemapPath } from '../../../ops/collection/site-vendor.ts';
import { classifyPage } from '../../../crawl/bodies-discover.ts';
import { scriptedRun } from '../../../sources/dataset.fixtures.ts';
import {
  MUNICIPAL_GOVERNANCE_SLUG_VARIANTS,
  buildMinutesFallbackProbeUrls,
  extractMeetingDate,
  extractMeetingLinksFromMinutesIndex,
  extractMinutesRollCallOfficials,
  isBlankRosterPage,
  parseTribeEventsResponse,
  parseWpMediaPdfResponse,
  probeBlankRosterMinutesFallback,
  subtractMonthsIso,
} from './blank-roster-minutes-fallback.ts';

describe('Nationwide blank-board minutes & WordPress past-event fallback', () => {
  it('recognizes singular and plural municipal governance URL variants across sitemap, path, and page classifiers', () => {
    expect(MUNICIPAL_GOVERNANCE_SLUG_VARIANTS).toEqual([
      '/board-of-alderman',
      '/board-of-aldermen',
      '/mayor-and-aldermen',
      '/mayor-and-board',
      '/aldermen',
      '/elected-officials',
    ]);

    for (const slug of MUNICIPAL_GOVERNANCE_SLUG_VARIANTS) {
      const url = `https://sampletown.example.gov${slug}/`;
      expect(isBoardSitemapPath(url)).toBe(true);
      expect(directoryPath(url)).toBe(true);
      const classified = classifyPage({ anchor: '', title: null, url }, 'city');
      expect(classified).not.toBeNull();
      expect(['home', 'members']).toContain(classified?.role);
    }
  });

  it('detects blank municipal roster pages and builds past-date WordPress tribe events + PDF probes', () => {
    const blankHtml = `
      <html><head><title>Board of Alderman – City of Sampleton</title></head>
      <body><main><h1>Board of Aldermen</h1><p>Meetings are held the first Monday of each month.</p></main></body></html>
    `;
    const populatedHtml = `
      <html><body><main>
        <h1>Board of Aldermen</h1>
        <table>
          <thead><tr><th>Name</th><th>Title</th></tr></thead>
          <tbody>
            <tr><td>Clara Bennett</td><td>Mayor</td></tr>
            <tr><td>David Morales</td><td>Alderman, Ward 1</td></tr>
          </tbody>
        </table>
      </main></body></html>
    `;

    expect(isBlankRosterPage(blankHtml, 'https://sampleton.example.gov/board-of-alderman/')).toBe(
      true,
    );
    expect(
      isBlankRosterPage(populatedHtml, 'https://sampleton.example.gov/board-of-alderman/'),
    ).toBe(false);

    expect(subtractMonthsIso('2026-12-30', 18)).toBe('2025-06-30');

    const plan = buildMinutesFallbackProbeUrls(
      'https://sampleton.example.gov/board-of-alderman/',
      '2026-12-30',
      '<nav><a href="/agendas-minutes/">Agendas & Minutes</a></nav>',
    );
    expect(plan.startDate).toBe('2025-06-30');
    expect(plan.minutesIndexUrls).toContain('https://sampleton.example.gov/agendas-minutes/');
    expect(plan.tribeEventsUrl).toBe(
      'https://sampleton.example.gov/wp-json/tribe/events/v1/events?start_date=2025-06-30&per_page=10',
    );
    expect(plan.wpMediaPdfUrl).toBe(
      'https://sampleton.example.gov/wp-json/wp/v2/media?mime_type=application/pdf&per_page=10',
    );
  });

  it('parses WordPress tribe past events, wp/v2/media PDFs, and /agendas-minutes/ links with date freshness and non-meeting PDF exclusions', () => {
    expect(extractMeetingDate('11-3-2025 Meeting Notice')).toBe('2025-11-03');
    expect(extractMeetingDate('/event/1-6-26-meeting-agenda/')).toBe('2026-01-06');

    const tribeJson = JSON.stringify({
      events: [
        {
          start_date: '2023-03-06 19:00:00',
          title: '3-6-2023 Board of Aldermen Meeting',
          url: 'https://sampleton.example.gov/event/3-6-2023-meeting/',
          description: '',
        },
        {
          start_date: '2026-10-05 19:00:00',
          title: '10-5-2026 Board of Aldermen Meeting Minutes',
          url: 'https://sampleton.example.gov/event/10-5-2026-meeting-minutes/',
          description:
            '<p>Minutes attached: <a href="/wp-content/uploads/2026/10/aldermen-minutes-10-5-2026.pdf">PDF</a></p>',
        },
        {
          start_date: '2026-09-07 19:00:00',
          title: '9-7-2026 Off-Site Link',
          url: 'https://evil.example.test/event/9-7-2026/',
          description: '',
        },
      ],
    });

    const tribeCandidates = parseTribeEventsResponse(tribeJson, 'https://sampleton.example.gov/', {
      today: '2026-12-30',
    });
    expect(tribeCandidates.map((c) => [c.url, c.meetingDate, c.isPdf])).toEqual([
      [
        'https://sampleton.example.gov/wp-content/uploads/2026/10/aldermen-minutes-10-5-2026.pdf',
        '2026-10-05',
        true,
      ],
      ['https://sampleton.example.gov/event/10-5-2026-meeting-minutes/', '2026-10-05', false],
    ]);

    const mediaJson = JSON.stringify([
      {
        date: '2026-12-15T11:24:52',
        title: { rendered: 'Fee Schedule 2026' },
        source_url: 'https://sampleton.example.gov/wp-content/uploads/2026/12/Fees.pdf',
      },
      {
        date: '2026-11-10T10:00:00',
        title: { rendered: 'November 3, 2026 Council Minutes' },
        source_url:
          'https://sampleton.example.gov/wp-content/uploads/2026/11/council-minutes-11-3-2026.pdf',
      },
    ]);
    const mediaCandidates = parseWpMediaPdfResponse(mediaJson, 'https://sampleton.example.gov/', {
      today: '2026-12-30',
    });
    expect(mediaCandidates).toHaveLength(1);
    expect(mediaCandidates[0]?.url).toBe(
      'https://sampleton.example.gov/wp-content/uploads/2026/11/council-minutes-11-3-2026.pdf',
    );

    const indexHtml = `
      <html><body>
        <a href="/event/meeting-notice-11-3-2026/">11-3-2026 Meeting Notice</a>
        <a href="/event/meeting-notice-8-13-2026/">8-13-2026 Meeting Notice</a>
        <a href="/event/meeting-notice-1-6-2022/">1-6-2022 Meeting Notice</a>
        <a href="/agendas-minutes/paged-2/2/">Next</a>
      </body></html>
    `;
    const indexLinks = extractMeetingLinksFromMinutesIndex(
      indexHtml,
      'https://sampleton.example.gov/agendas-minutes/',
      { today: '2026-12-30' },
    );
    expect(indexLinks.map((c) => [c.url, c.meetingDate])).toEqual([
      ['https://sampleton.example.gov/event/meeting-notice-11-3-2026/', '2026-11-03'],
      ['https://sampleton.example.gov/event/meeting-notice-8-13-2026/', '2026-08-13'],
    ]);
  });

  it('extracts sitting Mayor and Aldermen from roll-call and call-to-order lines while enforcing freshness, PII, staff, and non-person guards', () => {
    const minutesText = [
      'CITY OF SAMPLETON, MISSOURI',
      'BOARD OF ALDERMEN REGULAR MEETING MINUTES',
      'November 3, 2026',
      'Mayor Eleanor Vance called the regular meeting of the Board of Aldermen to order at 7:00 p.m.',
      'Present: Mayor Eleanor Vance, Aldermen Marcus Chen, Lydia Brooks, Nathan Cole, and Tessa Ramirez.',
      'Also Present: City Clerk Brenda Sutton, City Administrator Paul Grant, City Attorney Alan Price.',
      'Guests: Regular Session, Quorum Present, Vacant Seat.',
      'Contact clerk@sampleton.example.gov or (573) 555-0144 at 101 Main St.',
    ].join('\n');

    const fresh = extractMinutesRollCallOfficials(minutesText, {
      today: '2026-12-30',
      lastElectionDate: '2026-04-07',
    });
    expect(fresh.rejectedReason).toBeNull();
    expect(fresh.meetingDate).toBe('2026-11-03');
    expect(fresh.officials.map((o) => [o.role, o.title, o.name.full])).toEqual([
      ['mayor', 'Mayor', 'Eleanor Vance'],
      ['member', 'Alderperson', 'Marcus Chen'],
      ['member', 'Alderperson', 'Lydia Brooks'],
      ['member', 'Alderperson', 'Nathan Cole'],
      ['member', 'Alderperson', 'Tessa Ramirez'],
    ]);
    expect(fresh.members.every((m) => m.family === 'minutes_rollcall')).toBe(true);

    const serialized = JSON.stringify(fresh.officials);
    expect(serialized).not.toContain('Brenda Sutton');
    expect(serialized).not.toContain('Paul Grant');
    expect(serialized).not.toContain('Alan Price');
    expect(serialized).not.toContain('Regular Session');
    expect(serialized).not.toContain('573');
    expect(serialized).not.toContain('clerk@sampleton');

    // Pre-election minutes are strictly rejected as stale.
    const preElection = extractMinutesRollCallOfficials(
      minutesText.replace('November 3, 2026', 'February 2, 2026'),
      {
        today: '2026-12-30',
        lastElectionDate: '2026-04-07',
      },
    );
    expect(preElection.officials).toHaveLength(0);
    expect(preElection.rejectedReason).toBe('stale');

    // Undated minutes are strictly rejected.
    const undated = extractMinutesRollCallOfficials(
      'Mayor Eleanor Vance called the meeting to order.\nPresent: Aldermen Marcus Chen, Lydia Brooks.',
      { today: '2026-12-30' },
    );
    expect(undated.officials).toHaveLength(0);
    expect(undated.rejectedReason).toBe('undated');
  });

  it('runs end-to-end blank-roster fallback via WordPress past-events endpoint to recover sitting Mayor and Aldermen', async () => {
    const blankRosterHtml = `
      <html><head><title>Board of Alderman - City of Sampleton</title></head>
      <body><main><h1>Board of Aldermen</h1></main></body></html>
    `;
    const homeHtml = `
      <html><body>
        <nav>
          <a href="/board-of-alderman/">Board of Alderman</a>
          <a href="/agendas-minutes/">Agendas & Minutes</a>
        </nav>
      </body></html>
    `;
    const tribeUrl =
      'https://sampleton.example.gov/wp-json/tribe/events/v1/events?start_date=2025-06-30&per_page=10';
    const eventUrl = 'https://sampleton.example.gov/event/11-3-2026-meeting-minutes/';

    const { ctx } = scriptedRun((url) => {
      if (url === tribeUrl) {
        return {
          kind: 'body',
          contentType: 'application/json',
          body: JSON.stringify({
            events: [
              {
                start_date: '2026-11-03 19:00:00',
                title: '11-3-2026 Board of Aldermen Meeting Minutes',
                url: eventUrl,
                description: '',
              },
            ],
          }),
        };
      }
      if (url === 'https://sampleton.example.gov/agendas-minutes/') {
        return { kind: 'body', contentType: 'text/html', body: '<html><body></body></html>' };
      }
      if (url === eventUrl) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: `
            <html><body><main>
              <h1>11-3-2026 Board of Aldermen Meeting Minutes</h1>
              <p>November 3, 2026</p>
              <p>Mayor Eleanor Vance called the meeting to order at 7:00 p.m.</p>
              <p>Present: Mayor Eleanor Vance, Aldermen Marcus Chen, Lydia Brooks, Nathan Cole, and Tessa Ramirez.</p>
              <p>Also Present: City Clerk Brenda Sutton.</p>
            </main></body></html>
          `,
        };
      }
      return undefined;
    }, new Date('2026-12-30T12:00:00Z'));

    const res = await probeBlankRosterMinutesFallback(ctx, 'MO', {
      rosterUrl: 'https://sampleton.example.gov/board-of-alderman/',
      rosterHtml: blankRosterHtml,
      homeHtml,
      today: '2026-12-30',
      lastElectionDate: '2026-04-07',
    });

    expect(res.triggered).toBe(true);
    expect(res.probeUrls).toContain(tribeUrl);
    expect(res.meetingDate).toBe('2026-11-03');
    expect(res.meetingSourceUrl).toBe(eventUrl);
    expect(res.officials.map((o) => o.name.full)).toEqual([
      'Eleanor Vance',
      'Marcus Chen',
      'Lydia Brooks',
      'Nathan Cole',
      'Tessa Ramirez',
    ]);
    expect(res.members).toHaveLength(5);
  });
});
