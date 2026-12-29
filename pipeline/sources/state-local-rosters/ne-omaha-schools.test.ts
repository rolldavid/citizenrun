import { describe, expect, it } from 'vitest';
import { parseOmahaBallotNoticeHtml, parseWowtSchoolResultsHtml } from './ne-omaha-schools.ts';

const SAMPLE_NOTICE_HTML = `<!doctype html>
<html>
  <body>
    <p>For Board Of Education - Omaha Public Schools - Subdistrict Two (Nonpartisan)</p>
    <p>Alex Candidate</p>
    <p>Jordan Winner, Sr.</p>
    <p>For Board Of Education - Omaha Public Schools - Subdistrict Four (Nonpartisan)</p>
    <p>Taylor Incumbent</p>
    <p>Casey Challenger</p>
    <p>For Board Of Education - Omaha Public Schools - Subdistrict Six (Nonpartisan)</p>
    <p>Morgan Unopposed</p>
    <p>For Board Of Education - Omaha Public Schools - Subdistrict Eight (Nonpartisan)</p>
    <p>Riley Sole</p>
    <p>10/19-10/30 ZNEZ</p>
  </body>
</html>`;

const SAMPLE_WOWT_HTML = `<!doctype html>
<html>
  <body>
    <div class="card">
      <div class="card-header"><h6><span>OPS School Board Sub 2</span></h6></div>
      <div class="card-body">
        <table><tbody>
          <tr class="candidate"><td class="candidate-name">Jordan Winner, Sr.</td><td class="votes">4,176</td></tr>
          <tr class="candidate"><td class="candidate-name">Alex Candidate</td><td class="votes">2,807</td></tr>
        </tbody></table>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><h6><span>OPS School Board Sub 4</span></h6></div>
      <div class="card-body">
        <table><tbody>
          <tr class="candidate"><td class="candidate-name">Taylor Incumbent</td><td class="votes">7,469</td></tr>
          <tr class="candidate"><td class="candidate-name">Casey Challenger</td><td class="votes">4,775</td></tr>
        </tbody></table>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><h6><span>Millard School Board</span></h6></div>
      <div class="card-body">
        <table><tbody>
          <tr class="candidate"><td class="candidate-name">Pat Example</td><td class="votes">18,120</td></tr>
          <tr class="candidate"><td class="candidate-name">Drew Placeholder</td><td class="votes">16,540</td></tr>
          <tr class="candidate"><td class="candidate-name">Quinn Sample</td><td class="votes">14,203</td></tr>
        </tbody></table>
      </div>
    </div>
  </body>
</html>`;

describe('Omaha and Millard November 2026 school election paper parsers', () => {
  it('parses the Omaha ballot notice and marks sole-candidate subdistricts 6 and 8 as unopposed', () => {
    const parsed = parseOmahaBallotNoticeHtml(SAMPLE_NOTICE_HTML);
    expect(parsed).toEqual([
      { subdistrict: 2, candidates: ['Alex Candidate', 'Jordan Winner, Sr.'], unopposed: false },
      { subdistrict: 4, candidates: ['Taylor Incumbent', 'Casey Challenger'], unopposed: false },
      { subdistrict: 6, candidates: ['Morgan Unopposed'], unopposed: true },
      { subdistrict: 8, candidates: ['Riley Sole'], unopposed: true },
    ]);
  });

  it('parses WOWT subdistricts 2 and 4 while holding Millard pending an official count', () => {
    const races = parseWowtSchoolResultsHtml(SAMPLE_WOWT_HTML);
    expect(races).toHaveLength(3);
    expect(races[0]).toEqual({
      raceName: 'OPS School Board Sub 2',
      subdistrict: 2,
      candidates: [
        { name: 'Jordan Winner, Sr.', votes: 4176 },
        { name: 'Alex Candidate', votes: 2807 },
      ],
      heldPendingOfficialCount: false,
    });
    expect(races[1]).toEqual({
      raceName: 'OPS School Board Sub 4',
      subdistrict: 4,
      candidates: [
        { name: 'Taylor Incumbent', votes: 7469 },
        { name: 'Casey Challenger', votes: 4775 },
      ],
      heldPendingOfficialCount: false,
    });
    expect(races[2]).toMatchObject({
      raceName: 'Millard School Board',
      subdistrict: null,
      heldPendingOfficialCount: true,
    });
  });
});
