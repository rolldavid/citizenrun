import { describe, expect, it } from 'vitest';
import { looksPersonal } from '@citizenrun/shared';
import { textKeys } from '../../../extract/grounding.ts';
import { extractHtmlText } from '../../text-html.ts';
import { readMembers } from './members.ts';
import { termFromText } from './terms.ts';

function parse(html: string, url = 'https://fixture-usd.example.test/board') {
  const keys = textKeys(extractHtmlText(html));
  return readMembers(html, url, keys);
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
    expect(termFromText('(555) 234-5678')).toBeNull();
  });
});
