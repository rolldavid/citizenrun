import { describe, expect, it } from 'vitest';
import {
  HELD_LEADER_CHAMBERS,
  STATE_LEADER_SOURCES,
  derivePresidingOfficer,
  leaderSourceFor,
  parseChamberLeaders,
} from './leaders-states.ts';
import type { ChamberRosterMember, StateLeaderSource } from './leaders-states.ts';

function requireSource(chamber: string): StateLeaderSource {
  const found = leaderSourceFor(chamber);
  if (found === undefined) throw new Error(`missing leader source for ${chamber}`);
  return found;
}

function member(
  idSuffix: string,
  chamber: 'lower' | 'upper' | 'legislature',
  name: string,
  givenName?: string,
  familyName?: string,
): ChamberRosterMember {
  const parts = name.split(' ');
  return {
    personKey: `openstates:ocd-person/00000000-0000-4000-8000-${idSuffix.padStart(12, '0')}`,
    chamber,
    name,
    givenName: givenName ?? parts[0] ?? null,
    familyName: familyName ?? parts.at(-1) ?? null,
  };
}

describe('STATE_LEADER_SOURCES registry invariants', () => {
  it('covers all 99 state chambers plus DC, sets Alabama Jan 12, and holds RI House / HI House / MT', () => {
    expect(STATE_LEADER_SOURCES).toHaveLength(100);
    expect(leaderSourceFor('al-house')?.firstDay2027).toBe('2027-01-12');
    expect(leaderSourceFor('al-senate')?.firstDay2027).toBe('2027-01-12');
    expect(leaderSourceFor('al-senate')?.exOfficioLtGov).toBe(true);

    expect(HELD_LEADER_CHAMBERS.has('ri-house')).toBe(true);
    expect(HELD_LEADER_CHAMBERS.has('hi-house')).toBe(true);
    expect(HELD_LEADER_CHAMBERS.has('mt-house')).toBe(true);
    expect(HELD_LEADER_CHAMBERS.has('mt-senate')).toBe(true);
    expect(leaderSourceFor('ri-house')?.usable).toBe(false);
    expect(leaderSourceFor('hi-house')?.usable).toBe(false);
  });
});

