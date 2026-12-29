import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  RI_FOSTER_CANVASSERS,
  RI_FOSTER_CANVASSERS_MEETING_URL,
  SOURCE_IDS,
  extractRiOpenMeetingsMinutesUrl,
  parseRiFosterCanvassersMinutesText,
  readRiFosterCanvassers,
} from './ri-foster-canvassers.ts';

const SAMPLE_MEETING_HTML = `
<html><body>
  <a href="javascript:DownloadMeetingFiles('\\\\Minutes\\\\4327\\\\2026\\\\573475.pdf');">Minutes</a>
</body></html>
`;

const SAMPLE_MINUTES_TEXT = `
FOSTER BOARD OF CANVASSERS
MEETING MINUTES
123 Main St, Foster, RI
Monday, November 23, 2026, 12:00 P.M.
V. Verify Local Election Write in Results
Board of Election had 5 write-in votes to review
• Casey Monroe – 1 write-in vote
• Pat Avery – 3 write-in votes
Vote to dismiss Casey Monroe and Pat Avery write-in ballot counts.
• Final Write-in Ballot counts including Mail in numbers provided by Board of elections:
Alex Rivera – Total ballot Count 958 (includes 25 Mail-in ballots)
Jordan Patino – Total ballot count 958 (includes 26 Mail-in ballots)
Morgan Quinn – Total ballot count 932 (includes 25 Mail-in ballots)
Motion to accept and approved. Motion passed 3-0
All Write In Ballot counts were provided to the Board of Elections.
Alex Rivera – 933 ballots + 25 Mail-in ballots = Total 958
Jordan Patino – 932 ballots + 26 Mail-in ballots = Total 958
Morgan Quinn – 907 ballots + 25 Mail-in ballots – Total ballot 932
`;

describe('ri-foster-canvassers', () => {
  it('exposes source metadata and discovers the Open Meetings minutes PDF URL', () => {
    expect(SOURCE_IDS).toEqual(['ri-foster-canvassers']);
    expect(RI_FOSTER_CANVASSERS.hosts).toEqual(['opengov.sos.ri.gov']);
    expect(extractRiOpenMeetingsMinutesUrl(SAMPLE_MEETING_HTML)).toBe(
      'https://opengov.sos.ri.gov/Common/DownloadMeetingFiles?FilePath=%5CMinutes%5C4327%5C2026%5C573475.pdf',
    );
    expect(extractRiOpenMeetingsMinutesUrl('<html><body>No minutes yet</body></html>')).toBeNull();
  });

  it('extracts certified write-in winners and ignores dismissed small write-in review rows', () => {
    const parsed = parseRiFosterCanvassersMinutesText(SAMPLE_MINUTES_TEXT, {
      sourceUrl:
        'https://opengov.sos.ri.gov/Common/DownloadMeetingFiles?FilePath=%5CMinutes%5C4327%5C2026%5C573475.pdf',
      readOn: '2026-12-29',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.bodyName,
        r.selection,
        r.holder?.full,
        r.quote,
      ]),
    ).toEqual([
      [
        'Foster',
        'Town Council member',
        'Town Council',
        'elected',
        'Alex Rivera',
        'Alex Rivera – Total ballot count 958',
      ],
      [
        'Foster',
        'Town Council member',
        'Town Council',
        'elected',
        'Jordan Patino',
        'Jordan Patino – Total ballot count 958',
      ],
      [
        'Foster',
        'Town Council member',
        'Town Council',
        'elected',
        'Morgan Quinn',
        'Morgan Quinn – Total ballot count 932',
      ],
    ]);
  });

  it('fetches the meeting page and minutes PDF end-to-end', async () => {
    const pdfUrl =
      'https://opengov.sos.ri.gov/Common/DownloadMeetingFiles?FilePath=%5CMinutes%5C4327%5C2026%5C573475.pdf';
    const { ctx } = scriptedRun((url) => {
      if (url === RI_FOSTER_CANVASSERS_MEETING_URL) {
        return {
          kind: 'body',
          body: new TextEncoder().encode(SAMPLE_MEETING_HTML),
          contentType: 'text/html; charset=utf-8',
        };
      }
      if (url === pdfUrl) {
        return {
          kind: 'body',
          body: new TextEncoder().encode('%PDF-1.4 synthetic'),
          contentType: 'application/pdf',
        };
      }
      return undefined;
    });
    const res = await readRiFosterCanvassers(ctx, {
      pdfText: () => Promise.resolve(SAMPLE_MINUTES_TEXT),
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => r.holder?.full)).toEqual([
      'Alex Rivera',
      'Jordan Patino',
      'Morgan Quinn',
    ]);
    expect(res.counts.documents).toBe(2);
    expect(res.counts.droppedContact).toBe(0);
  });
});
