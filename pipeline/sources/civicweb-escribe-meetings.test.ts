import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CIVICWEB_ESCRIBE_MEETINGS_KEY,
  CIVICWEB_ESCRIBE_MEETINGS_SOURCE,
  SOURCE_IDS,
  civicWebDocumentUrl,
  civicWebMeetingDocumentsUrl,
  civicWebMeetingsUrl,
  confirmUsPortalClient,
  deriveRecurringMeetingSchedule,
  extractCivicWebMinutesLinks,
  extractGatedMinutesVotes,
  extractMinutesHtmlText,
  isAllowedMeetingPortalUrl,
  parseCivicWebMeetingsJson,
  parseEscribeCalendarHtml,
  readCivicWebEscribeMeetings,
} from './civicweb-escribe-meetings.ts';

function makeStreamingFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  routes: Readonly<
    Record<
      string,
      { readonly status?: number; readonly contentType?: string; readonly body: string }
    >
  >,
): Fetcher {
  const base = fakeFetcher(bucket, {});
  return {
    ...base,
    async stream(req, consume) {
      const hit = routes[req.url];
      if (!hit) {
        return { kind: 'streamed', finalUrl: req.url, status: 404, bytes: 0, aborted: false };
      }
      const status = hit.status ?? 200;
      if (status === 403 || status === 429) {
        return { kind: 'challenge', status };
      }
      const bytes = Buffer.from(hit.body, 'utf8');
      const outcome = await consume(Readable.from([bytes]), {
        status,
        contentType: hit.contentType ?? 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status,
        bytes: bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
}

describe('CivicWeb, Diligent Community, and eScribe meetings/minutes reader (DN-151)', () => {
  it('exports expected source identifiers and builds canonical CivicWeb/Diligent endpoints', () => {
    expect(SOURCE_IDS).toEqual(['civicweb-escribe-meetings']);
    expect(CIVICWEB_ESCRIBE_MEETINGS_SOURCE.key).toBe(CIVICWEB_ESCRIBE_MEETINGS_KEY);
    expect(civicWebMeetingsUrl('https://sample.civicweb.net')).toBe(
      'https://sample.civicweb.net/Services/MeetingsService.svc/meetings',
    );
    expect(civicWebMeetingDocumentsUrl('https://sample.civicweb.net', 4421)).toBe(
      'https://sample.civicweb.net/Services/MeetingsService.svc/meetingDocuments?meetingId=4421',
    );
    expect(civicWebDocumentUrl('https://sample.civicweb.net', 99012)).toBe(
      'https://sample.civicweb.net/document/99012/',
    );
    expect(isAllowedMeetingPortalUrl('https://sample.civicweb.net/document/1/', 'civicweb')).toBe(
      true,
    );
    expect(
      isAllowedMeetingPortalUrl(
        'https://lehigh.community.diligentoneplatform.com/Services/MeetingsService.svc/meetings',
        'diligent_community',
      ),
    ).toBe(true);
    expect(isAllowedMeetingPortalUrl('https://pub-boise.escribemeetings.com/', 'escribe')).toBe(
      true,
    );
    expect(isAllowedMeetingPortalUrl('https://evil.example.test/', 'civicweb')).toBe(false);
  });

  it('rejects Canadian tenants (Warwick ON, Cornwall ON, Chester NS, provinces, postal codes) and confirms U.S. state', () => {
    expect(
      confirmUsPortalClient({
        hostOrOrigin: 'https://warwick.civicweb.net',
        clientSlug: 'warwick',
        expectedState: 'RI',
        locationTexts: ['Township of Warwick, ON N0N 1Z0 Council Chambers'],
      }).country,
    ).toBe('CA');

    expect(
      confirmUsPortalClient({
        hostOrOrigin: 'https://cornwall.escribemeetings.com',
        clientSlug: 'cornwall',
        expectedState: 'NY',
        locationTexts: ['City of Cornwall, Ontario - 100 Example Street'],
      }).country,
    ).toBe('CA');

    expect(
      confirmUsPortalClient({
        hostOrOrigin: 'https://chester.civicweb.net',
        clientSlug: 'chester',
        expectedState: 'PA',
        locationTexts: ['Municipality of the District of Chester, NS B0J 1J0'],
      }).country,
    ).toBe('CA');

    // Bare name with no state/room/location confirmation must remain unknown.
    expect(
      confirmUsPortalClient({
        hostOrOrigin: 'https://chester.civicweb.net',
        clientSlug: 'chester',
        expectedState: null,
        locationTexts: ['Council Chambers'],
      }).country,
    ).toBe('unknown');

    // Explicit U.S. state + ZIP confirms U.S.
    expect(
      confirmUsPortalClient({
        hostOrOrigin: 'https://sample.civicweb.net',
        expectedState: 'ID',
        locationTexts: ['City Hall Chambers, 100 Example Blvd, Boise, ID 83702'],
      }),
    ).toMatchObject({ country: 'US', state: 'ID' });
  });

  it('marks Published: false meetings strictly as planned and follows Minutes attached to the next agenda', () => {
    const rawMeetings = [
      {
        Id: 501,
        Name: 'Regular City Council Meeting',
        StartDate: '2027-02-09T18:00:00',
        Location: 'Council Chambers, Boise, ID 83702',
        Published: false,
      },
      {
        Id: 502,
        Name: 'Regular City Council Meeting',
        StartDate: '2027-02-23T18:00:00',
        Location: 'Council Chambers, Boise, ID 83702',
        Published: false,
      },
      {
        Id: 503,
        Name: 'Regular City Council Meeting',
        StartDate: '2027-03-09T18:00:00',
        Location: 'Council Chambers, Boise, ID 83702',
        Published: false,
      },
      {
        Id: 504,
        Name: 'Regular City Council Meeting',
        StartDate: '2027-03-23T18:00:00',
        Location: 'Council Chambers, Boise, ID 83702',
        Published: false,
      },
      {
        Id: 499,
        Name: 'Regular City Council Meeting',
        StartDate: '2026-12-08T18:00:00',
        Location: 'Council Chambers, Boise, ID 83702',
        Published: true,
      },
    ];

    const parsed = parseCivicWebMeetingsJson(rawMeetings, 'civicweb');
    expect(parsed.filter((m) => m.status === 'planned')).toHaveLength(4);
    expect(parsed.filter((m) => m.status === 'published')).toHaveLength(1);

    const schedule2027 = deriveRecurringMeetingSchedule(parsed, { targetYear: 2027 });
    expect(schedule2027).toEqual({
      year: 2027,
      weekday: 'Tuesday',
      weeks: '2+4',
      hour: '18:00',
      datesUsed: 4,
      shareThatFits: 1,
      includesPlannedDates: true,
    });

    // Minutes of prior meeting attached inside the next meeting's agenda items.
    const meetingDocsPayload = {
      d: [
        {
          Id: 700,
          Name: 'Regular Agenda',
          Children: [
            {
              Id: 88210,
              Name: 'Approval of Minutes of November 24, 2026',
              Url: '/document/88210/',
            },
            {
              Id: 88211,
              Name: 'Meeting Video Recording',
              Url: '/document/88211/',
            },
          ],
        },
      ],
    };
    const minutesLinks = extractCivicWebMinutesLinks(
      meetingDocsPayload,
      'https://sample.civicweb.net',
      '499',
    );
    expect(minutesLinks).toEqual([
      {
        documentId: '88210',
        label: 'Approval of Minutes of November 24, 2026',
        documentUrl: 'https://sample.civicweb.net/document/88210/',
        attachedToMeetingId: '499',
        isAttachedToNextAgenda: true,
      },
    ]);
  });

  it('enforces tally reconciliation, board-size/roster gates, scanned text checks, and blank underscore drops', () => {
    const roster = [
      'Alex Mercer',
      'Jordan Vance',
      'Morgan Ellis',
      'Casey Lin',
      'Taylor Brooks',
    ] as const;

    // Valid named roll call reconciling tally + board size.
    const goodMinutes = [
      'Regular Meeting Minutes of the City Council of Sample City, Idaho — December 8, 2026.',
      'The meeting was called to order at 6:00 PM in Council Chambers with all five members accounted for.',
      'Item 4.1 Resolution 2026-42 approving the municipal water infrastructure budget for fiscal year 2027.',
      'Ayes (3): Alex Mercer, Jordan Vance, Morgan Ellis',
      'Nays (1): Casey Lin',
      'Absent (1): Taylor Brooks',
      'Motion carried 3-1.',
    ].join('\n');

    const ok = extractGatedMinutesVotes(goodMinutes, {
      knownBoardRoster: roster,
      expectedBoardSize: 5,
    });
    expect(ok.status).toBe('ok');
    expect(ok.votes).toHaveLength(1);
    expect(ok.votes[0]).toMatchObject({
      yes: ['Alex Mercer', 'Jordan Vance', 'Morgan Ellis'],
      no: ['Casey Lin'],
      absent: ['Taylor Brooks'],
      totalVoters: 5,
      tallyVerified: true,
      boardSizeMatched: true,
    });

    // Blank underscore form must be dropped.
    const blankMinutes = [
      'Regular Meeting Packet Template — Sample City Council, Idaho — December 2026.',
      'This draft agenda packet contains blank vote placeholders prepared in advance of the public meeting.',
      '',
      'Moved by Commissioner ____, seconded by Commissioner ____.',
      'Ayes: ____ Alex Mercer, Jordan Vance, Morgan Ellis',
      'Nays: ____ Casey Lin, Taylor Brooks',
    ].join('\n');
    const blankRes = extractGatedMinutesVotes(blankMinutes, {
      knownBoardRoster: roster,
      expectedBoardSize: 5,
    });
    expect(blankRes.votes).toHaveLength(0);
    expect(blankRes.droppedBlankForms).toBe(1);

    // Printed tally mismatch (says 4 ayes, lists 3 names) must be rejected.
    const mismatchMinutes = [
      'Regular Meeting Minutes of the City Council of Sample City, Idaho — December 8, 2026.',
      'The meeting was called to order at 6:00 PM in Council Chambers with a quorum present for regular business and public hearings.',
      'Item 5.2 Resolution 2026-49 authorizing the annual capital improvement procurement schedule.',
      'Ayes (4): Alex Mercer, Jordan Vance, Morgan Ellis',
      'Nays (1): Casey Lin',
    ].join('\n');
    const mismatchRes = extractGatedMinutesVotes(mismatchMinutes, {
      knownBoardRoster: roster,
      expectedBoardSize: 5,
    });
    expect(mismatchRes.votes).toHaveLength(0);
    expect(mismatchRes.droppedTallyMismatch).toBe(1);

    // Scanned / under-200-letter PDF text is rejected as scanned_or_empty.
    expect(extractGatedMinutesVotes('Ayes: Alex Mercer, Jordan Vance').status).toBe(
      'scanned_or_empty',
    );
  });

  it('parses eScribe HTML calendars and HTML minutes end-to-end and filters Canadian eScribe sites', async () => {
    const bucket = createMemoryBucket();
    const usOrigin = 'https://pub-sampleus.escribemeetings.com';
    const minutesUrl = `${usOrigin}/Meeting.aspx?Id=11111111-2222-3333-4444-555555555555&Agenda=PostMinutes`;

    const calHtml = `
      <html>
        <head><title>Sample City, Idaho — Public Meetings</title></head>
        <body>
          <div class="MeetingRow">
            <span class="MeetingTitle">City Council Regular Meeting</span>
            <span>January 5, 2027 6:00 PM</span>
            <span class="MeetingLocation">City Hall, Boise, ID 83702</span>
          </div>
          <div class="MeetingRow">
            <span class="MeetingTitle">City Council Regular Meeting</span>
            <span>January 19, 2027 6:00 PM</span>
            <span class="MeetingLocation">City Hall, Boise, ID 83702</span>
          </div>
          <div class="MeetingRow">
            <span class="MeetingTitle">City Council Regular Meeting</span>
            <span>February 2, 2027 6:00 PM</span>
            <span class="MeetingLocation">City Hall, Boise, ID 83702</span>
          </div>
          <div class="MeetingRow">
            <span class="MeetingTitle">City Council Regular Meeting</span>
            <span>February 16, 2027 6:00 PM</span>
            <span class="MeetingLocation">City Hall, Boise, ID 83702</span>
          </div>
          <div class="MeetingRow">
            <span class="MeetingTitle">City Council Regular Meeting</span>
            <span>December 15, 2026 6:00 PM</span>
            <span class="MeetingLocation">City Hall, Boise, ID 83702</span>
            <a href="/Meeting.aspx?Id=11111111-2222-3333-4444-555555555555&Agenda=PostMinutes">Minutes</a>
          </div>
        </body>
      </html>
    `;

    const minutesHtml = `
      <html><body>
        <h1>City Council Regular Meeting Minutes — December 15, 2026</h1>
        <p>The City Council convened in regular session at 6:00 PM at City Hall in Boise, Idaho to consider Ordinance 2026-19 regarding transit improvements.</p>
        <p>Yeas (4): Alex Mercer, Jordan Vance, Morgan Ellis, Casey Lin</p>
        <p>Nays (1): Taylor Brooks</p>
        <p>Email clerk@example.test or call 000-555-0199 for records.</p>
      </body></html>
    `;

    const caOrigin = 'https://pub-cornwall.escribemeetings.com';
    const caCalHtml = `
      <html><head><title>City of Cornwall, Ontario</title></head>
      <body><div class="MeetingRow"><span>Regular Council</span><span>January 11, 2027 7:00 PM</span><span class="MeetingLocation">Cornwall, ON K6H 4Z9</span></div></body></html>
    `;

    const parsedCal = parseEscribeCalendarHtml(calHtml, usOrigin);
    expect(parsedCal.meetings).toHaveLength(5);
    expect(extractMinutesHtmlText(minutesHtml)).not.toContain('clerk@example.test');

    const fetcher = makeStreamingFetcher(bucket, {
      [usOrigin]: { body: calHtml },
      [minutesUrl]: { body: minutesHtml },
      [caOrigin]: { body: caCalHtml },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });

    const reports = await readCivicWebEscribeMeetings(ctx, [
      {
        platform: 'escribe',
        origin: usOrigin,
        state: 'ID',
        bodyName: 'Sample City Council',
        knownBoardRoster: [
          'Alex Mercer',
          'Jordan Vance',
          'Morgan Ellis',
          'Casey Lin',
          'Taylor Brooks',
        ],
        targetYear: 2027,
      },
      {
        platform: 'escribe',
        origin: caOrigin,
        clientSlug: 'cornwall',
        state: 'NY',
        bodyName: 'Cornwall Council',
        targetYear: 2027,
      },
    ]);

    expect(reports).toHaveLength(2);
    expect(reports[0]?.countryDecision).toMatchObject({ country: 'US', state: 'ID' });
    expect(reports[0]?.schedule).toMatchObject({
      year: 2027,
      weekday: 'Tuesday',
      weeks: '1+3',
      hour: '18:00',
    });
    expect(reports[0]?.votes).toHaveLength(1);
    expect(reports[0]?.votes[0]?.yes).toEqual([
      'Alex Mercer',
      'Jordan Vance',
      'Morgan Ellis',
      'Casey Lin',
    ]);
    expect(reports[0]?.votes[0]?.no).toEqual(['Taylor Brooks']);

    // Canadian eScribe tenant is strictly rejected and produces zero schedule/votes.
    expect(reports[1]?.countryDecision.country).toBe('CA');
    expect(reports[1]?.schedule).toBeNull();
    expect(reports[1]?.votes).toEqual([]);
  });

  it('walks Diligent Community JSON meetings -> next agenda Minutes -> /document/<id>/ end-to-end', async () => {
    const bucket = createMemoryBucket();
    const origin = 'https://sample.community.diligentoneplatform.com';
    const meetingsUrl = civicWebMeetingsUrl(origin);
    const docsUrl = civicWebMeetingDocumentsUrl(origin, 902);
    const docUrl = civicWebDocumentUrl(origin, 77401);

    const fetcher = makeStreamingFetcher(bucket, {
      [meetingsUrl]: {
        contentType: 'application/json',
        body: JSON.stringify([
          {
            Id: 902,
            Name: 'Board of Commissioners Regular Meeting',
            StartDate: '2026-12-09T19:00:00',
            Location: 'County Government Center, Allentown, PA 18101',
            Published: true,
          },
          {
            Id: 910,
            Name: 'Board of Commissioners Regular Meeting',
            StartDate: '2027-02-10T19:00:00',
            Location: 'County Government Center, Allentown, PA 18101',
            Published: false,
          },
          {
            Id: 911,
            Name: 'Board of Commissioners Regular Meeting',
            StartDate: '2027-02-24T19:00:00',
            Location: 'County Government Center, Allentown, PA 18101',
            Published: false,
          },
          {
            Id: 912,
            Name: 'Board of Commissioners Regular Meeting',
            StartDate: '2027-03-10T19:00:00',
            Location: 'County Government Center, Allentown, PA 18101',
            Published: false,
          },
          {
            Id: 913,
            Name: 'Board of Commissioners Regular Meeting',
            StartDate: '2027-03-24T19:00:00',
            Location: 'County Government Center, Allentown, PA 18101',
            Published: false,
          },
        ]),
      },
      [docsUrl]: {
        contentType: 'application/json',
        body: JSON.stringify({
          d: [
            {
              Id: 77401,
              Name: 'Approval of Minutes of November 25, 2026',
              Url: '/document/77401/',
            },
          ],
        }),
      },
      [docUrl]: {
        contentType: 'application/pdf',
        body: '%PDF-1.7 mock bytes',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });

    const reports = await readCivicWebEscribeMeetings(
      ctx,
      [
        {
          platform: 'diligent_community',
          origin,
          state: 'PA',
          bodyName: 'Sample County Board of Commissioners',
          knownBoardRoster: ['Alex Mercer', 'Jordan Vance', 'Morgan Ellis', 'Casey Lin'],
          targetYear: 2027,
        },
      ],
      {
        extractPdfText: () =>
          Promise.resolve(
            [
              'Sample County Board of Commissioners Regular Meeting Minutes — November 25, 2026.',
              'The Board convened in public session at 7:00 PM in Allentown, Pennsylvania to review and vote on Ordinance 2026-11 authorizing the annual public works budget.',
              'Following public comment and discussion by the full board, the chair called the roll on adoption.',
              'Ayes (3): Alex Mercer, Jordan Vance, Morgan Ellis',
              'Nays (1): Casey Lin',
            ].join('\n'),
          ),
      },
    );

    expect(reports[0]?.plannedMeetingsCount).toBe(4);
    expect(reports[0]?.publishedMeetingsCount).toBe(1);
    expect(reports[0]?.schedule).toMatchObject({
      year: 2027,
      weekday: 'Wednesday',
      weeks: '2+4',
      hour: '19:00',
      includesPlannedDates: true,
    });
    expect(reports[0]?.votes).toHaveLength(1);
    expect(reports[0]?.votes[0]?.documentUrl).toBe(docUrl);
  });
});