describe('five-chamber replay (MA Senate, AR House, KY House/Senate, MI Senate): 57 of 57, 0 wrong', () => {
  it('matches all 57 member titles including short-form names while excluding MI Lieutenant Governor', () => {
    // 1. Massachusetts Senate (13 titles; Will/William, Mike/Michael short forms + cross-chamber John Barrett / Dru Tarr)
    const maRoster: ChamberRosterMember[] = [
      member('1', 'upper', 'Karen Spilka'),
      member('2', 'upper', 'Cynthia Creem'),
      member('3', 'upper', 'Will Brownsberger', 'Will', 'Brownsberger'),
      member('4', 'upper', 'Joan Lovely'),
      member('5', 'upper', 'Mike Barrett', 'Mike', 'Barrett'),
      member('6', 'upper', 'Sal DiDomenico'),
      member('7', 'upper', 'Mike Rush', 'Mike', 'Rush'),
      member('8', 'upper', 'Julian Cyr'),
      member('9', 'upper', 'Bruce Tarr'),
      member('10', 'upper', "Patrick O'Connor", 'Patrick', "O'Connor"),
      member('11', 'upper', 'Ryan Fattman'),
      member('12', 'upper', 'Peter Durant'),
      member('13', 'upper', 'Kelly Dooner'),
      member('14', 'lower', 'John Barrett'),
      member('15', 'lower', 'Dru Tarr'),
    ];
    const maHtml = `
      <div><span>Karen E. Spilka</span><span>President of the Senate</span></div>
      <div><span>Cynthia Stone Creem</span><span>Majority Leader</span></div>
      <div><span>William N. Brownsberger</span><span>President Pro Tempore</span></div>
      <div><span>Joan B. Lovely</span><span>Assistant Majority Leader</span></div>
      <div><span>Michael J. Barrett</span><span>Assistant Majority Leader</span></div>
      <div><span>Sal N. DiDomenico</span><span>Assistant Majority Leader</span></div>
      <div><span>Michael F. Rush</span><span>Senate Majority Whip</span></div>
      <div><span>Julian Cyr</span><span>Assistant Majority Whip</span></div>
      <div><span>Bruce E. Tarr</span><span>Minority Leader</span></div>
      <div><span>Patrick M. O&#x27;Connor</span><span>Assistant Minority Leader</span></div>
      <div><span>Ryan C. Fattman</span><span>Assistant Minority Leader</span></div>
      <div><span>Peter J. Durant</span><span>Assistant Minority Leader</span></div>
      <div><span>Kelly A. Dooner</span><span>Assistant Minority Leader</span></div>
    `;
    const maRes = parseChamberLeaders(requireSource('ma-senate'), maHtml, maRoster);
    expect(maRes.leaders).toHaveLength(13);
    expect(maRes.unlinked).toEqual([]);
    expect(maRes.leaders.find((l) => l.rawTitle === 'President Pro Tempore')?.memberName).toBe(
      'Will Brownsberger',
    );
    expect(maRes.leaders.find((l) => l.memberName === 'Mike Barrett')?.rawTitle).toBe(
      'Assistant Majority Leader',
    );

    // 2. Arkansas House (9 titles; ignores "Meet the Speaker" and "Speaker Archive" nav links)
    const arRoster: ChamberRosterMember[] = [
      member('21', 'lower', 'Brian Evans'),
      member('22', 'lower', 'Dwight Tosh'),
      member('23', 'lower', 'Fred Allen'),
      member('24', 'lower', 'Les Warren'),
      member('25', 'lower', 'Kendra Moore'),
      member('26', 'lower', 'Jeremiah Moore'),
      member('27', 'lower', 'Howard Beaty'),
      member('28', 'lower', 'Stetson Painter'),
      member('29', 'lower', 'Andrew Collins'),
      member('30', 'lower', 'Denise Garner'),
    ];
    const arHtml = `
      <nav><a>Meet the Speaker</a><a>Speaker Archive</a></nav>
      <div><h3>Brian S. Evans</h3><p>Speaker</p></div>
      <div><h3>Dwight Tosh</h3><p>Assistant Speaker Pro-Tempore</p></div>
      <div><h3>Fred Allen</h3><p>Assistant Speaker Pro-Tempore</p></div>
      <div><h3>Les Warren</h3><p>Assistant Speaker Pro-Tempore</p></div>
      <div><h3>Kendra Moore</h3><p>Assistant Speaker Pro-Tempore</p></div>
      <div><h3>Howard M. Beaty, Jr.</h3><p>Majority Leader</p></div>
      <div><h3>Stetson Painter</h3><p>Majority Whip</p></div>
      <div><h3>Andrew Collins</h3><p>Minority Leader</p></div>
      <div><h3>Denise Garner</h3><p>Minority Whip</p></div>
    `;
    const arRes = parseChamberLeaders(requireSource('ar-house'), arHtml, arRoster);
    expect(arRes.leaders).toHaveLength(9);
    expect(arRes.unlinked).toEqual([]);

    // 3 & 4. Kentucky shared page (8 Senate + 8 House; Reggie/Reginald + cross-chamber Wilson/Thomas/Nemes)
    const kyRoster: ChamberRosterMember[] = [
      member('31', 'upper', 'Robert Stivers'),
      member('32', 'upper', 'David Givens'),
      member('33', 'upper', 'Max Wise'),
      member('34', 'upper', 'Robby Mills'),
      member('35', 'upper', 'Mike Wilson'),
      member('36', 'upper', 'Gerald Neal'),
      member('37', 'upper', 'Reggie Thomas', 'Reggie', 'Thomas'),
      member('38', 'upper', 'Cassie Armstrong', 'Cassie', 'Armstrong'),
      member('39', 'lower', 'David Osborne'),
      member('40', 'lower', 'David Meade'),
      member('41', 'lower', 'Steven Rudy'),
      member('42', 'lower', 'Suzanne Miles'),
      member('43', 'lower', 'Jason Nemes'),
      member('44', 'lower', 'Pamela Stevenson'),
      member('45', 'lower', 'Lindsey Burke'),
      member('46', 'lower', 'Joshua Watkins'),
      member('47', 'lower', 'Nick Wilson'),
      member('48', 'lower', 'Walker Thomas'),
      member('49', 'upper', 'Mike Nemes'),
    ];
    const kyHtml = `
      <div><span>Robert Stivers</span><span>Senate President</span></div>
      <div><span>David P. Givens</span><span>President Pro Tempore</span></div>
      <div><span>Max Wise</span><span>Majority Floor Leader</span></div>
      <div><span>Robby Mills</span><span>Majority Caucus Chair</span></div>
      <div><span>Mike Wilson</span><span>Majority Whip</span></div>
      <div><span>Gerald A. Neal</span><span>Minority Floor Leader</span></div>
      <div><span>Reginald L. Thomas</span><span>Minority Caucus Chair</span></div>
      <div><span>Cassie Chambers Armstrong</span><span>Minority Whip</span></div>
      <div><span>David W. Osborne</span><span>Speaker of the House</span></div>
      <div><span>David Meade</span><span>Speaker Pro Tempore</span></div>
      <div><span>Steven Rudy</span><span>Majority Floor Leader</span></div>
      <div><span>Suzanne Miles</span><span>Majority Caucus Chair</span></div>
      <div><span>Jason Nemes</span><span>Majority Whip</span></div>
      <div><span>Pamela Stevenson</span><span>Minority Floor Leader</span></div>
      <div><span>Lindsey Burke</span><span>Minority Caucus Chair</span></div>
      <div><span>Joshua Watkins</span><span>Minority Whip</span></div>
    `;
    const kySenRes = parseChamberLeaders(requireSource('ky-senate'), kyHtml, kyRoster);
    const kyHseRes = parseChamberLeaders(requireSource('ky-house'), kyHtml, kyRoster);
    expect(kySenRes.leaders).toHaveLength(8);
    expect(kyHseRes.leaders).toHaveLength(8);
    expect(kySenRes.unlinked).toEqual([]);
    expect(kyHseRes.unlinked).toEqual([]);
    expect(kySenRes.leaders.find((l) => l.rawTitle === 'Minority Caucus Chair')?.memberName).toBe(
      'Reggie Thomas',
    );
    expect(kyHseRes.leaders.find((l) => l.rawTitle === 'Majority Whip')?.memberName).toBe(
      'Jason Nemes',
    );

    // 5. Michigan Senate (19 member titles; non-member Lieutenant Governor Garlin Gilchrist II excluded)
    const miRoster: ChamberRosterMember[] = [
      member('51', 'upper', 'Jeremy Moss'),
      member('52', 'upper', 'Erika Geiss'),
      member('53', 'upper', 'John Cherry'),
      member('54', 'upper', 'Winnie Brinks'),
      member('55', 'upper', 'Darrin Camilleri'),
      member('56', 'upper', 'Sam Singh'),
      member('57', 'upper', 'Jeff Irwin'),
      member('58', 'upper', 'Dayna Polehanki'),
      member('59', 'upper', 'Veronica Klinefelt'),
      member('60', 'upper', 'Mallory McMorrow'),
      member('61', 'upper', 'Mary Cavanagh'),
      member('62', 'upper', 'Aric Nesbitt'),
      member('63', 'upper', 'Rick Outman'),
      member('64', 'upper', 'Dan Lauwers'),
      member('65', 'upper', 'Lana Theis'),
      member('66', 'upper', 'Kevin Daley'),
      member('67', 'upper', 'Jim Runestad'),
      member('68', 'upper', 'Roger Victory'),
      member('69', 'upper', 'Mark Huizenga'),
    ];
    const miHtml = `
      <div><span>Garlin Gilchrist II</span><span>President</span></div>
      <div><span>Jeremy Moss</span><span>President Pro Tempore</span></div>
      <div><span>Erika Geiss</span><span>Assistant President Pro Tempore</span></div>
      <div><span>John Cherry</span><span>Assistant President Pro Tempore</span></div>
      <h2>Majority Caucus – Senate Democrats</h2>
      <div><span>Winnie Brinks</span><span>Majority Leader</span></div>
      <div><span>Darrin Camilleri</span><span>Assistant Majority Leader</span></div>
      <div><span>Sam Singh</span><span>Majority Floor Leader</span></div>
      <div><span>Jeff Irwin</span><span>Assistant Majority Floor Leader</span></div>
      <div><span>Dayna Polehanki</span><span>Majority Caucus Chairperson</span></div>
      <div><span>Veronica Klinefelt</span><span>Assistant Majority Caucus Chairperson</span></div>
      <div><span>Mallory McMorrow</span><span>Majority Whip</span></div>
      <div><span>Mary Cavanagh</span><span>Assistant Majority Whip</span></div>
      <h2>Minority Caucus - Senate Republicans</h2>
      <div><span>Aric Nesbitt</span><span>Minority Leader</span></div>
      <div><span>Rick Outman</span><span>Assistant Minority Leader</span></div>
      <div><span>Dan Lauwers</span><span>Minority Floor Leader</span></div>
      <div><span>Lana Theis</span><span>Assistant Minority Floor Leader</span></div>
      <div><span>Kevin Daley</span><span>Minority Caucus Chairperson</span></div>
      <div><span>Jim Runestad</span><span>Assistant Minority Caucus Chairperson</span></div>
      <div><span>Roger Victory</span><span>Minority Whip</span></div>
      <div><span>Mark E. Huizenga</span><span>Assistant Minority Whip</span></div>
    `;
    const miRes = parseChamberLeaders(requireSource('mi-senate'), miHtml, miRoster);
    expect(miRes.leaders).toHaveLength(19);
    expect(miRes.unlinked).toEqual([]);
    expect(miRes.nonMemberExcluded).toBe(1);

    const total =
      maRes.leaders.length +
      arRes.leaders.length +
      kySenRes.leaders.length +
      kyHseRes.leaders.length +
      miRes.leaders.length;
    expect(total).toBe(57);
  });
});

