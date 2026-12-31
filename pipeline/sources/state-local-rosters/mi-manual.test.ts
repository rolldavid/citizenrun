import { describe, expect, it } from 'vitest';
import {
  MI_MANUAL,
  MI_MANUAL_SBOE,
  MI_MANUAL_UNIVERSITIES,
  MI_MSU_TRUSTEES_URL,
  mergeMichiganManualWithMsuLive,
  michiganWinnerOffice,
  parseMichiganManualSboePages,
  parseMichiganManualUniversityPages,
  parseMsuTrusteesHtml,
  parseWsuGovernorDetailHtml,
  parseWsuGovernorsIndexHtml,
  readMichiganElectionPages,
  readMichiganManual,
} from './mi-manual.ts';
import type { PdfItem } from './va.ts';
import type { RunContext } from '../../lib/runner.ts';

const day = '2026-12-17';
const item = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 10 });

function pages() {
  const doc: PdfItem[][] = Array.from({ length: 17 }, () => []);
  doc[0] = [
    item(66, 612, 'COUNTY OFFICERS ELECTED IN NOVEMBER 2024'),
    item(61, 597, 'County'),
    item(61, 579, 'Alcona'),
    item(176, 581, 'Board of Commissioners –'),
    item(280, 581, 'Alex Example, Sam Sample'),
    item(176, 570, 'Road Commissioner –'),
    item(261, 570, 'Taylor Sample'),
    item(176, 560, 'Sheriff –'),
    item(240, 560, 'Example'),
    item(215, 560, 'Alex'),
    item(176, 550, 'Clerk –'),
    item(206, 550, 'Casey Example'),
    item(176, 540, 'Register of Deeds –'),
    item(260, 540, 'Casey Example'),
    item(61, 490, 'Fixture'),
    item(176, 492, 'County Executive –'),
    item(263, 492, 'Robin Example, Jr.'),
    item(176, 480, 'Sheriff –'),
    item(215, 480, 'Sam Sample'),
    item(176, 470, 'Water Resources Commissioner –'),
    item(305, 470, 'Taylor Sample'),
  ];
  for (let n = 0; n < 80; n++) {
    const county = 'Sample' + String.fromCharCode(65 + Math.floor(n / 26), 65 + (n % 26));
    const y = 595 - 90 * (n % 6);
    doc[1 + Math.floor(n / 6)]?.push(
      item(61, y, county),
      item(176, y - 22, 'Sheriff –'),
      item(217, y - 22, 'Robin Sample'),
    );
  }
  doc[16] = [
    item(61, 595, 'Wexford'),
    item(176, 566, 'Clerk –'),
    item(208, 566, 'Pat Sample'),
    item(87, 391, 'Election results as reported by the counties.'),
  ];
  return doc;
}

function evidence() {
  const result = readMichiganElectionPages(pages(), day);
  if (result.kind !== 'ok') throw Error('Missing evidence');
  return result.winners;
}

