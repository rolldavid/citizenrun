import { describe, expect, it } from 'vitest';
import {
  TN_FIREFLY_SCHOOL_BOARDS,
  parseTnFireflyBoardHtml,
  parseTnFireflyIndexHtml,
} from './tn-firefly-school-boards.ts';

describe('Tennessee Firefly school board tracker reader', () => {
  it('discovers canonical district board URLs from the index page', () => {
    const html = `
      <main>
        <a href="/school-boards/oak-county">Oak County</a>
        <a href="https://tnfirefly.com/school-boards/pine-city/">Pine City</a>
        <a href="/school-boards">All Boards</a>
        <a href="https://example.org/school-boards/outside">External</a>
      </main>
    `;
    expect(parseTnFireflyIndexHtml(html)).toEqual([
      'https://tnfirefly.com/school-boards/oak-county',
      'https://tnfirefly.com/school-boards/pine-city',
    ]);
  });

  it('keeps only members whose terms run in 2027 or later, skips 2026-ended terms, and drops undated mixed-in rows', () => {
    const html = `
      <main>
        <h1>Oak County Schools</h1>
        <p>Board roster as of May 2026</p>
        <ul class="tf-district-board-roster">
          <li class="tf-district-board-member">
            <div class="tf-district-board-member-head">
              <h3>Jordan Avery</h3>
              <span class="tf-district-board-member-position">Chair</span>
            </div>
            <p class="tf-district-board-member-seat">District 1</p>
            <p class="tf-district-board-member-term">Term ends 2028</p>
            <div class="tf-district-board-member-contact">member@example.invalid (555) 111-2222</div>
          </li>
          <li class="tf-district-board-member">
            <div class="tf-district-board-member-head">
              <h3>Morgan Ellis</h3>
              <span class="tf-district-board-member-position">Vice Chair</span>
            </div>
            <p class="tf-district-board-member-seat">District 2</p>
            <p class="tf-district-board-member-term">Term ends 2028</p>
            <div class="tf-district-board-member-contact">555-333-4444</div>
          </li>
          <li class="tf-district-board-member">
            <div class="tf-district-board-member-head">
              <h3>Casey Mercer</h3>
            </div>
            <p class="tf-district-board-member-seat">District 3</p>
            <p class="tf-district-board-member-term">Term was set to end 2026</p>
          </li>
          <li class="tf-district-board-member">
            <div class="tf-district-board-member-head">
              <h3>Riley Brooks</h3>
            </div>
            <p class="tf-district-board-member-seat">District 4</p>
            <p class="tf-district-board-member-term">Term was set to end 2026</p>
          </li>
          <li class="tf-district-board-member">
            <div class="tf-district-board-member-head">
              <h3>Taylor Quinn</h3>
            </div>
            <p class="tf-district-board-member-seat">District 5</p>
            <p class="tf-district-board-member-term">Term ends 2028</p>
          </li>
          <!-- Undated mixed-in members from another district must be rejected completely -->
          <li class="tf-district-board-member">
            <div class="tf-district-board-member-head">
              <h3>Neighbor Person One</h3>
            </div>
            <p class="tf-district-board-member-seat">District 1</p>
            <p class="tf-district-board-member-term"></p>
          </li>
          <li class="tf-district-board-member">
            <div class="tf-district-board-member-head">
              <h3>Neighbor Person Two</h3>
            </div>
            <p class="tf-district-board-member-seat">District 2</p>
          </li>
        </ul>
      </main>
    `;

    const parsed = parseTnFireflyBoardHtml(html, {
      sourceUrl: 'https://tnfirefly.com/school-boards/oak-county',
      readOn: '2026-12-30',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.districtName).toBe('Oak County Schools');
    expect(parsed?.asOf).toBe('2026-05');
    expect(parsed?.datedTotalCount).toBe(5);
    expect(parsed?.undatedSkippedCount).toBe(2);
    // Board size counts ONLY the 5 dated members, never the 2 undated mixed-in names.
    expect(parsed?.bodySize).toBe(5);
    // Only the 3 members whose terms end in 2028 are emitted as running holders.
    expect(parsed?.rows).toHaveLength(3);
    expect(parsed?.rows.map((r) => [r.seat, r.holder?.full, r.termEnd, r.role])).toEqual([
      ['District 1', 'Jordan Avery', '2028', 'Chair'],
      ['District 2', 'Morgan Ellis', '2028', 'Vice Chair'],
      ['District 5', 'Taylor Quinn', '2028', null],
    ]);
    expect(parsed?.rows.every((r) => r.directory === TN_FIREFLY_SCHOOL_BOARDS.key)).toBe(true);
    expect(parsed?.rows.every((r) => r.bodySize === 5)).toBe(true);
    expect(parsed?.rows.every((r) => r.quote.includes('Tennessee Firefly'))).toBe(true);
    expect(parsed?.rows.every((r) => !r.quote.includes('555') && !r.quote.includes('@'))).toBe(
      true,
    );
  });

  it('refuses every member when a page lists only undated names', () => {
    const html = `
      <main>
        <h1>Cedar City Schools</h1>
        <ul class="tf-district-board-roster">
          <li class="tf-district-board-member">
            <div class="tf-district-board-member-head"><h3>Avery Parker</h3></div>
            <p class="tf-district-board-member-seat">District 1</p>
          </li>
          <li class="tf-district-board-member">
            <div class="tf-district-board-member-head"><h3>Devon Reed</h3></div>
            <p class="tf-district-board-member-seat">District 2</p>
          </li>
        </ul>
      </main>
    `;
    const parsed = parseTnFireflyBoardHtml(html, {
      sourceUrl: 'https://tnfirefly.com/school-boards/cedar-city',
      readOn: '2026-12-30',
    });
    expect(parsed?.rows).toEqual([]);
    expect(parsed?.datedTotalCount).toBe(0);
    expect(parsed?.undatedSkippedCount).toBe(2);
    expect(parsed?.bodySize).toBeNull();
  });
});