describe('special formats, holds, designate roles, and non-member exclusions', () => {
  it('parses Oklahoma House __NEXT_DATA__ leaderships while skipping committee posts', () => {
    const okRoster = [
      member('71', 'lower', 'Kyle Hilbert'),
      member('72', 'lower', 'Stacy Jo Adams', 'Stacy Jo', 'Adams'),
    ];
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: {
        pageProps: {
          selectedLegislature: { attributes: { title: '61st Legislature' } },
          members: {
            legislatureMembers: [
              {
                attributes: {
                  firstName: 'Kyle',
                  lastName: 'Hilbert',
                  title: 'Speaker',
                  leaderships: {
                    data: [
                      {
                        attributes: {
                          labelRole: {
                            data: { attributes: { name: 'Appropriations Committee Chair' } },
                          },
                        },
                      },
                    ],
                  },
                },
              },
              {
                attributes: {
                  firstName: 'Stacy Jo',
                  lastName: 'Adams',
                  leaderships: {
                    data: [
                      {
                        attributes: {
                          labelRole: { data: { attributes: { name: 'Assistant Majority Whip' } } },
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
        },
      },
    })}</script>`;
    const source = requireSource('ok-house');
    const parsed = parseChamberLeaders(source, html, okRoster);
    expect(parsed.pageSession).toBe('new');
    expect(parsed.leaders).toHaveLength(2);
    expect(parsed.leaders.map((l) => l.rawTitle)).toEqual(['Speaker', 'Assistant Majority Whip']);

    const decision = derivePresidingOfficer(source, parsed, {
      priorSessionStart: '2025-02-03',
      observedOn: '2026-12-27',
    });
    expect(decision).toMatchObject({
      allowed: true,
      session: 'new',
      entry: { chamber: 'ok-house', from: '2027-02-01', to: null },
    });
  });

  it('parses Florida Senate 2026-2028 President and Nevada Speaker - Designate', () => {
    const flRoster = [member('81', 'upper', 'Jim Boyd')];
    const flHtml = `<div>Term: 2026-2028 (President Boyd)</div><tr><td>Boyd, Jim</td><td>President</td><td>20</td></tr>`;
    const flSource = requireSource('fl-senate');
    const flParsed = parseChamberLeaders(flSource, flHtml, flRoster);
    expect(flParsed.pageSession).toBe('new');
    expect(flParsed.leaders[0]?.memberName).toBe('Jim Boyd');

    const nvRoster = [member('82', 'lower', 'Elaine Marzola')];
    const nvHtml = `<div><span>Marzola, Elaine H.</span><span>Speaker - Designate</span></div>`;
    const nvSource = requireSource('nv-house');
    const nvParsed = parseChamberLeaders(nvSource, nvHtml, nvRoster);
    expect(nvParsed.leaders[0]).toMatchObject({
      memberName: 'Elaine Marzola',
      presidingRole: 'speaker',
      designate: true,
    });
    const nvDec = derivePresidingOfficer(nvSource, nvParsed, {
      priorSessionStart: '2025-02-01',
      observedOn: '2026-12-27',
    });
    expect(nvDec).toMatchObject({
      allowed: true,
      session: 'new',
      entry: { from: '2027-02-01', to: null },
    });
  });

  it('supports surname-only matching on Missouri Senate only when unique', () => {
    const moRoster = [
      member('91', 'upper', "Cindy O'Laughlin", 'Cindy', "O'Laughlin"),
      member('92', 'upper', 'John Smith'),
      member('93', 'upper', 'Jane Smith'),
    ];
    const moHtml = `<div>President Pro Tempore - O'Laughlin</div><div>Majority Leader - Smith</div>`;
    const parsed = parseChamberLeaders(requireSource('mo-senate'), moHtml, moRoster);
    expect(parsed.leaders.map((l) => l.memberName)).toEqual(["Cindy O'Laughlin"]);
    expect(parsed.unlinked).toHaveLength(1);
    expect(parsed.unlinked[0]?.candidateText).toBe('Smith');
  });

  it('excludes non-member Lieutenant Governor in Mississippi Senate XML and holds RI/HI House', () => {
    const msRoster = [member('101', 'lower', 'Jason White'), member('102', 'upper', 'Dean Kirby')];
    const msSenateXml = `<LEGISLATURE><CHAIR_TITLE>President of the Senate</CHAIR_TITLE><CHAIR_NAME>Delbert Hosemann</CHAIR_NAME><PROTEMP_TITLE>President Pro Tempore</PROTEMP_TITLE><PROTEMP_NAME>Dean Kirby</PROTEMP_NAME></LEGISLATURE>`;
    const msSenSource = requireSource('ms-senate');
    const msSenParsed = parseChamberLeaders(msSenSource, msSenateXml, msRoster);
    expect(msSenParsed.nonMemberExcluded).toBe(1);
    expect(msSenParsed.leaders.map((l) => l.memberName)).toEqual(['Dean Kirby']);
    expect(
      derivePresidingOfficer(msSenSource, msSenParsed, {
        priorSessionStart: '2024-01-02',
        observedOn: '2026-12-27',
      }),
    ).toEqual({ allowed: false, reason: 'lieutenant_governor' });

    const hiHouseSource = requireSource('hi-house');
    const hiParsed = parseChamberLeaders(hiHouseSource, 'Speaker: Scott K. Saiki', []);
    expect(hiParsed.held).toBe(true);
    expect(hiParsed.leaders).toEqual([]);
    expect(
      derivePresidingOfficer(hiHouseSource, hiParsed, {
        priorSessionStart: '2025-01-15',
        observedOn: '2026-12-27',
      }),
    ).toEqual({ allowed: false, reason: 'source_held' });
  });

  it('strips phone numbers and email addresses from extracted titles (zero PII)', () => {
    const mdRoster = [member('111', 'lower', 'Joseline Peña-Melnyk', 'Joseline', 'Peña-Melnyk')];
    const mdHtml = `<div><span>Joseline Peña-Melnyk</span><span>Speaker (410) 841-3800 speaker@example.gov</span></div>`;
    const parsed = parseChamberLeaders(requireSource('md-house'), mdHtml, mdRoster);
    expect(parsed.leaders).toHaveLength(1);
    expect(parsed.leaders[0]?.rawTitle).toBe('Speaker');
  });
});
