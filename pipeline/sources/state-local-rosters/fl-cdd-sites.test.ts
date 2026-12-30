import { describe, expect, it } from 'vitest';
import {
  extractFlCddSupervisors,
  parseFlCddBoardHtml,
  parseFlCddMeetingsHtml,
} from './fl-cdd-sites.ts';

describe('fl-cdd-sites', () => {
  it('associates post-name seat and expiration lines with the preceding supervisor and stops at staff', () => {
    const html = `
      <div>
        <p>Board of Supervisors</p>
        <p>Ann Bell, Chairman</p>
        <p>Expires: 11/2028</p>
        <p>Seat #1</p>
        <p>Vacant, Assistant Secretary</p>
        <p>Expires: 11/2030</p>
        <p>Seat #2</p>
        <p>Bo Carr, Vice Chair</p>
        <p>Expires: 11/2030</p>
        <p>Seat #3</p>
        <p>District Services</p>
        <p>John Manager, District Manager</p>
      </div>`;

    const extracted = extractFlCddSupervisors(html);
    expect(extracted.vacantCount).toBe(1);
    expect(extracted.supervisors.map((s) => [s.name, s.seat, s.termEnd])).toEqual([
      ['Ann Bell', 1, '2028-11'],
      ['Bo Carr', 3, '2030-11'],
    ]);
  });

  it('handles pre-seat numbered layout, drops terms older than one year, retains recently ended terms, and isolates voter seats', () => {
    const html = `
      <div>
        <p>Board of Supervisors</p>
        <p>1</p>
        <p>Ann Bell</p>
        <p>Chair</p>
        <p>Term Expiration: November 2028</p>
        <p>2</p>
        <p>Bo Carr</p>
        <p>Assistant Secretary</p>
        <p>Term Expiration: November 2025</p>
        <p>3</p>
        <p>Clara Diaz</p>
        <p>Supervisor</p>
        <p>Appointed</p>
        <p>Term Expiration: November 2026</p>
        <p>4</p>
        <p>Dan Lee</p>
        <p>Supervisor</p>
        <p>Term Expiration: November 2028</p>
        <p>District Staff</p>
      </div>`;

    const result = parseFlCddBoardHtml(html, {
      districtName: 'Parkland Community Development District',
      county: 'Broward',
      sourceUrl: 'https://parklandcdd.net/about.php',
      readOn: '2027-01-05',
      voterSeats: new Set([1, 2, 3]), // Seat 4 is landowner-elected -> held!
    });

    expect(result.heldLandownerCount).toBe(1);
    expect(result.heldExpiredCount).toBe(1);
    expect(result.rows.map((r) => [r.holder?.full, r.seat, r.selection, r.termEnd])).toEqual([
      ['Ann Bell', 'Seat 1', 'elected', '2028-11'],
      ['Clara Diaz', 'Seat 3', 'appointed', '2026-11'],
    ]);
  });

  it('parses SchoolStatus /meetings pages, keeping budget workshops and dropping cancelled meetings', () => {
    const html = `
      <div>
        <h2>Upcoming Meetings</h2>
        <div><span>Jan</span><span>14</span><p>Regular Board of Supervisors Meeting</p><p>Clubhouse Ballroom</p><p>6:00 PM</p></div>
        <div><span>Feb</span><span>11</span><p>Budget Workshop</p><p>Community Center</p><p>5:30 PM</p></div>
        <div><span>Mar</span><span>11</span><p>Regular Meeting - Cancelled</p><p>Clubhouse Ballroom</p><p>6:00 PM</p></div>
      </div>`;

    const meetings = parseFlCddMeetingsHtml(html, {
      sourceUrl: 'https://www.lacollinacdd.com/meetings',
      defaultYear: 2027,
    });
    expect(meetings).toEqual([
      {
        date: '2027-01-14',
        title: 'Regular Board of Supervisors Meeting',
        location: 'Clubhouse Ballroom',
        time: '6:00 PM',
        sourceUrl: 'https://www.lacollinacdd.com/meetings',
      },
      {
        date: '2027-02-11',
        title: 'Budget Workshop',
        location: 'Community Center',
        time: '5:30 PM',
        sourceUrl: 'https://www.lacollinacdd.com/meetings',
      },
    ]);
  });
});
