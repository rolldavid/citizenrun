import { describe, expect, it } from 'vitest';
import {
  MD_MUNICIPAL_2026_INDEX_URL,
  MD_MUNICIPAL_ARCHIVE_INDEX_URL,
  SOURCE_IDS,
  classifyMdMunicipalPaperKind,
  hasMdCutoffTie,
  isAllowedMdMunicipalFileUrl,
  isMdMunicipalResultCurrent,
  mdMunicipalResults,
  parseMdMunicipalFormLines,
  parseMdMunicipalIndexHtml,
} from './md-municipal.ts';

describe('md-municipal', () => {
  it('enforces strict /elections/archive/municipal_results/ archive paths and parses 2026 index + archive HTML', () => {
    expect(SOURCE_IDS).toEqual(['md-municipal-results']);
    expect(mdMunicipalResults.id).toBe('md-municipal-results');
    expect(mdMunicipalResults.state).toBe('MD');

    expect(
      isAllowedMdMunicipalFileUrl(
        'https://elections.maryland.gov/elections/archive/municipal_results/2025/Frostburg_2025.pdf',
        true,
      ),
    ).toBe(true);
    // Archive URLs outside /elections/archive/municipal_results/ return 200 HTML placeholders and must be refused.
    expect(
      isAllowedMdMunicipalFileUrl(
        'https://elections.maryland.gov/elections/archive/2025/Frostburg_2025.pdf',
        true,
      ),
    ).toBe(false);

    const html2026 = `
      <table>
        <tr><td>Denton</td><td>May 5, 2026</td><td><a href="Denton_2026_Canceled.pdf">Canceled Notice</a></td></tr>
        <tr><td>Boonsboro</td><td>June 30, 2026</td><td><a href="Boonsboro_2026_Runoff.pdf">Runoff Results</a></td></tr>
        <tr><td>Frederick</td><td>September 15, 2026</td><td><a href="Frederick_2026_Primary.pdf">Primary Results</a></td></tr>
        <tr><td>Frederick</td><td>November 3, 2026</td><td><a href="Frederick_2026_General.docx">General Results</a></td></tr>
      </table>
    `;
    const links2026 = parseMdMunicipalIndexHtml(html2026, MD_MUNICIPAL_2026_INDEX_URL);
    expect(links2026).toHaveLength(4);
    expect(links2026.map((l) => [l.municipality, l.kind, l.electionDate])).toEqual([
      ['Denton', 'canceled', '2026-05-05'],
      ['Boonsboro', 'runoff', '2026-06-30'],
      ['Frederick', 'primary', '2026-09-15'],
      ['Frederick', 'general', '2026-11-03'],
    ]);

    const archiveHtml = `
      <ul>
        <li><a href="/elections/archive/municipal_results/2025/Walkersville_2025.pdf">Walkersville May 13, 2025</a></li>
        <li><a href="/elections/archive/wrong_folder/2025/Bad_2025.pdf">Bad Folder May 13, 2025</a></li>
      </ul>
    `;
    const archiveLinks = parseMdMunicipalIndexHtml(archiveHtml, MD_MUNICIPAL_ARCHIVE_INDEX_URL);
    expect(archiveLinks).toHaveLength(1);
    expect(archiveLinks[0]?.municipality).toBe('Walkersville');
    expect(archiveLinks[0]?.url).toBe(
      'https://elections.maryland.gov/elections/archive/municipal_results/2025/Walkersville_2025.pdf',
    );
  });

  it('reads ONLY from the results table (ignoring old council names in letterhead) and rejects ties (8-to-8 Luke tie held open)', () => {
    const lines = [
      // Letterhead with outgoing officials — MUST be ignored!
      'TOWN OF LUKE',
      'Mayor: Outgoing Letterhead Person',
      'Council: Old Member One, Old Member Two',
      '123 Main St, Luke, MD 21540',
      'Municipal Election Results',
      'Official Results',
      'For Mayor (Vote for 1)',
      'Candidate Votes',
      'Jordan Ellis 8',
      'Morgan Hale 8',
      'Total Votes 16',
      'For Council Member (Vote for 2)',
      'Taylor Finch 14',
      'Casey Nolan 12',
      'Avery Quinn 5',
      'Write-In 1',
      'Total Votes 32',
      'Certified by Board of Supervisors of Elections',
    ];

    const parsed = parseMdMunicipalFormLines(lines, {
      municipality: 'Luke',
      electionDate: '2026-06-08',
      kind: 'general',
    });

    expect(parsed.heldTieCount).toBe(1);
    expect(parsed.tallies).toHaveLength(2);
    // Outgoing letterhead names never appear in any tally.
    const allNames = parsed.tallies.flatMap((t) => t.candidates.map((c) => c.name));
    expect(allNames).not.toContain('Outgoing Letterhead Person');
    expect(allNames).not.toContain('Old Member One');

    // 8-to-8 tie for Mayor is held open.
    const mayor = parsed.tallies.find((t) => t.contestName === 'Luke Mayor');
    expect(mayor).toBeDefined();
    expect(mayor?.holdWinner).toBe(true);
    expect(hasMdCutoffTie(mayor?.candidates ?? [], mayor?.magnitude ?? null)).toBe(true);

    // Council race (14, 12, 5 for 2 seats) is clear and not held.
    const council = parsed.tallies.find((t) => t.contestName === 'Luke Council Member');
    expect(council?.holdWinner).toBeUndefined();
    expect(council?.magnitude).toBe(2);
    expect(council?.writeInTotal).toBe(1);
  });

  it('seats named unopposed candidates on Canceled notices without votes, checks term expiry on 2020-2023 archive results, and distinguishes primary vs general vs runoff', () => {
    const canceledLines = [
      'TOWN OF DENTON',
      'Notice of Canceled Municipal Election',
      'For Council Member',
      'The following unopposed candidate is declared elected without a vote: Riley Carson.',
    ];
    const canceled = parseMdMunicipalFormLines(canceledLines, {
      municipality: 'Denton',
      electionDate: '2026-11-03',
      kind: 'canceled',
    });
    expect(canceled.tallies).toHaveLength(1);
    expect(canceled.tallies[0]).toMatchObject({
      contestName: 'Denton Council Member',
      unopposedNoVotes: true,
      electionLabel: 'Municipal Election (Canceled - Unopposed)',
      candidates: [{ name: 'Riley Carson', votes: 0, isWinner: true, writeIn: false }],
    });

    // Archive 2021 4-year term expired by late 2026 -> skipped!
    expect(
      isMdMunicipalResultCurrent({
        electionDate: '2021-05-04',
        termYears: 4,
        asOfDate: '2026-12-29',
      }),
    ).toBe(false);
    // Archive 2023 4-year term still active through May 2027 -> kept!
    expect(
      isMdMunicipalResultCurrent({
        electionDate: '2023-05-02',
        termYears: 4,
        asOfDate: '2026-12-29',
      }),
    ).toBe(true);
    // Unknown term length on 2022 archive paper -> refused conservatively!
    expect(
      isMdMunicipalResultCurrent({
        electionDate: '2022-05-03',
        termYears: null,
        asOfDate: '2026-12-29',
      }),
    ).toBe(false);

    const expired = parseMdMunicipalFormLines(
      ['Municipal Election Results', 'For Mayor', 'Devon Brooks 120', 'Total Votes 120'],
      {
        municipality: 'Clear Spring',
        electionDate: '2021-05-04',
        kind: 'general',
        termYears: 4,
        asOfDate: '2026-12-29',
      },
    );
    expect(expired.skippedExpired).toBe(true);
    expect(expired.tallies).toHaveLength(0);

    // Primary vs general vs runoff distinction.
    expect(classifyMdMunicipalPaperKind('Frederick_2026_Primary_Results.pdf')).toBe('primary');
    expect(classifyMdMunicipalPaperKind('Frederick_2026_General_Results.pdf')).toBe('general');
    expect(classifyMdMunicipalPaperKind('Boonsboro_June_30_2026_Runoff.pdf')).toBe('runoff');
  });
});
