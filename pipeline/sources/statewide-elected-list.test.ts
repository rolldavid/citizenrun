import { describe, expect, it } from 'vitest';
import {
  isUnlabelledMultiSeatRow,
  parseIncomingOfficersCsv,
  parseStatewideDate,
  parseStatewideOfficialsHtml,
} from './statewide-elected-list.ts';

describe('statewide-elected-list HTML and CSV parsers', () => {
  it('parses current and incoming statewide officers while refusing unlabelled AL PSC and blank rows', () => {
    const html = `
      <html><body>
        <table class="wikitable">
          <tr>
            <th>State</th><th>Office</th><th>Officeholder</th><th>Party</th><th>Took office</th><th>Next election</th>
          </tr>
          <tr>
            <td>Ohio</td><td>Attorney General</td><td>Dave Yost</td><td>Republican</td><td>January 14, 2019</td><td>2026</td>
          </tr>
          <tr>
            <td>Oklahoma</td><td>Governor</td><td>Sarah Miller (incoming)</td><td>Republican</td><td>January 14, 2027</td><td>2030</td>
          </tr>
          <tr>
            <td>Alabama</td><td>Public Service Commissioners</td><td>Chris Beeker</td><td>Republican</td><td>January 18, 2027</td><td>2030</td>
          </tr>
          <tr>
            <td>Alabama</td><td>Public Service Commissioner Place 1</td><td>Jeremy Oden</td><td>Republican</td><td>January 14, 2013</td><td>2028</td>
          </tr>
          <tr>
            <td>Alabama</td><td>Public Service Commissioner Place 2</td><td></td><td>Republican</td><td></td><td>2028</td>
          </tr>
          <tr>
            <td>Texas</td><td>Board of Education District 2</td><td>Maria Sanchez</td><td>Democratic</td><td>January 19, 2027</td><td>2030</td>
          </tr>
        </table>
      </body></html>
    `;

    const parsed = parseStatewideOfficialsHtml(html, {
      readOn: '2026-12-25',
      today: '2026-12-25',
    });

    expect(
      parsed.current.map((r) => [r.state, r.office, r.seat, r.holder.full, r.tookOffice]),
    ).toEqual([
      ['OH', 'Attorney General', null, 'Dave Yost', '2019-01-14'],
      ['AL', 'Public Service Commissioner Place 1', 'Place 1', 'Jeremy Oden', '2013-01-14'],
    ]);

    expect(
      parsed.incoming.map((r) => [
        r.state,
        r.office,
        r.seat,
        r.holder.full,
        r.listedStartDate,
        r.nextElectionYear,
      ]),
    ).toEqual([
      ['OK', 'Governor', null, 'Sarah Miller', '2027-01-14', 2030],
      ['TX', 'Board of Education District 2', 'District 2', 'Maria Sanchez', '2027-01-19', 2030],
    ]);

    expect(parsed.rejected.map((r) => [r.state, r.reason])).toEqual([
      ['AL', 'unlabelled_multi_seat_board'],
      ['AL', 'blank_or_vacant'],
    ]);
  });

  it('refuses personal contact info (emails, phones, street addresses) in HTML and CSV inputs', () => {
    const csv = [
      'state,office,name,party,starts_on,next_election',
      'MI,Governor,Jane Doe,Democratic,2027-01-01,2030',
      'MI,Secretary of State,contact@example.com,Democratic,2027-01-01,2030',
      'MI,Attorney General,John Smith (517) 555-0199,Democratic,2027-01-01,2030',
      'AL,Public Service Commissioners,Unlabelled Candidate,Republican,2027-01-18,2030',
    ].join('\n');

    const parsed = parseIncomingOfficersCsv(csv, { readOn: '2026-12-25' });
    expect(parsed.incoming).toHaveLength(1);
    expect(parsed.incoming[0]?.holder.full).toBe('Jane Doe');
    expect(parsed.rejected.map((r) => r.reason)).toEqual([
      'pii_detected',
      'pii_detected',
      'unlabelled_multi_seat_board',
    ]);
    const serialized = JSON.stringify(parsed.incoming);
    expect(serialized).not.toMatch(/contact@example\.com|555-0199/i);
  });

  it('detects unlabelled multi-seat board rows and parses English and ISO dates cleanly', () => {
    expect(isUnlabelledMultiSeatRow('AL', 'Public Service Commissioners', null)).toBe(true);
    expect(isUnlabelledMultiSeatRow('AL', 'Public Service Commissioner Place 1', 'Place 1')).toBe(
      false,
    );
    expect(parseStatewideDate('January 11, 2027')).toBe('2027-01-11');
    expect(parseStatewideDate('2027-01-01')).toBe('2027-01-01');
    expect(parseStatewideDate('invalid')).toBeNull();
  });

  it('reads dedicated seat/district columns in HTML and CSV and rejects PII in seat cells', () => {
    const html = `
      <html><body>
        <table class="wikitable">
          <tr>
            <th>State</th><th>Office</th><th>Seat</th><th>Officeholder</th><th>Party</th><th>Took office</th>
          </tr>
          <tr>
            <td>Mississippi</td><td>Public Service Commissioner</td><td>Northern District</td><td>Chris Brown</td><td>Republican</td><td>January 4, 2024</td>
          </tr>
          <tr>
            <td>Mississippi</td><td>Public Service Commissioner</td><td>Central District</td><td>DeKeither Stamps</td><td>Democratic</td><td>January 4, 2024</td>
          </tr>
          <tr>
            <td>Mississippi</td><td>Public Service Commissioner</td><td>Southern District</td><td>Wayne Carr</td><td>Republican</td><td>January 4, 2024</td>
          </tr>
          <tr>
            <td>Mississippi</td><td>Public Service Commissioner</td><td>office@example.com</td><td>Bad Row</td><td>Republican</td><td>January 4, 2024</td>
          </tr>
        </table>
      </body></html>
    `;
    const parsedHtml = parseStatewideOfficialsHtml(html, {
      readOn: '2026-12-27',
      today: '2026-12-27',
    });
    expect(parsedHtml.current.map((r) => [r.seat, r.holder.full])).toEqual([
      ['Northern District', 'Chris Brown'],
      ['Central District', 'DeKeither Stamps'],
      ['Southern District', 'Wayne Carr'],
    ]);
    expect(parsedHtml.rejected.map((r) => r.reason)).toEqual(['pii_detected']);

    const csv = [
      'state,office,seat,name,party,starts_on,next_election',
      'AL,Public Service Commissioner,President,Alice One,Republican,2027-01-18,2030',
      'AL,Public Service Commissioner,Place 1,Bob Two,Republican,2027-01-18,2030',
      'AL,Public Service Commissioner,Place 2,Carol Three,Republican,2027-01-18,2030',
    ].join('\n');
    const parsedCsv = parseIncomingOfficersCsv(csv, { readOn: '2026-12-27' });
    expect(parsedCsv.incoming.map((r) => [r.seat, r.holder.full])).toEqual([
      ['President', 'Alice One'],
      ['Place 1', 'Bob Two'],
      ['Place 2', 'Carol Three'],
    ]);
  });
});
