import { describe, expect, it } from 'vitest';
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { textKeys } from '../../../extract/grounding.ts';
import { extractHtmlText } from '../../text-html.ts';
import {
  parseKyEmeetingBoardRecords,
  parseNuxtSchoolBoardRoster,
  readSchoolBoardBlock,
} from './district-cms.ts';
import { AT_LARGE_LABEL, memberName, readMembers, roleOfTitle, seatLabelOf } from './members.ts';
import { termFromText } from './terms.ts';

const HELPERS = {
  memberName,
  seatLabelOf,
  roleOfTitle,
  atLargeLabel: AT_LARGE_LABEL,
};

function parse(html: string, url = 'https://fixture-usd.example.test/board') {
  const keys = textKeys(extractHtmlText(html));
  return readMembers(html, url, keys);
}

function parseBlock(
  html: string,
  url = 'https://fixture-csd.example.test/board-members',
  today = '2026-12-27',
) {
  const keys = textKeys(extractHtmlText(html));
  return readSchoolBoardBlock(load(html), url, keys, HELPERS, { today });
}

describe('school-board and special-district CMS parsers', () => {
  it('parses Finalsite constituent cards when role, seat, and term live in .fsBio / .fsRoles and discards PII', () => {
    const html = `<!doctype html><html><head><title>Board of Education | Fixture USD</title></head><body>
      <main>
        <h1>Board of Education</h1>
        <div class="fsElementContent">
          <div class="fsConstituentItem">
            <h3 class="fsFullName"><a class="fsConstituentProfileLink" href="/board/alpha">Alice Fixture</a></h3>
            <div class="fsRoles">Board President, Trustee Area 1 (2024–2028)</div>
            <div class="fsEmail"><a href="mailto:alice@fixture-usd.example.test">alice@fixture-usd.example.test</a></div>
            <div class="fsPhone">555-010-1001</div>
          </div>
          <div class="fsConstituentItem">
            <h3 class="fsFullName"><a class="fsConstituentProfileLink" href="/board/bravo">Robert Sample</a></h3>
            <div class="fsBio">Vice President, Trustee Area 2 — Term Expires Nov 2028</div>
            <div class="fsEmail">robert@fixture-usd.example.test</div>
          </div>
          <div class="fsConstituentItem">
            <h3 class="fsFullName">Carol Placeholder</h3>
            <div class="fsBio">Trustee Area 3 | 2022–2026</div>
          </div>
          <div class="fsConstituentItem">
            <h3 class="fsFullName">Dr. David Admin</h3>
            <div class="fsRoles">Superintendent of Schools</div>
          </div>
          <div class="fsConstituentItem">
            <h3 class="fsFullName">Eve Staffer</h3>
            <div class="fsRoles">Board Secretary</div>
          </div>
        </div>
      </main>
    </body></html>`;

    const result = parse(html);
    expect(result.family).toBe('district_cms');
    expect(result.members.map((m) => m.name.full)).toEqual([
      'Alice Fixture',
      'Robert Sample',
      'Carol Placeholder',
    ]);
    expect(result.members[0]).toMatchObject({
      seat: 'Area 1',
      termStart: '2024',
      termEnd: '2028',
      memberPage: 'https://fixture-usd.example.test/board/alpha',
    });
    expect(result.members[1]).toMatchObject({
      seat: 'Area 2',
      termEnd: '2028-11',
      memberPage: 'https://fixture-usd.example.test/board/bravo',
    });
    expect(result.members[2]).toMatchObject({
      seat: 'Area 3',
      termStart: '2022',
      termEnd: '2026',
    });
    for (const member of result.members) {
      expect(looksPersonal(member.quote)).toBe(false);
      expect(member.quote).not.toContain('@');
      expect(member.quote).not.toContain('555-010');
    }
  });

  it('parses Apptegy / Thrillshare staff-card school board pages and rejects staff sections', () => {
    const html = `<!doctype html><html><head><title>School Board - Fixture Public Schools</title></head><body>
      <main>
        <h1>School Board</h1>
        <div class="staff-grid">
          <div class="staff-card">
            <div class="staff-info">
              <div class="name">Frank Example</div>
              <div class="title">Board President | Subdistrict 1</div>
              <div class="bio">Term Expires: December 2028</div>
              <a class="email" href="mailto:fexample@fixture.example.test">fexample@fixture.example.test</a>
              <div class="phone">(555) 234-5678</div>
            </div>
          </div>
          <div class="staff-card">
            <div class="staff-info">
              <div class="name">Grace Specimen</div>
              <div class="title">Vice President, Subdistrict 2 (2024–2028)</div>
              <a class="email" href="mailto:gspecimen@fixture.example.test">Email</a>
            </div>
          </div>
          <div class="staff-card">
            <div class="staff-info">
              <div class="name">Henry Template</div>
              <div class="title">Board Member — Zone 5</div>
              <div class="bio">Term: 2023–2027</div>
            </div>
          </div>
          <div class="staff-card">
            <div class="staff-info">
              <div class="name">Irene Former</div>
              <div class="title">Former Board Member</div>
            </div>
          </div>
        </div>
        <h2>District Staff</h2>
        <div class="staff-card">
          <div class="staff-info">
            <div class="name">Jack Director</div>
            <div class="title">Director, Finance</div>
          </div>
        </div>
      </main>
    </body></html>`;

    const result = parse(html);
    expect(result.family).toBe('district_cms');
    expect(result.members.map((m) => m.name.full)).toEqual([
      'Frank Example',
      'Grace Specimen',
      'Henry Template',
    ]);
    expect(result.members.map((m) => m.seat)).toEqual(['Subdistrict 1', 'Subdistrict 2', 'Zone 5']);
    expect(result.members[0]?.termEnd).toBe('2028-12');
    expect(result.members[1]?.termStart).toBe('2024');
    expect(result.members[1]?.termEnd).toBe('2028');
    expect(result.members[2]?.termStart).toBe('2023');
    expect(result.members[2]?.termEnd).toBe('2027');
    for (const member of result.members) {
      expect(looksPersonal(member.quote)).toBe(false);
    }
  });

  it('rejects Apptegy staff directories with no governing-body heading', () => {
    const html = `<!doctype html><html><head><title>Staff Directory | Fixture High School</title></head><body>
      <main>
        <h1>Staff Directory</h1>
        <div class="staff-card"><div class="staff-info"><div class="name">Alice Fixture</div><div class="title">Athletics Director</div></div></div>
        <div class="staff-card"><div class="staff-info"><div class="name">Robert Sample</div><div class="title">Band Director</div></div></div>
      </main>
    </body></html>`;

    const result = parse(html);
    expect(result.members).toEqual([]);
  });

  it('parses Blackboard / Edlio / ParentSquare member cards and semantic article bio cards', () => {
    const html = `<!doctype html><html><head><title>Board of Directors | Fixture Water District</title></head><body>
      <main>
        <h1>Fixture Water District Board of Directors</h1>
        <article>
          <h3>Karen Fixture</h3>
          <p>President, Director, Division 1 — Term Expires Nov 2028</p>
          <p>Karen has served the valley community for ten years working on regional water planning and conservation projects.</p>
          <p>Contact: kfixture@fixturewater.example.test | 123 Main St, Fixtureville</p>
        </article>
        <article>
          <h3>Liam Placeholder</h3>
          <p>Vice President, Division 2 (2024–2028)</p>
          <p>Liam leads infrastructure modernization initiatives across the northern service basin.</p>
        </article>
        <article>
          <h3>Mona Specimen</h3>
          <p>Director, Division 3 — Seat 3 — Term Expires Nov 2026</p>
        </article>
        <article>
          <h3>Nathan Staff</h3>
          <p>General Manager</p>
        </article>
      </main>
    </body></html>`;

    const result = parse(html, 'https://fixturewater.example.test/board');
    expect(result.family).toBe('district_cms');
    expect(result.members.map((m) => m.name.full)).toEqual([
      'Karen Fixture',
      'Liam Placeholder',
      'Mona Specimen',
    ]);
    expect(result.members.map((m) => m.seat)).toEqual(['Division 1', 'Division 2', 'Division 3']);
    expect(result.members[0]?.termEnd).toBe('2028-11');
    expect(result.members[1]?.termStart).toBe('2024');
    expect(result.members[1]?.termEnd).toBe('2028');
    expect(result.members[2]?.termEnd).toBe('2026-11');
    for (const member of result.members) {
      expect(looksPersonal(member.quote)).toBe(false);
    }
  });

  it('parses special-district and school-board dl rosters with inline role, seat, and term metadata', () => {
    const html = `<!doctype html><html><head><title>Board of Education | Fixture Fire District</title></head><body>
      <main>
        <h1>Fixture Fire District Board</h1>
        <dl>
          <div>
            <dt>Oscar Fixture</dt>
            <dd>Board Chair, Seat 1 — Term Expires Nov 2028</dd>
            <dd>ofixture@fixturefire.example.test</dd>
          </div>
          <div>
            <dt>Paula Sample</dt>
            <dd>Trustee, Seat 2 (2024–2028)</dd>
          </div>
          <div>
            <dt>Quinn Template</dt>
            <dd>Trustee, Seat 3 | 2023–2027</dd>
          </div>
          <div>
            <dt>Rachel Candidate</dt>
            <dd>Board Candidate, Seat 4</dd>
          </div>
        </dl>
      </main>
    </body></html>`;

    const result = parse(html, 'https://fixturefire.example.test/trustees');
    expect(result.family).toBe('district_cms');
    expect(result.members.map((m) => m.name.full)).toEqual([
      'Oscar Fixture',
      'Paula Sample',
      'Quinn Template',
    ]);
    expect(result.members.map((m) => m.seat)).toEqual(['Seat 1', 'Seat 2', 'Seat 3']);
    expect(result.members[0]?.termEnd).toBe('2028-11');
    expect(result.members[1]?.termStart).toBe('2024');
    expect(result.members[1]?.termEnd).toBe('2028');
    expect(result.members[2]?.termStart).toBe('2023');
    expect(result.members[2]?.termEnd).toBe('2027');
    for (const member of result.members) {
      expect(looksPersonal(member.quote)).toBe(false);
    }
  });

  it('rejects historical/former board pages and student/advisory boards', () => {
    const formerHtml = `<!doctype html><html><head><title>Former Board of Education Members</title></head><body>
      <main>
        <h1>Former Board of Education Members</h1>
        <div class="board-member-card"><h3>Alice Fixture</h3><p>Board President, Seat 1</p></div>
        <div class="board-member-card"><h3>Robert Sample</h3><p>Board Member, Seat 2</p></div>
      </main>
    </body></html>`;
    expect(parse(formerHtml).members).toEqual([]);

    const studentHtml = `<!doctype html><html><head><title>Student Board Advisory Council</title></head><body>
      <main>
        <h1>Student Board Advisory Council</h1>
        <div class="board-member-card"><h3>Alice Fixture</h3><p>President, Seat 1</p></div>
        <div class="board-member-card"><h3>Robert Sample</h3><p>Vice President, Seat 2</p></div>
      </main>
    </body></html>`;
    expect(parse(studentHtml).members).toEqual([]);
  });

  it('extracts parenthetical and inline separator term ranges without matching phone numbers', () => {
    expect(termFromText('Trustee Area 4 (2024–2028)')).toEqual({ start: '2024', end: '2028' });
    expect(termFromText('Seat 3 | 2023–2027')).toEqual({ start: '2023', end: '2027' });
    expect(termFromText('Seat 3 — Term Expires Nov 2028')).toEqual({
      start: null,
      end: '2028-11',
    });
    expect(termFromText('Term: 2025-28')).toEqual({ start: '2025', end: '2028' });
    expect(termFromText('President Term expiration: 06/30/27')).toEqual({
      start: null,
      end: '2027-06-30',
    });
    expect(termFromText('(555) 234-5678')).toBeNull();
  });

  it('reads ParentSquare Smart Sites icon, lightbox, directory, and column blocks with term ends, same-page board size, and zero PII', () => {
    const html = `<!doctype html><html><head><title>Fixture Central School District - Board Members</title></head><body>
      <main>
        <h1>Board of Education</h1>
        <p>The Fixture Board of Education is composed of five members from the Fixture School District community.</p>
        <div class="ss-im-icons-list">
          <div class="ss-im-icon-wrapper">
            <button class="ss-im-link ss-lightbox-link">
              <h3 class="ss-icon-title">Alice Fixture</h3>
              <div class="ss-icon-text">President 14612 Term Ends: 2028</div>
            </button>
          </div>
          <div class="ss-im-icon-wrapper">
            <a class="ss-im-link" href="mailto:bsample@fixturecsd.example.test">
              <h3 class="ss-icon-title">Robert Sample</h3>
              <div class="ss-icon-text">Vice President Term expiration: 06/30/27</div>
            </a>
          </div>
          <div class="ss-im-icon-wrapper">
            <a class="dir_name" href="/board?personID=3">Jennifer<br>Mañón</a>
            <div class="dir_title">Trustee</div>
            <div class="capt dir_title">Term Expires: June 2029</div>
            <div>123 Maple Street, Fixture, NY 14612</div>
            <div>(555) 234-5678</div>
          </div>
          <div class="ss-im-icon-wrapper">
            <h3 class="ss-icon-title">Laura Post</h3>
            <div class="ss-icon-text">Term: 2025-28</div>
          </div>
          <div class="ss-im-icon-wrapper">
            <h3 class="ss-icon-title">David Specimen</h3>
            <div class="ss-icon-text">Appointment Ends: May 18, 2027</div>
          </div>
          <div class="ss-im-icon-wrapper">
            <h3 class="ss-icon-title">Dr. Carla Boss</h3>
            <div class="ss-icon-text">Superintendent of Schools</div>
          </div>
          <div class="ss-im-icon-wrapper">
            <h3 class="ss-icon-title">Evan Scribe</h3>
            <div class="ss-icon-text">District Clerk</div>
          </div>
          <div class="ss-im-icon-wrapper">
            <h3 class="ss-icon-title">Fiona Ledger</h3>
            <div class="ss-icon-text">District Treasurer</div>
          </div>
          <div class="ss-im-icon-wrapper">
            <h3 class="ss-icon-title">Grace Youth</h3>
            <div class="ss-icon-text">Student Ex-Officio Representative</div>
          </div>
        </div>
      </main>
    </body></html>`;

    const block = parseBlock(html);
    expect(block.status).toBe('ok');
    expect(block.statedSize).toBe(5);
    expect(block.verifiedBoardSize).toMatchObject({
      size: 5,
      basis: 'stated_and_matched',
      statedOnPage: 5,
    });
    expect(block.members.map((m) => m.nameText)).toEqual([
      'Alice Fixture',
      'Robert Sample',
      'Jennifer Mañón',
      'Laura Post',
      'David Specimen',
    ]);
    expect(block.members.map((m) => m.titleText)).toEqual([
      'President',
      'Vice President',
      'Trustee',
      'Board Member',
      'Board Member',
    ]);
    expect(block.members.map((m) => m.term?.end ?? null)).toEqual([
      '2028',
      '2027-06-30',
      '2029-06',
      '2028',
      '2027-05-18',
    ]);
    for (const m of block.members) {
      expect(looksPersonal(m.quote)).toBe(false);
      expect(m.quote).not.toContain('@');
      expect(m.quote).not.toContain('555');
      expect(m.quote).not.toContain('Maple Street');
      if (m.termQuote !== null) expect(looksPersonal(m.termQuote)).toBe(false);
    }
  });

  it('rejects town boards, expired terms, conflicting sizes, and multiple presidents in school board block mode', () => {
    const townHtml = `<!doctype html><html><head><title>Town of Fixture - Town Board</title></head><body>
      <main>
        <h1>Town Board</h1>
        <p>Alice Fixture, President</p>
        <p>Robert Sample, Vice President</p>
        <p>Carol Placeholder, Trustee</p>
        <p>David Specimen, Trustee</p>
        <p>Eve Template, Trustee</p>
      </main>
    </body></html>`;
    expect(parseBlock(townHtml, 'https://townoffixture.example.gov/town-board').status).toBe(
      'not_school_board',
    );

    const expiredHtml = `<!doctype html><html><head><title>Fixture CSD - Board of Education</title></head><body>
      <main>
        <h1>Board of Education</h1>
        <p>Alice Fixture, President — Term Ends: June 30, 2026</p>
        <p>Robert Sample, Vice President — Term Ends: June 30, 2027</p>
        <p>Carol Placeholder, Trustee — Term Ends: June 30, 2028</p>
        <p>David Specimen, Trustee — Term Ends: June 30, 2028</p>
        <p>Eve Template, Trustee — Term Ends: June 30, 2029</p>
      </main>
    </body></html>`;
    expect(parseBlock(expiredHtml).status).toBe('ended_term');

    const mismatchHtml = `<!doctype html><html><head><title>Fixture CSD - Board of Education</title></head><body>
      <main>
        <h1>Board of Education</h1>
        <p>The Board of Education consists of seven members.</p>
        <p>Alice Fixture, President</p>
        <p>Robert Sample, Vice President</p>
        <p>Carol Placeholder, Trustee</p>
        <p>David Specimen, Trustee</p>
        <p>Eve Template, Trustee</p>
      </main>
    </body></html>`;
    const mismatched = parseBlock(mismatchHtml);
    expect(mismatched.status).toBe('ok');
    expect(mismatched.statedSize).toBe(7);
    expect(mismatched.members).toHaveLength(5);
    expect(mismatched.verifiedBoardSize).toBeNull();
  });

  it('parses inert Nuxt published-page school board payloads while respecting published/protection/stale-year guards and blank division labels', () => {
    // Indexed Nuxt payload following pinia.main.page.content.structure.nodes (never executing scripts).
    const nuxtTable = [
      { pinia: 1 }, // 0: root
      ['Reactive', 2], // 1
      { main: 3 }, // 2
      { page: 4 }, // 3
      { slug: 5, status: 6, passwordProtected: 7, content: 8 }, // 4
      'board-of-education', // 5
      'published', // 6
      false, // 7
      { structure: 9 }, // 8
      { nodes: 10 }, // 9
      [11, 12, 13, 14, 15], // 10: display-order nodes
      {
        type: 'CONTENT_NODE_CARD',
        content: {
          heading: { content: { html: '<h3>District 1 - Alice Mercer</h3>' } },
          body: { content: { html: '<p>Board Chair</p><p>amercer@fixture-ky.example.test</p>' } },
        },
      }, // 11
      {
        type: 'CONTENT_NODE_TEXT',
        content: { html: '<p>District 2:</p>' }, // blank district label -> unfilledLabels, never a fabricated vacancy
      }, // 12
      {
        type: 'CONTENT_NODE_TEXT',
        content: {
          html: '<p><a href="/people/hidden-href">Brian Holloway</a> - Vice Chair, District 3</p><p>Claire Park</p><p>Board Member, District 4</p>',
        },
      }, // 13
      {
        type: 'CONTENT_NODE_TEXT',
        content: { html: '<p>Dr. David Admin, Superintendent</p><p>District 5: Elena Vance</p>' },
      }, // 14
      {
        type: 'CONTENT_NODE_TEXT',
        hidden: true,
        content: { html: '<p>Hidden Node Person</p>' },
      }, // 15
    ];

    const html = `<!doctype html><html><body><div id="__nuxt"></div><script type="application/json" id="__NUXT_DATA__">${JSON.stringify(nuxtTable)}</script></body></html>`;
    const parsed = parseNuxtSchoolBoardRoster({
      htmlOrJson: html,
      expectedSlug: 'board-of-education',
      asOf: '2026-12-30',
      evidenceDate: '2026-12-30',
    });

    expect(parsed.ok).toBe(true);
    expect(parsed.heldReason).toBeNull();
    expect(parsed.unfilledLabels).toEqual(['District 2']);
    expect(parsed.members).toEqual([
      {
        name: 'Alice Mercer',
        roleTitle: 'Board Chair',
        divisionLabel: 'District 1',
        evidenceDate: '2026-12-30',
        method: 'nuxt_payload_unrendered',
        requiresRenderedCheck: true,
      },
      {
        name: 'Brian Holloway',
        roleTitle: 'Vice Chair',
        divisionLabel: 'District 3',
        evidenceDate: '2026-12-30',
        method: 'nuxt_payload_unrendered',
        requiresRenderedCheck: true,
      },
      {
        name: 'Claire Park',
        roleTitle: 'Board Member, District 4',
        divisionLabel: 'District 4',
        evidenceDate: '2026-12-30',
        method: 'nuxt_payload_unrendered',
        requiresRenderedCheck: true,
      },
      {
        name: 'Elena Vance',
        roleTitle: null,
        divisionLabel: 'District 5',
        evidenceDate: '2026-12-30',
        method: 'nuxt_payload_unrendered',
        requiresRenderedCheck: true,
      },
    ]);
    expect(parsed.members.some((m) => m.name.includes('Hidden'))).toBe(false);
    expect(parsed.members.some((m) => m.name.includes('David Admin'))).toBe(false);

    // Password-protected or stale 2025-26 pages are held.
    const protectedRes = parseNuxtSchoolBoardRoster({
      htmlOrJson: JSON.stringify({
        pinia: {
          main: {
            page: {
              slug: 'board-of-education',
              published: true,
              passwordProtected: true,
              content: { structure: { nodes: [] } },
            },
          },
        },
      }),
      asOf: '2026-12-30',
    });
    expect(protectedRes.ok).toBe(false);
    expect(protectedRes.heldReason).toBe('unpublished_or_protected');

    const staleRes = parseNuxtSchoolBoardRoster({
      htmlOrJson: JSON.stringify({
        pinia: {
          main: {
            page: {
              slug: 'board-of-education',
              published: true,
              content: {
                structure: {
                  nodes: [
                    { content: { html: '<p>2025-26 Board of Education</p><p>Alice Mercer</p>' } },
                  ],
                },
              },
            },
          },
        },
      }),
      asOf: '2026-12-30',
    });
    expect(staleRes.ok).toBe(false);
    expect(staleRes.heldReason).toBe('stale_school_year');
  });

  it('parses Kentucky public eMeeting Member Votes, roll calls, and passed appointments without turning movers or visitors into members', () => {
    const meetingText = `
      Regular Board Meeting
      Roll Call:
      District 1 - Alice Mercer - Present
      District 2 - Brian Holloway - Present
      District 3 - Claire Park - Absent
      Visitors Present:
      Jordan Visitor
      Item C. Board Appointment
      Proposed Motion: Motion to appoint _____ to local board seat 5
      Motion Passed: Appoint David Solis to local board seat 5 through December 31, 2026 passed with a motion by Alice Mercer and a second by Morgan Mover.
      Member Votes:
      Alice Mercer      Yea
      Brian Holloway    Nay
      Claire Park       Absent
      Elena Vance       Abstain
      III. Personnel
      Motion Passed: Accept resignation of Frank Outgoing and declare vacancy in District 2 with term ending December 31, 2026 passed with a motion by Brian Holloway and a second by Alice Mercer.
      IV. Oath of Office
      District 1 - Grace Incoming
    `;

    const parsed = parseKyEmeetingBoardRecords({
      htmlOrText: meetingText,
      meetingId: '55734',
      meetingTitle: 'Regular Board Meeting',
      evidenceDate: '2026-10-12',
    });

    expect(parsed.excluded).toBe(false);
    // Roll call captures District 1-3 and stops before Visitors Present.
    expect(parsed.rollCall).toHaveLength(3);
    expect(parsed.rollCall[2]).toMatchObject({
      memberName: 'Claire Park',
      divisionLabel: 'District 3',
      attendance: 'absent',
      method: 'roll_call',
    });
    expect(parsed.rollCall.some((r) => r.memberName.includes('Jordan'))).toBe(false);

    // Explicit Member Votes only; Morgan Mover is NEVER in memberVotes!
    expect(
      parsed.memberVotes.map((v) => [v.memberName, v.voteStatus, v.isAffirmativeOrNegative]),
    ).toEqual([
      ['Alice Mercer', 'yea', true],
      ['Brian Holloway', 'nay', true],
      ['Claire Park', 'absent', false],
      ['Elena Vance', 'abstain', false],
    ]);
    expect(parsed.memberVotes.some((v) => v.memberName === 'Morgan Mover')).toBe(false);

    // Motion makers/seconders stay strictly in motionLeads with impliesYesVote: false.
    expect(parsed.motionLeads).toContainEqual(
      expect.objectContaining({
        actorName: 'Morgan Mover',
        role: 'seconder',
        passed: true,
        impliesYesVote: false,
        method: 'motion_lead',
      }),
    );

    // Passed actions: empty proposed motion ignored; local board seat 5 kept separate from electoral division; explicit term end honored.
    expect(parsed.passedActions).toEqual([
      expect.objectContaining({
        actionType: 'appointment',
        passed: true,
        personName: 'David Solis',
        divisionLabel: null,
        localSeatLabel: 'local board seat 5',
        explicitTermEnd: '2026-12-31',
        evidenceDate: '2026-10-12',
        method: 'passed_motion',
      }),
      expect.objectContaining({
        actionType: 'resignation_vacancy',
        passed: true,
        personName: 'Frank Outgoing',
        divisionLabel: 'District 2',
        explicitTermEnd: '2026-12-31',
        evidenceDate: '2026-10-12',
        method: 'passed_motion',
      }),
    ]);

    // Scheduled oath agenda remains strictly provisional.
    expect(parsed.provisionalOaths).toEqual([
      {
        incomingName: 'Grace Incoming',
        divisionLabel: 'District 1',
        provisional: true,
        meetingId: '55734',
        evidenceDate: '2026-10-12',
        method: 'scheduled_oath_agenda',
      },
    ]);

    // Non-board Finance Corporation meeting is rejected cleanly.
    const financeCorp = parseKyEmeetingBoardRecords({
      htmlOrText: 'School District Finance Corporation Meeting\nMember Votes:\nAlice Mercer Yea',
      meetingId: '101084',
      meetingTitle: 'School District Finance Corporation',
      evidenceDate: '2027-01-04',
    });
    expect(financeCorp.excluded).toBe(true);
    expect(financeCorp.memberVotes).toEqual([]);
  });
});
