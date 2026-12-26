import { describe, expect, it } from 'vitest';
import {
  filterChangedBillsSince,
  parseAkDailyActions,
  parseAkJournalRollCall,
  parseHiChangedBills,
  parseIdChangedBills,
  parseMsChangedBills,
  parseWyChangedBills,
} from './changed-bills.ts';

describe('five-state single-page changed-bill index parsers', () => {
  it('parses HI, MS, WY, ID, and AK changed-bill listings and filters since cursor date', () => {
    const hiHtml = `
      <table>
        <tr>
          <td><a href="measure_indiv.aspx?billtype=HB&billnumber=104&year=2027">HB 104</a></td>
          <td>02/14/2027</td>
          <td>Passed Third Reading</td>
        </tr>
        <tr>
          <td><a href="measure_indiv.aspx?billtype=HB&billnumber=12&year=2027">HB 12</a></td>
          <td>01/19/2027</td>
          <td>Introduced</td>
        </tr>
      </table>
    `;
    const hi = parseHiChangedBills(hiHtml);
    expect(hi).toHaveLength(2);
    expect(filterChangedBillsSince(hi, '2027-02-01')).toEqual([
      {
        state: 'HI',
        bill: 'HB 104',
        lastActionDate: '2027-02-14',
        lastAction: 'Passed Third Reading',
        url: 'https://data.capitol.hawaii.gov/session/measure_indiv.aspx?billtype=HB&billnumber=104&year=2027',
      },
    ]);

    const msXml = `
      <MEASURES>
        <MSR><NUM>HB 205</NUM><LAST_ACTION_DATE>02/11/2027</LAST_ACTION_DATE><LAST_ACTION>Passed House</LAST_ACTION></MSR>
      </MEASURES>
    `;
    expect(parseMsChangedBills(msXml)).toEqual([
      { state: 'MS', bill: 'HB 205', lastActionDate: '2027-02-11', lastAction: 'Passed House' },
    ]);

    const wyJson = JSON.stringify([
      {
        billNum: 'HB0044',
        lastActionDate: '2027-02-10T14:00:00',
        lastAction: 'Passed 3rd Reading',
      },
    ]);
    expect(parseWyChangedBills(wyJson)).toEqual([
      {
        state: 'WY',
        bill: 'HB 44',
        lastActionDate: '2027-02-10',
        lastAction: 'Passed 3rd Reading',
      },
    ]);

    const idJson = JSON.stringify({
      bills: [
        { BillNumber: 'S 1012', LastActionDate: '02/09/2027', LastAction: 'Reported Printed' },
      ],
    });
    expect(parseIdChangedBills(idJson)).toEqual([
      {
        state: 'ID',
        bill: 'S 1012',
        lastActionDate: '2027-02-09',
        lastAction: 'Reported Printed',
      },
    ]);

    const akHtml = `
      <table>
        <tr><td>SB 42</td><td>Passed Senate Y18 N2 Journal Page 1124</td></tr>
      </table>
    `;
    expect(parseAkDailyActions(akHtml, '2027-02-12', 'upper')).toEqual([
      {
        state: 'AK',
        bill: 'SB 42',
        lastActionDate: '2027-02-12',
        lastAction: 'Passed Senate Y18 N2 Journal Page 1124',
        chamber: 'upper',
        journalPage: 1124,
      },
    ]);
  });

  it('parses Alaska journal roll calls stopping cleanly at "And so" without dropping trailing senators', () => {
    const journalBlock = `
      The question being: "Shall SB 42 pass the Senate?"
      Yeas: 4  Bishop, Dunbar, Giessel, Stedman
      Nays: 1  Myers
      Excused: 0
      Absent: 0
      And so, SB 42 passed the Senate and was referred to the House.
    `;
    expect(parseAkJournalRollCall(journalBlock)).toEqual({
      yeas: ['Bishop', 'Dunbar', 'Giessel', 'Stedman'],
      nays: ['Myers'],
      excused: [],
      absent: [],
      statedYeas: 4,
      statedNays: 1,
      statedExcused: 0,
      statedAbsent: 0,
    });
  });
});
