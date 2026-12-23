import { describe, expect, it } from 'vitest';
import {
  WA_CONSERVATION_URL,
  parseWaConservationHtml,
  sanitizeWaMeetingSchedule,
} from './wa-conservation.ts';

describe('Washington Conservation Districts adapter', () => {
  it('sanitizes street addresses out of meeting schedules while preserving recurring cadence', () => {
    expect(
      sanitizeWaMeetingSchedule(
        'Board meetings are held the third Thursday of every month at 7:30 p.m. at the district office located at 118 E Main Ave in Ritzville.',
      ),
    ).toBe('Board meetings are held the third Thursday of every month at 7:30 p.m.');
    expect(
      sanitizeWaMeetingSchedule(
        'Meets the third Tuesday of each month at 12:00 p.m. at the district office, 3131 Belmont Blvd, West Richland, WA 99353.',
      ),
    ).toBe('Meets the third Tuesday of each month at 12:00 p.m.');
  });

  it('parses conservation districts, meeting schedules, and profile links cleanly', () => {
    const html = `
      <html><body>
        <div id="directory">
          <div class="collection-item">
            <a href="/districts/cedar-conservation-district" class="cd-link">Cedar Conservation District</a>
            <p class="cd-meeting-details">Meets the second Friday of each month at 1:30 p.m. at the district office.</p>
          </div>
          <div class="collection-item">
            <a href="/districts/pine-conservation-district" class="cd-link">Pine Conservation District</a>
            <p class="cd-meeting-details">Meets the third Tuesday of each month at 12:00 p.m., 200 River Blvd, Olympia, WA 98501.</p>
          </div>
        </div>
      </body></html>
    `;
    const parsed = parseWaConservationHtml(
      html,
      { sourceUrl: WA_CONSERVATION_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.meetingSchedule, r.officePage])).toEqual([
      [
        'Cedar Conservation District',
        'Meets the second Friday of each month at 1:30 p.m. at the district office.',
        'https://www.scc.wa.gov/districts/cedar-conservation-district',
      ],
      [
        'Pine Conservation District',
        'Meets the third Tuesday of each month at 12:00 p.m.',
        'https://www.scc.wa.gov/districts/pine-conservation-district',
      ],
    ]);
  });
});