describe('Michigan Manual county election evidence', () => {
  it('preserves the election month and county across adjacent sections without claiming an incumbent', () => {
    const entries = evidence();
    expect(entries).toHaveLength(87);
    expect(entries[0]).toEqual({
      state: 'MI',
      county: 'Alcona County',
      officeTitle: 'Sheriff',
      winner: 'Alex Example',
      electionMonth: '2024-11',
      readOn: day,
      quote: 'Sheriff – Alex Example',
      sourceUrl: MI_MANUAL.url + '#page=1',
      possibleCombinedOffice: false,
    });
    expect(entries[3]).toMatchObject({
      county: 'Fixture County',
      officeTitle: 'County Executive',
      winner: 'Robin Example, Jr.',
    });
    expect(entries[4]).toMatchObject({ county: 'Fixture County', winner: 'Sam Sample' });
    expect(entries.at(-1)).toMatchObject({
      county: 'Wexford County',
      sourceUrl: MI_MANUAL.url + '#page=17',
    });
    expect(readMichiganElectionPages(pages(), '2027-01-01')).toMatchObject({
      kind: 'ok',
      winners: expect.arrayContaining([expect.objectContaining({ electionMonth: '2024-11' })]),
    });
  });
  it('requires one exact existing seat and withholds potential combined offices', () => {
    const [sheriff, clerk, deeds, executive, , water] = evidence();
    if (!sheriff || !clerk || !deeds || !executive || !water) throw Error('Missing fixture');
    const office = {
      state: 'MI',
      county: 'Alcona County',
      title: 'Alcona County Sheriff',
      slug: 'sheriff',
      seats: 1,
      placeholder: false,
    };
    expect(michiganWinnerOffice(sheriff, [office])).toBe('sheriff');
    expect(
      michiganWinnerOffice({ ...sheriff, officeTitle: 'Prosecuting Attorney' }, [
        { ...office, title: 'Alcona County Prosecuting Attorney' },
      ]),
    ).toBeNull();
    for (const change of [
      { state: 'WI' },
      { county: 'Fixture County' },
      { title: 'Fixture County Sheriff' },
      { seats: 2 },
      { placeholder: true },
    ])
      expect(michiganWinnerOffice(sheriff, [{ ...office, ...change }])).toBeNull();
    expect(michiganWinnerOffice(sheriff, [office, { ...office, slug: 'other' }])).toBeNull();
    for (const entry of [clerk, deeds]) {
      expect(entry.possibleCombinedOffice).toBe(true);
      expect(
        michiganWinnerOffice(entry, [{ ...office, title: 'Alcona County ' + entry.officeTitle }]),
      ).toBeNull();
    }
    const other = {
      ...office,
      county: 'Fixture County',
      slug: 'executive',
      title: 'Fixture County Executive',
    };
    expect(michiganWinnerOffice(executive, [other])).toBe('executive');
    expect(
      michiganWinnerOffice(water, [{ ...other, title: 'Fixture County Drain Commissioner' }]),
    ).toBeNull();
  });
  it('rejects missing headings, duplicated roles, unreadable winners and contact details', () => {
    for (const raw of [
      'Vacant Office',
      'Robin Sample 555',
      'Sam Example, Taylor Sample',
      'Sample',
      'Casey Example @invalid',
    ]) {
      const doc = pages();
      doc[0]?.push(item(176, 525, 'Treasurer –'), item(215, 525, raw));
      expect(readMichiganElectionPages(doc, day)).toEqual({ kind: 'format' });
    }
    for (const remove of [
      'Alcona',
      'Fixture',
      'COUNTY OFFICERS ELECTED IN NOVEMBER 2024',
      'Election results as reported by the counties.',
    ])
      expect(
        readMichiganElectionPages(
          pages().map((page) => page.filter((t) => t.str !== remove)),
          day,
        ).kind,
      ).toBe('format');
    const doc = pages();
    doc[0]?.push(item(176, 525, 'Sheriff –'), item(215, 525, 'Blake Sample'));
    expect(readMichiganElectionPages(doc, day).kind).toBe('format');
    expect(readMichiganElectionPages(pages().slice(0, -1), day).kind).toBe('format');
  });
  it('fails closed before parsing a changed document', async () => {
    const context = {
      today: day,
      fetcher: {
        fetch: () => Promise.resolve({ kind: 'ok', finalUrl: MI_MANUAL.url, cacheKey: 'fixture' }),
      },
      bucket: { getBytes: () => Promise.resolve(new Uint8Array([1])) },
    } as unknown as RunContext;
    expect(await readMichiganManual(context)).toEqual({ kind: 'format' });
  });
});

function manualBoardRow(y: number, left: string, date: string): PdfItem[] {
  return [
    { x: 97, y, str: left, width: 120 },
    { x: 225, y, str: '. . . . . . . . . .', width: 80 },
    { x: 315, y, str: date, width: 60 },
  ];
}

