import { describe, expect, it } from 'vitest';
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { textKeys } from '../../../extract/grounding.ts';
import { extractHtmlText } from '../../text-html.ts';
import { readSchoolBoardBlock } from './district-cms.ts';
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
});
