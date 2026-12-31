import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import {
  RI_OPEN_MEETINGS_MIN_FEED_COUNT,
  RI_OPEN_MEETINGS_RSS_URL,
  evaluateRiOpenMeetingsAlarm,
  extractRiMeetingNoticeLinks,
  parseRiOpenMeetingsRss,
  workingDaysBetween,
} from './adapter.ts';

function buildSyntheticFeed(items: readonly string[]): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0">
  <channel>
    <title>Rhode Island Open Meetings</title>
    <link>${RI_OPEN_MEETINGS_RSS_URL}</link>
    ${items.join('\n    ')}
  </channel>
</rss>`;
}

describe('Rhode Island Open Meetings RSS reader', () => {
  it('parses a 475-meeting synthetic statewide feed and flags special-election board of canvassers meetings', () => {
    const items: string[] = [];
    for (let i = 0; i < 473; i += 1) {
      const id = 1_097_000 + i;
      items.push(`<item>
        <title>Riverdale Town Planning Board - Regular Meeting ${String(i + 1)}</title>
        <link>https://opengov.sos.ri.gov/OpenMeetingsPublic/MeetingInformation?MeetingID=${String(id)}</link>
        <guid>https://opengov.sos.ri.gov/OpenMeetingsPublic/MeetingInformation?MeetingID=${String(id)}</guid>
        <description>Meeting Date: 01/12/2027 6:00 PM. Filed on 12/29/2026 10:15 AM.</description>
      </item>`);
    }
    items.push(`<item>
      <title>Oakridge Board of Canvassers - Special Meeting</title>
      <link>https://opengov.sos.ri.gov/OpenMeetingsPublic/MeetingInformation?MeetingID=1097536</link>
      <guid>https://opengov.sos.ri.gov/OpenMeetingsPublic/MeetingInformation?MeetingID=1097536</guid>
      <description>Meeting Date: 01/05/2027 9:30 AM. Agenda: Request for a Special Election to fill the vacancy in the Office of Mayor. Filed on 12/29/2026 2:10 PM.</description>
    </item>`);
    items.push(`<item>
      <title>Cedar Creek Fire District - Annual District Meeting</title>
      <link>https://opengov.sos.ri.gov/OpenMeetingsPublic/MeetingInformation?MeetingID=1097540</link>
      <guid>https://opengov.sos.ri.gov/OpenMeetingsPublic/MeetingInformation?MeetingID=1097540</guid>
      <description>Meeting Date: 04/05/2027 7:00 PM. Annual meeting for election of warden and moderator; nomination papers due. Filed on 12/29/2026 4:05 PM.</description>
    </item>`);

    const parsed = parseRiOpenMeetingsRss(buildSyntheticFeed(items), {
      lastSeenMeetingId: 1_097_472,
    });

    expect(parsed.totalMeetings).toBe(475);
    expect(parsed.highestMeetingId).toBe(1_097_540);
    expect(parsed.newMeetings.map((m) => m.meetingId)).toEqual([1_097_536, 1_097_540]);
    expect(parsed.specialVoteSignals).toHaveLength(2);

    const mayorMeeting = parsed.specialVoteSignals.find((m) => m.meetingId === 1_097_536);
    expect(mayorMeeting).toMatchObject({
      publicBody: 'Oakridge Board of Canvassers',
      meetingDate: '2027-01-05',
      meetingTime: '09:30',
      filedAt: '2026-12-29 14:10',
      isBoardOfCanvassers: true,
      isWatchedBody: true,
      isSpecialVoteSignal: true,
    });
    expect(mayorMeeting?.matchedKeywords).toEqual(['special election', 'vacancy']);

    const fireMeeting = parsed.specialVoteSignals.find((m) => m.meetingId === 1_097_540);
    expect(fireMeeting?.matchedKeywords).toEqual([
      'nomination papers',
      'warden',
      'annual meeting',
      'moderator',
    ]);
  });

  it('extracts DownloadMeetingFiles notice links strictly on opengov.sos.ri.gov and marks PDFs for OCR', () => {
    const html = `
      <div>
        <a href="javascript:DownloadMeetingFiles('\\Notices\\2027\\1097536-agenda.pdf')">Notice PDF</a>
        <a href="/OpenMeetingsPublic/Notices/2027/1097536-minutes.pdf">Minutes</a>
        <a href="https://offsite.example.test/evil.pdf">Offsite PDF</a>
      </div>
    `;
    const links = extractRiMeetingNoticeLinks(html);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({
      filePath: 'Notices/2027/1097536-agenda.pdf',
      likelyScanNeedsOcr: true,
    });
    expect(links[0]?.url.startsWith('https://opengov.sos.ri.gov/')).toBe(true);
    expect(links[1]?.url).toBe(
      'https://opengov.sos.ri.gov/OpenMeetingsPublic/Notices/2027/1097536-minutes.pdf',
    );
  });

  it('raises alarms when feed drops below 200 meetings or stalls for 2+ working days', () => {
    expect(RI_OPEN_MEETINGS_MIN_FEED_COUNT).toBe(200);
    expect(workingDaysBetween('2026-12-29', '2026-12-31')).toBe(2);
    expect(workingDaysBetween('2027-01-01', '2027-01-04')).toBe(1); // skips Sat/Sun

    const healthy = evaluateRiOpenMeetingsAlarm({
      totalMeetings: 475,
      newMeetingsCount: 12,
      lastNewIdObservedOn: '2026-12-30',
      today: '2026-12-30',
    });
    expect(healthy).toEqual([]);

    const lowAndStale = evaluateRiOpenMeetingsAlarm({
      totalMeetings: 140,
      newMeetingsCount: 0,
      lastNewIdObservedOn: '2026-12-28',
      today: '2026-12-30',
    });
    expect(lowAndStale.map((a) => a.kind)).toEqual([
      'below_minimum_meetings',
      'no_new_meeting_ids',
    ]);
  });

  it('strips personal contact information from RSS items in memory', () => {
    const xml = buildSyntheticFeed([
      `<item>
        <title>Mapleton Board of Canvassers - Special Election Notice</title>
        <link>https://opengov.sos.ri.gov/OpenMeetingsPublic/MeetingInformation?MeetingID=1098001</link>
        <description>Contact clerk@example.test or (401) 555-0199 at 123 Oak Street for declaration of candidacy. Filed on 12/30/2026 9:00 AM.</description>
      </item>`,
    ]);
    const parsed = parseRiOpenMeetingsRss(xml);
    expect(parsed.strippedPiiCount).toBeGreaterThan(0);
    expect(parsed.meetings[0]?.summary).not.toContain('clerk@example.test');
    expect(parsed.meetings[0]?.summary).not.toContain('555-0199');
    expect(parsed.meetings[0]?.summary).not.toContain('123 Oak Street');
    expectNoPersonalData([
      {
        name: 'Alex Fixture',
        first_name: 'Alex',
        middle_name: null,
        last_name: 'Fixture',
        suffix: null,
        office_text: parsed.meetings[0]?.publicBody ?? 'Board of Canvassers',
        district_text: null,
        jurisdiction_text: 'Mapleton',
        party: null,
        filed_on: '2026-12-30',
        status: 'filed',
        election_date: '2027-02-23',
        source_url: parsed.meetings[0]?.meetingUrl ?? RI_OPEN_MEETINGS_RSS_URL,
      },
    ]);
  });
});