function sboeFixturePages(): PdfItem[][] {
  return [
    [
      item(135, 355, 'STATE BOARD OF EDUCATION'),
      item(316, 334, 'Term expires'),
      { x: 97, y: 325, str: 'Pamela Pugh,', width: 45 },
      { x: 145, y: 325, str: 'President', width: 25 },
      { x: 171, y: 325, str: ', Saginaw', width: 28 },
      { x: 201, y: 325, str: '. . . . . . . . .', width: 100 },
      { x: 315, y: 325, str: 'J', width: 3 },
      { x: 318, y: 325, str: 'an', width: 7 },
      { x: 325, y: 325, str: '.', width: 2 },
      { x: 329, y: 325, str: '1, 2031', width: 30 },
      ...manualBoardRow(
        316,
        'Ellen Cogen Lipton, Co-Vice President, Huntington Woods',
        'Jan. 1, 2029',
      ),
      ...manualBoardRow(306, 'Tiffany Tilley, Co-Vice President, West Bloomfield', 'Jan. 1, 2027'),
      ...manualBoardRow(297, 'Marshall Bullock II, Treasurer, Detroit', 'Jan. 1, 2029'),
      ...manualBoardRow(288, 'Tom McMillin, Oakland Township', 'Jan. 1, 2033'),
      ...manualBoardRow(278, 'Judith Pritchett, Secretary, Washington Township', 'Jan. 1, 2027'),
      ...manualBoardRow(269, 'Mitchell Robinson, NASBE Delegate, Okemos', 'Jan. 1, 2031'),
      ...manualBoardRow(260, 'Nikki Snyder, Goodrich', 'Jan. 1, 2033'),
      item(207, 240, 'ex officio'),
      item(175, 226, 'Gretchen Whitmer, Governor'),
      item(139, 215, 'Michael F. Rice, Superintendent of Public Instruction'),
    ],
  ];
}

function universityFixturePages(): PdfItem[][] {
  return [
    // Appointed university (must be ignored!)
    [
      item(190, 510, 'www.wmich.edu'),
      item(161, 262, 'BOARD OF TRUSTEES'),
      item(316, 252, 'Term expires'),
      ...manualBoardRow(243, 'Appointed Member One, Kalamazoo', 'Dec. 31, 2032'),
    ],
    // Michigan State University (8 elected trustees)
    [
      item(198, 510, 'www.msu.edu'),
      item(160, 255, 'BOARD OF TRUSTEES'),
      item(316, 245, 'Term expires'),
      ...manualBoardRow(236, 'Kelly Tebay, Pittsfield Township (Chair)', 'Jan. 1, 2027'),
      ...manualBoardRow(227, 'Brianna T. Scott, Muskegon (Vice Chair)', 'Jan. 1, 2027'),
      ...manualBoardRow(218, 'Rema Vassar, Detroit', 'Jan. 1, 2029'),
      ...manualBoardRow(209, 'Dennis Denno, East Lansing', 'Jan. 1, 2031'),
      ...manualBoardRow(200, 'Renee Knake Jefferson, East Lansing', 'Jan. 1, 2029'),
      ...manualBoardRow(191, 'Sandy Pierce, Northville', 'Jan. 1, 2029'),
      ...manualBoardRow(182, 'Rebecca Bahar Cook, East Lansing', 'Jan. 1, 2033'),
      ...manualBoardRow(173, 'Mike Balow, Plymouth Township', 'Jan. 1, 2033'),
      item(167, 160, 'Kevin Guskiewicz, Ph.D., President'),
    ],
    // University of Michigan (8 elected regents)
    [
      item(194, 510, 'www.umich.edu'),
      item(162, 262, 'BOARD OF REGENTS'),
      item(316, 252, 'Term expires'),
      ...manualBoardRow(243, 'Jordan B. Acker, Ann Arbor', 'Jan. 1, 2027'),
      ...manualBoardRow(234, 'Michael J. Behm, Grand Blanc', 'Jan. 1, 2031'),
      ...manualBoardRow(225, 'Mark J. Bernstein, Ann Arbor', 'Jan. 1, 2029'),
      ...manualBoardRow(216, 'Paul W. Brown, Ann Arbor', 'Jan. 1, 2027'),
      ...manualBoardRow(207, 'Sarah Hubbard, Okemos', 'Jan. 1, 2029'),
      ...manualBoardRow(198, 'Denise Ilitch, Bingham Farms', 'Jan. 1, 2033'),
      ...manualBoardRow(189, 'Carl J. Meyers, Dearborn', 'Jan. 1, 2033'),
      ...manualBoardRow(180, 'Katherine E. White, Ann Arbor', 'Jan. 1, 2031'),
      item(143, 167, 'Domenico Grasso, Interim President and Ex Officio'),
    ],
    // Wayne State University (8 elected governors)
    [
      item(194, 510, 'www.wayne.edu'),
      item(152, 262, 'BOARD OF GOVERNORS'),
      item(316, 252, 'Term expires'),
      ...manualBoardRow(243, 'Danielle Atkinson, Royal Oak', 'Dec. 31, 2030'),
      ...manualBoardRow(234, 'Bryan C. Barnhill II, Detroit', 'Dec. 31, 2026'),
      ...manualBoardRow(225, 'Michael J. Busuito, Troy', 'Dec. 31, 2032'),
      ...manualBoardRow(216, 'Marilyn Jean Kelly, Bloomfield Hills', 'Dec. 31, 2030'),
      ...manualBoardRow(207, 'Anil Kumar, Bloomfield Hills', 'Dec. 31, 2026'),
      ...manualBoardRow(198, 'Terri Lynn Land, Byron Center', 'Dec. 31, 2028'),
      ...manualBoardRow(189, 'Sunny Reddy, Bloomfield Hills', 'Dec. 31, 2032'),
      ...manualBoardRow(180, 'Shirley Stancato, Detroit', 'Dec. 31, 2028'),
      item(162, 167, 'Dr. Kimberly Andrews Espy, President'),
    ],
  ];
}

