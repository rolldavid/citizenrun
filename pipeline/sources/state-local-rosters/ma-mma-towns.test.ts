import { describe, expect, it } from 'vitest';
import {
  MA_MMA_TOWNS,
  parseMaMmaCommunityHtml,
  parseMaMmaDirectoryIndexHtml,
} from './ma-mma-towns.ts';

describe('Massachusetts Municipal Association directory reader', () => {
  it('parses the directory index table into community URLs, forms of government, and board sizes', () => {
    const html = `
      <table>
        <thead>
          <tr>
            <th>Community</th>
            <th>Form of Government</th>
            <th>Select Board Size</th>
            <th>Municipal Election</th>
          </tr>
        </thead>
        <tbody>
          <tr id="comm-row-001">
            <td data-slug="oakfield"><a href="/community/oakfield/">Oakfield</a></td>
            <td>Open Town Meeting</td>
            <td>5</td>
            <td>April</td>
          </tr>
          <tr id="comm-row-002">
            <td data-slug="harborview"><a href="/community/harborview/">Harborview</a></td>
            <td>Mayor-Council</td>
            <td>9</td>
            <td>November</td>
          </tr>
        </tbody>
      </table>
    `;
    const entries = parseMaMmaDirectoryIndexHtml(html);
    expect(entries).toEqual([
      {
        slug: 'harborview',
        name: 'Harborview',
        url: 'https://www.mma.org/community/harborview/',
        formOfGovernment: 'Mayor-Council',
        tableBoardSize: 9,
        electionMonth: 11,
      },
      {
        slug: 'oakfield',
        name: 'Oakfield',
        url: 'https://www.mma.org/community/oakfield/',
        formOfGovernment: 'Open Town Meeting',
        tableBoardSize: 5,
        electionMonth: 4,
      },
    ]);
  });

  it('extracts Select Board members, strips phones/emails, stops at Demographics, and infers size only for 3, 5, or 7', () => {
    const html = `
      <main>
        <div class="comm-block">
          <h4 class="comm-block-title">Town Manager:</h4>
          <div>Pat Staffer (555) 123-4567</div>
        </div>
        <div class="comm-block">
          <h4 class="comm-block-title">Select Board:</h4>
          <div data-f="select_board">Jordan Avery, Chair (555) 234-5678</div>
          <div data-f="select_board">Morgan Ellis, Vice Chair</div>
          <div data-f="select_board">Casey Mercer</div>
          <div data-f="select_board">Riley Brooks</div>
          <div data-f="select_board">Taylor Quinn</div>
        </div>
        <div class="comm-block">
          <h4 class="comm-block-title" id="comm-elect-zag">Municipal Election:</h4>
          <span id="elect-date">May 12, 2027</span>
          <span id="elect-desc">Annual town election</span>
        </div>
        <h3>Demographics</h3>
        <div class="comm-block">
          <h4 class="comm-block-title">Select Board:</h4>
          <div data-f="select_board">Should Not Be Read</div>
        </div>
      </main>
    `;
    const parsed = parseMaMmaCommunityHtml(
      html,
      {
        name: 'Oakfield',
        formOfGovernment: 'Open Town Meeting',
        tableBoardSize: null,
        electionMonth: null,
      },
      { sourceUrl: 'https://www.mma.org/community/oakfield/', readOn: '2026-12-30' },
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(5);
    expect(parsed?.rows.map((r) => r.holder?.full)).toEqual([
      'Casey Mercer',
      'Jordan Avery',
      'Morgan Ellis',
      'Riley Brooks',
      'Taylor Quinn',
    ]);
    expect(parsed?.rows.every((r) => r.directory === MA_MMA_TOWNS.key)).toBe(true);
    expect(parsed?.rows.every((r) => r.bodySize === 5)).toBe(true);
    expect(parsed?.rows.every((r) => r.electionMonth === 5)).toBe(true);
    expect(parsed?.rows.every((r) => r.electionYears.includes(2027))).toBe(true);
    expect(parsed?.rows.find((r) => r.holder?.full === 'Jordan Avery')?.role).toBe('Chair');
    expect(parsed?.rows.find((r) => r.holder?.full === 'Morgan Ellis')?.role).toBe('Vice Chair');
    expect(parsed?.rows.every((r) => !r.quote.includes('555'))).toBe(true);
  });

  it('does not infer board size from 4 names when a 5-seat board has a vacancy', () => {
    const html = `
      <main>
        <div class="comm-block">
          <h4 class="comm-block-title">Select Board:</h4>
          <div data-f="select_board">Jordan Avery</div>
          <div data-f="select_board">Morgan Ellis</div>
          <div data-f="select_board">Casey Mercer</div>
          <div data-f="select_board">Riley Brooks</div>
          <div data-f="select_board">Vacant</div>
        </div>
        <h3>Demographics</h3>
      </main>
    `;
    const parsed = parseMaMmaCommunityHtml(
      html,
      {
        name: 'Cedarbrook',
        formOfGovernment: null,
        tableBoardSize: null,
        electionMonth: null,
      },
      { sourceUrl: 'https://www.mma.org/community/cedarbrook/', readOn: '2026-12-30' },
    );
    expect(parsed?.rows).toHaveLength(4);
    expect(parsed?.rows.every((r) => r.bodySize === null)).toBe(true);
  });

  it('reads Mayor and City Council for city communities', () => {
    const html = `
      <main>
        <div class="comm-block">
          <h4 class="comm-block-title">Mayor:</h4>
          Avery Parker<br />
        </div>
        <div class="comm-block">
          <h4 class="comm-block-title">City Council:</h4>
          <div data-f="council">Devon Reed (Ward 1)</div>
          <div data-f="council">Quinn Harper (President)</div>
          <div data-f="council">Skyler Walsh</div>
        </div>
        <h3>Demographics</h3>
      </main>
    `;
    const parsed = parseMaMmaCommunityHtml(
      html,
      {
        name: 'Harborview',
        formOfGovernment: 'Mayor-Council',
        tableBoardSize: 9,
        electionMonth: 11,
      },
      { sourceUrl: 'https://www.mma.org/community/harborview/', readOn: '2026-12-30' },
    );
    expect(parsed?.rows).toHaveLength(4);
    expect(parsed?.rows.every((r) => r.unit.kind === 'city')).toBe(true);
    const mayor = parsed?.rows.find((r) => r.officeTitle === 'Mayor');
    expect(mayor?.holder?.full).toBe('Avery Parker');
    expect(mayor?.bodySize).toBeNull();
    const council = parsed?.rows.filter((r) => r.officeTitle === 'City Council');
    expect(council).toHaveLength(3);
    expect(council?.every((r) => r.bodySize === 9)).toBe(true);
    expect(council?.find((r) => r.holder?.full === 'Quinn Harper')?.role).toBe('President');
  });
});
