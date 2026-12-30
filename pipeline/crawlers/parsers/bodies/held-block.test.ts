import { describe, expect, it } from 'vitest';
import {
  ServerPacingGuard,
  evaluateBoardFreshness,
  extractPlainLineBoardBlock,
  hasHeldAddressCountyProof,
  inferBoardSizeFromProvedBlock,
  isRefusalRedirectUrl,
} from './held-block.ts';

describe('held-address plain-line board extractor and five rules', () => {
  it('Rule 1: extracts one-line, two-line, label-value, heading-bio, name-term, district-then-name, table, sentence, and name-duty layouts while stopping at another body', () => {
    // One-line + stops at Planning Commission heading
    const oneLineHtml = `<html><body>
      <h2>Board of Supervisors</h2>
      <p>Avery Brook - Chairman</p>
      <p>Jordan Lee - Vice Chairman</p>
      <p>Morgan Vance - Supervisor</p>
      <h2>Planning Commission</h2>
      <p>Casey Reed - Member</p>
    </body></html>`;
    const oneLine = extractPlainLineBoardBlock(oneLineHtml, { expectedSeats: 3 });
    expect(oneLine.status).toBe('ok');
    expect(oneLine.members.map((m) => m.name.full)).toEqual([
      'Avery Brook',
      'Jordan Lee',
      'Morgan Vance',
    ]);
    expect(oneLine.stoppedAtHeading).toBe('Planning Commission');

    // Exact board-size match rejects partial or extra-name lists
    const wrongSize = extractPlainLineBoardBlock(oneLineHtml, { expectedSeats: 5 });
    expect(wrongSize.status).toBe('size_mismatch');

    // Label and value
    const labelValHtml = `<html><body>
      <h2>Board of Fire Commissioners</h2>
      <p>Chairman: Avery Brook</p>
      <p>Commissioner: Jordan Lee</p>
      <p>Commissioner: Morgan Vance</p>
      <p>Commissioner: Casey Reed</p>
      <p>Commissioner: Taylor Cole</p>
    </body></html>`;
    const labelVal = extractPlainLineBoardBlock(labelValHtml, { expectedSeats: 5 });
    expect(labelVal.status).toBe('ok');
    expect(labelVal.layouts).toContain('label_value');

    // Two-line and district-then-name
    const districtHtml = `<html><body>
      <h1>City Council</h1>
      <p>District 1</p><p>Avery Brook</p>
      <p>District 2</p><p>Jordan Lee</p>
      <p>District 3</p><p>Morgan Vance</p>
      <p>District 4</p><p>Casey Reed</p>
    </body></html>`;
    const district = extractPlainLineBoardBlock(districtHtml, { expectedSeats: 4 });
    expect(district.status).toBe('ok');
    expect(district.members.map((m) => m.seat)).toEqual([
      'District 1',
      'District 2',
      'District 3',
      'District 4',
    ]);

    // Name as heading with biography paragraph
    const bioHtml = `<html><body>
      <h1>Village Council</h1>
      <h3>Avery Brook</h3>
      <p>Avery has served residents of the village for eight years and chairs finance.</p>
      <h3>Jordan Lee</h3>
      <p>Jordan was elected in 2025 and focuses on public infrastructure projects.</p>
      <h3>Morgan Vance</h3>
      <p>Morgan serves on the village council and leads regional water coordination.</p>
    </body></html>`;
    const bio = extractPlainLineBoardBlock(bioHtml, { expectedSeats: 3 });
    expect(bio.status).toBe('ok');
    expect(bio.layouts).toContain('heading_bio');

    // Multi-column table with terms
    const tableHtml = `<html><body>
      <h2>Board of Trustees</h2>
      <table>
        <tr><th>Name</th><th>Title</th><th>Term</th></tr>
        <tr><td>Avery Brook</td><td>Trustee</td><td>Term ends 2028</td></tr>
        <tr><td>Jordan Lee</td><td>Trustee</td><td>Term ends 2028</td></tr>
        <tr><td>Morgan Vance</td><td>Trustee</td><td>Term ends 2029</td></tr>
      </table>
    </body></html>`;
    const table = extractPlainLineBoardBlock(tableHtml, { expectedSeats: 3 });
    expect(table.status).toBe('ok');
    expect(table.members.map((m) => m.termEnd)).toEqual(['2028', '2028', '2029']);

    // Sentence list
    const sentenceHtml = `<html><body>
      <h2>Township Board</h2>
      <p>The Township Board consists of Avery Brook, Jordan Lee, and Morgan Vance.</p>
    </body></html>`;
    const sentence = extractPlainLineBoardBlock(sentenceHtml, { expectedSeats: 3 });
    expect(sentence.status).toBe('ok');
    expect(sentence.layouts).toContain('sentence');

    // Name and duty on one line
    const dutyHtml = `<html><body>
      <h2>Board of Trustees</h2>
      <p>Avery Brook — Roads and Bridges</p>
      <p>Jordan Lee — Water and Sewer</p>
      <p>Morgan Vance — Parks and Finance</p>
    </body></html>`;
    const duty = extractPlainLineBoardBlock(dutyHtml, { expectedSeats: 3 });
    expect(duty.status).toBe('ok');
    expect(duty.layouts).toContain('name_duty');
  });

  it('Rule 2: evaluates freshness strictly in order (printed terms -> page date -> minutes) and holds expired boards', () => {
    const html = `<html><body>
      <h2>Board of Supervisors</h2>
      <p>Avery Brook (Term ends 2028)</p>
      <p>Jordan Lee (Term ends 2028)</p>
      <p>Morgan Vance (Term ends 2030)</p>
    </body></html>`;
    const block = extractPlainLineBoardBlock(html, { expectedSeats: 3 });
    expect(
      evaluateBoardFreshness({
        today: '2026-12-30',
        lastChangeDate: '2026-01-05',
        members: block.members,
        pageHtmlOrText: html,
      }),
    ).toEqual({ status: 'proved_current', proof: 'printed_term', date: '2030' });

    // Expired printed term holds the page even if page date is recent
    const expiredHtml = `<html><head><meta property="article:modified_time" content="2026-09-10"></head><body>
      <h2>Board of Trustees</h2>
      <p>Avery Brook (Term ends 2025-12-31)</p>
      <p>Jordan Lee (Term ends 2027-12-31)</p>
      <p>Morgan Vance (Term ends 2027-12-31)</p>
    </body></html>`;
    const expiredBlock = extractPlainLineBoardBlock(expiredHtml, { expectedSeats: 3 });
    expect(
      evaluateBoardFreshness({
        today: '2026-12-30',
        lastChangeDate: '2026-01-05',
        members: expiredBlock.members,
        pageHtmlOrText: expiredHtml,
      }),
    ).toEqual({ status: 'hold_expired', proof: 'printed_term', date: '2025-12-31' });

    // Minutes corroboration proves an undated page current
    const undatedHtml = `<html><body>
      <h2>Board of Supervisors</h2>
      <p>Avery Brook - Supervisor</p>
      <p>Jordan Lee - Supervisor</p>
      <p>Morgan Vance - Supervisor</p>
    </body></html>`;
    const undatedBlock = extractPlainLineBoardBlock(undatedHtml, { expectedSeats: 3 });
    expect(
      evaluateBoardFreshness({
        today: '2026-12-30',
        lastChangeDate: '2026-01-05',
        members: undatedBlock.members,
        pageHtmlOrText: undatedHtml,
        newestMinutes: {
          date: '2026-10-12',
          text: 'Roll call present: Brook, Lee, Vance.',
        },
      }),
    ).toEqual({ status: 'proved_current', proof: 'minutes', date: '2026-10-12' });
  });

  it('Rule 3 & Rule 5: enforces county proof on name-only held addresses, infers board size from proved blocks, and guards refusal redirects + server pacing', () => {
    expect(
      hasHeldAddressCountyProof({
        url: 'https://summit.example.gov/',
        county: 'Crawford County',
        matchedByNameOnly: true,
        siteText: 'Welcome to Summit Township, Crawford County, Pennsylvania.',
      }),
    ).toBe(true);
    expect(
      hasHeldAddressCountyProof({
        url: 'https://summit.example.gov/',
        county: 'Crawford County',
        matchedByNameOnly: true,
        siteText: 'Welcome to Summit Township, Potter County, Pennsylvania.',
      }),
    ).toBe(false);

    // Infer board size only when proved current
    const provedHtml = `<html><body>
      <h2>City Council</h2>
      <p>Avery Brook (Term ends 2028)</p>
      <p>Jordan Lee (Term ends 2028)</p>
      <p>Morgan Vance (Term ends 2028)</p>
      <p>Casey Reed (Term ends 2028)</p>
      <p>Taylor Cole (Term ends 2028)</p>
    </body></html>`;
    const block = extractPlainLineBoardBlock(provedHtml);
    const fresh = evaluateBoardFreshness({
      today: '2026-12-30',
      members: block.members,
      pageHtmlOrText: provedHtml,
    });
    expect(inferBoardSizeFromProvedBlock(block, fresh)).toBe(5);
    expect(
      inferBoardSizeFromProvedBlock(block, { status: 'unproved', proof: 'none', date: null }),
    ).toBeNull();

    // Off-domain amusement-park redirect counts as a refusal and stops the shared server after 2
    expect(
      isRefusalRedirectUrl('https://sampletownship.org/officials', 'https://www.kennywood.com/'),
    ).toBe(true);
    expect(
      isRefusalRedirectUrl(
        'https://sampletownship.org/officials',
        'https://www.sampletownship.org/government/officials',
      ),
    ).toBe(false);

    const guard = new ServerPacingGuard(2);
    expect(guard.isStopped('198.51.100.10')).toBe(false);
    guard.recordRefusal('198.51.100.10');
    expect(guard.isStopped('198.51.100.10')).toBe(false);
    guard.recordRefusal('198.51.100.10');
    expect(guard.isStopped('198.51.100.10')).toBe(true);
  });
});