describe('Michigan Manual statewide education boards reader', () => {
  it('parses all 32 elected members across the four boards, drops hometowns, and excludes appointed/ex-officio officers', () => {
    const sboe = parseMichiganManualSboePages(sboeFixturePages(), '2026-12-27');
    expect(sboe.kind).toBe('ok');
    if (sboe.kind !== 'ok') return;
    expect(sboe.members).toHaveLength(8);
    expect(sboe.members[0]).toMatchObject({
      templateKey: 'state-board-of-education',
      role: 'President',
      termEnd: '2031-01-01',
      statutoryTermEnd: '2031-01-01',
      sourceUrl: `${MI_MANUAL_SBOE.url}#page=1`,
    });
    expect(sboe.members[0]?.holder.full).toBe('Pamela Pugh');
    expect(sboe.members.some((m) => /Whitmer|Rice/i.test(m.holder.full))).toBe(false);
    // Hometowns must never appear in holder names or quotes.
    expect(JSON.stringify(sboe.members)).not.toMatch(/Saginaw|Huntington Woods|Goodrich/i);

    const univ = parseMichiganManualUniversityPages(universityFixturePages(), '2026-12-27');
    expect(univ.kind).toBe('ok');
    if (univ.kind !== 'ok') return;
    expect(univ.members).toHaveLength(24);
    expect(
      univ.members.filter((m) => m.templateKey === 'university-of-michigan-regents'),
    ).toHaveLength(8);
    expect(
      univ.members.filter((m) => m.templateKey === 'michigan-state-university-trustees'),
    ).toHaveLength(8);
    expect(
      univ.members.filter((m) => m.templateKey === 'wayne-state-university-governors'),
    ).toHaveLength(8);
    // Appointed universities and ex-officio presidents are excluded.
    expect(JSON.stringify(univ.members)).not.toMatch(
      /Appointed Member|Guskiewicz|Grasso|Espy|Ann Arbor|Royal Oak/i,
    );
    // Wayne State Dec 31 dates map to Jan 1 statutory boundary under MCL 168.289.
    const barnhill = univ.members.find((m) => m.holder.full === 'Bryan C. Barnhill II');
    expect(barnhill).toMatchObject({
      termEnd: '2026-12-31',
      statutoryTermEnd: '2027-01-01',
      sourceUrl: `${MI_MANUAL_UNIVERSITIES.url}#page=4`,
    });
  });

  it('cross-checks live MSU trustees without seating 2035 terms before Jan 1, 2027, and parses WSU pages stripping emails', () => {
    const univ = parseMichiganManualUniversityPages(universityFixturePages(), '2026-12-27');
    if (univ.kind !== 'ok') throw new Error('expected ok');

    const msuHtml = `
      <div>
        <div class="card"><h3>Rebecca Bahar-Cook (D)</h3><div><p>Term ends Jan. 1, 2033</p></div></div>
        <div class="card"><h3>Mike Balow</h3><div><p>Republican</p><p>Term ends Jan. 1, 2033</p></div></div>
        <div class="card"><h3>Dennis Denno</h3><div><p>Democratic</p><p>Term ends Jan. 1, 2031</p></div></div>
        <div class="card"><h3>Renee Knake Jefferson</h3><div><p>Vice Chair | Term ends Jan. 1, 2031</p></div></div>
        <div class="card"><h3>Sandy Pierce</h3><div><p>Term ends Jan. 1, 2029</p></div></div>
        <div class="card"><h3>Brianna T. Scott</h3><div><p>Chair | Term ends Jan. 1, 2035</p></div></div>
        <div class="card"><h3>Kelly Tebay</h3><div><p>Term ends Jan. 1, 2035</p></div></div>
        <div class="card"><h3>Rema Vassar</h3><div><p>Term ends Jan. 1, 2029</p></div></div>
      </div>
    `;
    const msuLive = parseMsuTrusteesHtml(msuHtml, '2026-12-27', MI_MSU_TRUSTEES_URL);
    expect(msuLive.kind).toBe('ok');
    if (msuLive.kind !== 'ok') return;
    expect(msuLive.members.find((m) => m.holder.full === 'Rebecca Bahar-Cook')?.party).toBe(
      'democratic',
    );
    expect(msuLive.members.find((m) => m.holder.full === 'Mike Balow')?.party).toBe('republican');
    expect(msuLive.members.find((m) => m.holder.full === 'Dennis Denno')?.party).toBe('democratic');
    expect(msuLive.members.find((m) => m.holder.full === 'Sandy Pierce')?.party).toBeNull();

    const beforeJan1 = mergeMichiganManualWithMsuLive(univ.members, msuLive.members, '2026-12-27');
    const jefferson = beforeJan1.find((m) => m.holder.full === 'Renee Knake Jefferson');
    expect(jefferson?.termEnd).toBe('2031-01-01');
    // Re-elected incumbents keep 2027-01-01 term end until Jan 1, 2027.
    expect(beforeJan1.find((m) => m.holder.full === 'Kelly Tebay')?.termEnd).toBe('2027-01-01');
    expect(beforeJan1.find((m) => m.holder.full === 'Brianna T. Scott')?.termEnd).toBe(
      '2027-01-01',
    );

    const onJan1 = mergeMichiganManualWithMsuLive(univ.members, msuLive.members, '2027-01-01');
    expect(onJan1.find((m) => m.holder.full === 'Kelly Tebay')?.termEnd).toBe('2035-01-01');
    expect(onJan1.find((m) => m.holder.full === 'Brianna T. Scott')?.termEnd).toBe('2035-01-01');

    const wsuIndexHtml = `
      <a href="/members/barnhill" aria-labelledby="promo-1">Bryan C. Barnhill II</a>
      <a href="/atkinson" aria-labelledby="promo-2">Danielle Atkinson</a>
      <a href="/pdf/bylaws.pdf" aria-labelledby="promo-3">Bylaws</a>
    `;
    expect(parseWsuGovernorsIndexHtml(wsuIndexHtml)).toEqual([
      'https://bog.wayne.edu/members/barnhill',
      'https://bog.wayne.edu/atkinson',
    ]);

    const wsuDetailHtml = `
      <h1>Bryan C. Barnhill II</h1>
      <p>Chair</p>
      <p>Elected November 2018<br>Term of Office: January 1, 2019 - December 31, 2026<br>Democrat<br><a href="mailto:gx5460@wayne.edu">gx5460@wayne.edu</a></p>
    `;
    const parsedWsu = parseWsuGovernorDetailHtml(
      wsuDetailHtml,
      'https://bog.wayne.edu/members/barnhill',
      '2026-12-27',
    );
    expect(parsedWsu).toMatchObject({
      templateKey: 'wayne-state-university-governors',
      role: 'Chair',
      party: 'democratic',
      termEnd: '2026-12-31',
      statutoryTermEnd: '2027-01-01',
    });
    expect(JSON.stringify(parsedWsu)).not.toContain('gx5460@wayne.edu');
  });
});
