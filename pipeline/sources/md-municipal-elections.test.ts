import { describe, expect, it } from 'vitest';
import {
  MD_MUNICIPAL_ELECTIONS_URL,
  checkMdVotingFileOverdue,
  classifyMdPortalFilename,
  daysPastFilingClose,
  diffMdMunicipalSnapshots,
  parseMdMunicipalIndexHtml,
  parseMdMunicipalNoticeText,
  parseMdVotingPdfText,
  stripMdClerkContacts,
} from './md-municipal-elections.ts';

describe('md-municipal-elections (DN-50)', () => {
  it('parses index HTML, classifies notices vs *Voting.pdf, and diffs snapshots by filename', () => {
    const html = `
      <html><body>
        <ul>
          <li><a href="Betterton2027Notice.pdf">Betterton Notice</a></li>
          <li><a href="Betterton2027Voting.pdf">Betterton Voting</a></li>
          <li><a href="Chestertown2027ElectionNotice.pdf">Chestertown Notice</a></li>
          <li><a href="/elections/municipal/2027/RockHall2027Voting.pdf">Rock Hall Voting</a></li>
          <li><a href="instructions.html">Ignore HTML</a></li>
        </ul>
      </body></html>
    `;
    const entries = parseMdMunicipalIndexHtml(html, MD_MUNICIPAL_ELECTIONS_URL);
    expect(entries.map((e) => [e.filename, e.kind, e.townKey])).toEqual([
      ['Betterton2027Notice.pdf', 'notice', 'betterton'],
      ['Betterton2027Voting.pdf', 'voting', 'betterton'],
      ['Chestertown2027ElectionNotice.pdf', 'notice', 'chestertown'],
      ['RockHall2027Voting.pdf', 'voting', 'rock hall'],
    ]);

    expect(classifyMdPortalFilename('Betterton2027Voting.pdf')).toBe('voting');
    expect(classifyMdPortalFilename('Chestertown2027ElectionNotice.pdf')).toBe('notice');

    const diff = diffMdMunicipalSnapshots(
      ['Betterton2027Notice.pdf', 'OldTown2027Notice.pdf'],
      entries,
    );
    expect(diff.addedNotices.map((e) => e.filename)).toEqual(['Chestertown2027ElectionNotice.pdf']);
    expect(diff.addedVotingPdfs.map((e) => e.filename)).toEqual([
      'Betterton2027Voting.pdf',
      'RockHall2027Voting.pdf',
    ]);
    expect(diff.removedFilenames).toEqual(['OldTown2027Notice.pdf']);
  });

  it('extracts vote day & filing close day from notices and strictly drops clerk name, phone, email, and street address', () => {
    const noticeText = `
      TOWN OF BETTERTON MUNICIPAL ELECTION NOTICE
      Election Date: May 4, 2027
      Filing Opens: February 1, 2027
      Filing Deadline: March 15, 2027
      Offices Up:
      Mayor
      Council Member
      Town Clerk: Casey Example
      Telephone: (410) 555-0142
      Email: clerk@example.com
      Mailing Address: 123 Main Street, Exampleton, MD 00000
    `;
    const stripped = stripMdClerkContacts(noticeText);
    expect(stripped).not.toMatch(/Casey|555-0142|clerk@|123 Main/u);

    const parsed = parseMdMunicipalNoticeText(noticeText, {
      townName: 'Betterton',
      sourceUrl: 'https://elections.maryland.gov/elections/municipal/2027/Betterton2027Notice.pdf',
    });
    expect(parsed.electionDate).toBe('2027-05-04');
    expect(parsed.filingOpenDate).toBe('2027-02-01');
    expect(parsed.filingCloseDate).toBe('2027-03-15');
    expect(parsed.officesUp).toEqual(['Mayor', 'Council Member']);
  });

  it('extracts offices and candidates from *Voting.pdf while dropping all clerk contact details', () => {
    const votingText = `
      Town of Betterton — Municipal Election May 4, 2027
      For more information contact Town Clerk Morgan Placeholder at 410-555-0199 or clerk@example.org
      Office Address: 123 Main Street, Exampleton, MD 00000

      Mayor
      Vote for 1
      Alex Sample (Incumbent)
      Jordan Example

      Council Member
      Vote for not more than 3
      Taylor Test
      Riley Demo
      Robin Specimen
      Write-in
    `;
    const parsed = parseMdVotingPdfText(votingText, {
      townName: 'Betterton',
      sourceUrl: 'https://elections.maryland.gov/elections/municipal/2027/Betterton2027Voting.pdf',
    });
    expect(parsed.electionDate).toBe('2027-05-04');
    expect(parsed.candidates).toEqual([
      {
        townName: 'Betterton',
        townKey: 'betterton',
        officeTitle: 'Mayor',
        seatCount: 1,
        candidateName: 'Alex Sample',
        electionDate: '2027-05-04',
        sourceUrl:
          'https://elections.maryland.gov/elections/municipal/2027/Betterton2027Voting.pdf',
      },
      {
        townName: 'Betterton',
        townKey: 'betterton',
        officeTitle: 'Mayor',
        seatCount: 1,
        candidateName: 'Jordan Example',
        electionDate: '2027-05-04',
        sourceUrl:
          'https://elections.maryland.gov/elections/municipal/2027/Betterton2027Voting.pdf',
      },
      {
        townName: 'Betterton',
        townKey: 'betterton',
        officeTitle: 'Council Member',
        seatCount: 3,
        candidateName: 'Taylor Test',
        electionDate: '2027-05-04',
        sourceUrl:
          'https://elections.maryland.gov/elections/municipal/2027/Betterton2027Voting.pdf',
      },
      {
        townName: 'Betterton',
        townKey: 'betterton',
        officeTitle: 'Council Member',
        seatCount: 3,
        candidateName: 'Riley Demo',
        electionDate: '2027-05-04',
        sourceUrl:
          'https://elections.maryland.gov/elections/municipal/2027/Betterton2027Voting.pdf',
      },
      {
        townName: 'Betterton',
        townKey: 'betterton',
        officeTitle: 'Council Member',
        seatCount: 3,
        candidateName: 'Robin Specimen',
        electionDate: '2027-05-04',
        sourceUrl:
          'https://elections.maryland.gov/elections/municipal/2027/Betterton2027Voting.pdf',
      },
    ]);
    // Clerk contact name must NEVER leak into candidates.
    expect(parsed.candidates.some((c) => c.candidateName.includes('Morgan'))).toBe(false);
  });

  it('alarms when no *Voting.pdf appears within 2 weeks (14 calendar / 10 business days) after filing closes', () => {
    const notice = parseMdMunicipalNoticeText(
      'Election Date: May 4, 2027\nFiling Deadline: March 15, 2027\nMayor',
      {
        townName: 'Chestertown',
        sourceUrl:
          'https://elections.maryland.gov/elections/municipal/2027/Chestertown2027Notice.pdf',
      },
    );
    const noVotingEntries = parseMdMunicipalIndexHtml(
      '<a href="Chestertown2027Notice.pdf">Chestertown Notice</a>',
    );

    // 10 calendar days / 8 business days after March 15 (March 25) -> NOT overdue yet.
    expect(daysPastFilingClose('2027-03-15', '2027-03-25')).toEqual({
      calendarDays: 10,
      businessDays: 8,
    });
    const early = checkMdVotingFileOverdue({
      notice,
      currentEntries: noVotingEntries,
      asOfDate: '2027-03-25',
    });
    expect(early?.overdue).toBe(false);
    expect(early?.reason).toBe('ok');

    // 14 calendar days / 10 business days after March 15 (March 29) -> OVERDUE alarm!
    const twoWeeks = checkMdVotingFileOverdue({
      notice,
      currentEntries: noVotingEntries,
      asOfDate: '2027-03-29',
    });
    expect(twoWeeks?.overdue).toBe(true);
    expect(twoWeeks?.reason).toBe('missing_voting_pdf');
    expect(twoWeeks?.calendarDaysPastClose).toBe(14);

    // Once Chestertown2027Voting.pdf appears, the alarm clears.
    const withVotingEntries = parseMdMunicipalIndexHtml(
      '<a href="Chestertown2027Notice.pdf">Chestertown Notice</a><a href="Chestertown2027Voting.pdf">Chestertown Voting</a>',
    );
    const resolved = checkMdVotingFileOverdue({
      notice,
      currentEntries: withVotingEntries,
      asOfDate: '2027-03-30',
    });
    expect(resolved?.overdue).toBe(false);
    expect(resolved?.reason).toBe('ok');
  });
});
