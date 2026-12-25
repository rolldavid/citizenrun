import { describe, expect, it } from 'vitest';
import {
  canReleaseHeldTribalLeader,
  computeNextTribalElectionFromRule,
  matchesFederalLeader,
  parseBiaTermLength,
  parseItcaArizonaTribeHtml,
  parseOregonCisTribePages,
  parseOuOklahomaTribesHtml,
  parseTribalCouncilBareHtml,
  parseTribalCouncilHtml,
} from './tribal-councils.ts';

describe('tribal-councils', () => {
  it('parses tribal council HTML with titles, stops at other boards, marks expired terms unconfirmed, and blocks bad OIDs', () => {
    expect(parseTribalCouncilHtml('<p>Board</p>', { oid: 577 }).kind).toBe('rejected_bad_page');
    expect(parseTribalCouncilHtml('<p>Board</p>', { oid: 523 }).kind).toBe('held_old_roster');

    const html = `
      <html>
        <head><meta property="article:modified_time" content="2026-12-10T12:00:00Z" /></head>
        <body>
          <h1>Tribal Council</h1>
          <p>Chairman</p><p>Thomas Eagle</p><p>Term expires 2025</p>
          <p>Vice Chairman</p><p>Maria Standing</p>
          <p>Secretary</p><p>David Redhawk</p>
          <p>Council Member</p><p>Elena Running</p>
          <h2>Gaming Commission</h2>
          <p>Chairman</p><p>Other Person</p>
        </body>
      </html>`;

    const parsed = parseTribalCouncilHtml(html, { readOn: '2026-12-24' });
    expect(parsed.kind).toBe('ok');
    expect(parsed.stoppedAtOtherBoard).toBe(true);
    expect(parsed.pageModifiedDate).toBe('2026-12-10');
    expect(
      parsed.members.map((m) => [m.name, m.title, m.isHeadTitle, m.termUnconfirmedSince]),
    ).toEqual([
      ['Thomas Eagle', 'Chairman', true, '2025'],
      ['Maria Standing', 'Vice Chairman', false, null],
      ['David Redhawk', 'Secretary', false, null],
      ['Elena Running', 'Council Member', false, null],
    ]);
  });

  it('parses untitled council lists under headings and matches federal leaders on first+last only', () => {
    const bareHtml = `
      <h2>Tribal Council Members</h2>
      <p>Joseph Redcloud</p>
      <p>Sarah Whitehorse</p>
      <p>Daniel Blackbear</p>
      <h3>Staff</h3>
      <p>Jane Employee</p>`;

    expect(parseTribalCouncilBareHtml(bareHtml)).toEqual([
      'Joseph Redcloud',
      'Sarah Whitehorse',
      'Daniel Blackbear',
    ]);

    expect(matchesFederalLeader('Joseph', 'Red Cloud', 'Joseph Redcloud')).toBe(true);
    // Surname-only match with different first name MUST NOT match
    expect(matchesFederalLeader('Robert', 'Redcloud', 'Joseph Redcloud')).toBe(false);
  });

  it('enforces the strict 3-part release rule for held tribal leaders', () => {
    const members = [
      {
        name: 'Rickey Armstrong',
        title: 'President',
        isHeadTitle: true,
        termUnconfirmedSince: null,
      },
      {
        name: 'Jane Member',
        title: 'Council Member',
        isHeadTitle: false,
        termUnconfirmedSince: null,
      },
    ];

    // Seneca Nation guard: page changed BEFORE the Nov 10, 2026 election -> MUST NOT release
    expect(
      canReleaseHeldTribalLeader({
        federalFirst: 'Rickey',
        federalLast: 'Armstrong',
        electionDate: '2026-11-10',
        pageModifiedDate: '2026-03-09',
        members,
      }),
    ).toBe(false);

    // Undated page -> MUST NOT release
    expect(
      canReleaseHeldTribalLeader({
        federalFirst: 'Rickey',
        federalLast: 'Armstrong',
        electionDate: '2026-11-10',
        pageModifiedDate: null,
        members,
      }),
    ).toBe(false);

    // Same full name, HEAD title, modified AFTER election -> release allowed
    expect(
      canReleaseHeldTribalLeader({
        federalFirst: 'Rickey',
        federalLast: 'Armstrong',
        electionDate: '2026-11-10',
        pageModifiedDate: '2026-12-01',
        members,
      }),
    ).toBe(true);
  });

  it('handles OU Oklahoma blocks, ITCA Arizona holds, and Oregon CIS repeated-commission & staff filtering', () => {
    const ouHtml = `
      <h2>Cherokee Nation</h2>
      <p>Leadership</p>
      <p>Principal Chief:</p><p>Chuck Hoskin Jr.</p>
      <p>Deputy Chief:</p><p>Bryan Warner</p>
      <p>Government Details</p>
      <h2>Euchee Tribe</h2>
      <p>Leadership</p>
      <p>Chief:</p><p>Some Leader</p>
      <p>Government Details</p>
      <h2>Osage Nation</h2>
      <p>Leadership</p>
      <p>Principal Chief:</p><p>Old Chief</p>
      <p>Government Details</p>`;

    const fed = new Map([
      ['cherokee nation', { first: 'Chuck', last: 'Hoskin' }],
      ['osage nation', { first: 'Geoffrey', last: 'Standing Bear' }],
    ]);
    const ou = parseOuOklahomaTribesHtml(ouHtml, fed);
    expect(ou[0]).toMatchObject({ tribeName: 'Cherokee Nation', heldReason: null });
    expect(ou[0]?.members).toHaveLength(2);
    expect(ou[1]).toMatchObject({
      tribeName: 'Euchee Tribe',
      heldReason: 'not_federally_recognized',
      members: [],
    });
    expect(ou[2]).toMatchObject({
      tribeName: 'Osage Nation',
      heldReason: 'head_mismatch',
      members: [],
    });

    // Arizona ITCA: hold Quechan; accept Zuni even with trailing comma
    expect(
      parseItcaArizonaTribeHtml('<p>Governor</p><p>Jordan Joaquin</p>', { tribeKey: 'quechan' })
        .held,
    ).toBe(true);
    const zuni = parseItcaArizonaTribeHtml(
      '<p>Governor</p><p>Arden Kucate,</p><p>Lt. Governor</p><p>Birdena Sanchez</p>',
      { tribeKey: 'zuni', federalFirst: 'Arden', federalLast: 'Kucate' },
    );
    expect(zuni.held).toBe(false);
    expect(zuni.members).toHaveLength(2);

    // Oregon CIS: strip commission member repeated on all 3 pages and drop Chief of Police
    const shared = '<p>Chair</p><p>Commission Person</p>';
    const orPages = parseOregonCisTribePages([
      {
        slug: 'coquille',
        html: `${shared}<p>Tribal Chair</p><p>Brenda Meade</p><p>Chief of Police</p><p>Officer One</p>`,
      },
      { slug: 'klamath', html: `${shared}<p>Chairman</p><p>William Ray</p>` },
      { slug: 'siletz', html: `${shared}<p>Chairman</p><p>Delores Pigsley</p>` },
    ]);
    expect(orPages.get('coquille')?.map((m) => m.name)).toEqual(['Brenda Meade']);
  });

  it('extracts BIA explicit term lengths and computes next elections from printed rules', () => {
    expect(parseBiaTermLength('Elected to a 3 year term in November')).toBe(3);
    expect(parseBiaTermLength('Elections held every two years in May')).toBeNull();

    expect(
      computeNextTribalElectionFromRule('1st Tuesday in June, odd numbered years', '2026-12-24'),
    ).toEqual({
      cycle: 'odd',
      nextDate: '2027-06-01',
      precision: 'day',
      quote: '1st Tuesday in June, odd numbered years',
    });

    expect(
      computeNextTribalElectionFromRule(
        'Tuesday after the 1st Monday in November, even years',
        '2026-12-24',
      ),
    ).toEqual({
      cycle: 'even',
      nextDate: '2028-11-07',
      precision: 'day',
      quote: 'Tuesday after the 1st Monday in November, even years',
    });

    expect(
      computeNextTribalElectionFromRule(
        'Annual election in May; Election Dates Vary',
        '2026-12-24',
      ),
    ).toEqual({
      cycle: 'every',
      nextDate: '2027-05',
      precision: 'month',
      quote: 'Annual election in May; Election Dates Vary',
    });

    // Ambiguous rules with no anchor year must return null
    expect(computeNextTribalElectionFromRule('Every other year in June', '2026-12-24')).toBeNull();
    expect(
      computeNextTribalElectionFromRule('Every three years in April', '2026-12-24'),
    ).toBeNull();
  });
});
