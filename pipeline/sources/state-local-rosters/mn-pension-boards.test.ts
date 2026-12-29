import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { statePensionBoardSeats } from '../../stages/local/state-pensions.ts';
import type { RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MN_MSRS_BOARD_URL,
  MN_PENSION_BOARDS,
  MN_PENSION_OFFICE_TITLES,
  MN_PERA_BOARD_URL,
  MN_TRA_BOARD_URL,
  parseMnMsrsBoardHtml,
  parseMnPensionElectionPage,
  parseMnPeraBoardHtml,
  parseMnTraBoardHtml,
  parsePensionTermEnd,
  readMnPensionBoards,
} from './mn-pension-boards.ts';

const PERA_HTML = `
<section class="board-member"><h3>Alice Anderson</h3><p>Elected by active members. Term ends January 2027.</p></section>
<section class="board-member"><h3>Brian Baker</h3><p>Elected by retired members. Term ends January 31, 2027.</p></section>
<section class="board-member"><h3>Carla Chen</h3><p>Elected by police and fire members. Term ends January 2027.</p></section>
<section class="board-member"><h3>David Diaz</h3><p>Elected by general plan members. Term ends January 2027.</p></section>
<section class="board-member"><h3>Elena Evans</h3><p>Elected by correctional plan members. Term ends January 2027.</p></section>
<section class="board-member"><h3>Frank Foster</h3><p>Appointed by the Governor. Term ends January 2029.</p></section>
<section class="board-member"><h3>Julie Blaha</h3><p>State Auditor, ex-officio member.</p></section>
`;

const MSRS_HTML = `
<table>
  <tr><td>Grace Green</td><td>Elected by General State Employees Plan</td><td>Term ends May 2028</td></tr>
  <tr><td>Henry Hill</td><td>Elected by General State Employees Plan</td><td>Term ends May 2028</td></tr>
  <tr><td>Irene Ibarra</td><td>Elected by General State Employees Plan</td><td>Term ends May 2030</td></tr>
  <tr><td>Jack Jones</td><td>Elected by General State Employees Plan</td><td>Term ends May 2030</td></tr>
  <tr><td>Karen King</td><td>Elected by State Patrol Plan</td><td>Term ends May 2028</td></tr>
  <tr><td>Leo Lopez</td><td>Elected by Correctional Employees Plan</td><td>Term ends May 2028</td></tr>
  <tr><td>Maria Moore</td><td>Elected by Retired State Employees</td><td>Term ends May 2030</td></tr>
  <tr><td>Noah Nelson</td><td>Appointed by the Governor</td><td>Term ends January 2029</td></tr>
</table>
`;

const TRA_HTML = `
<article class="trustee"><h4>Olivia Olson</h4><p>Elected Active Member Trustee. Term ends June 30, 2027.</p></article>
<article class="trustee"><h4>Paul Park</h4><p>Elected Active Member Trustee. Term ends June 30, 2027.</p></article>
<article class="trustee"><h4>Quinn Quinn</h4><p>Elected Active Member Trustee. Term ends June 30, 2029.</p></article>
<article class="trustee"><h4>Rosa Rivera</h4><p>Elected Active Member Trustee. Term ends June 30, 2029.</p></article>
<article class="trustee"><h4>Sam Sato</h4><p>Elected Retiree Trustee. Term ends June 30, 2029.</p></article>
<article class="trustee"><h4>Tina Taylor</h4><p>Commissioner of Education, ex-officio.</p></article>
`;

describe('Minnesota public pension boards reader (17 member-elected trustees)', () => {
  it('parses term-end strings accurately including month-year end-of-month', () => {
    expect(parsePensionTermEnd('Term ends January 2027')).toBe('2027-01-31');
    expect(parsePensionTermEnd('Term ends June 30, 2027')).toBe('2027-06-30');
    expect(parsePensionTermEnd('2028-05-31')).toBe('2028-05-31');
  });

  it('seats all 17 member-elected trustees across PERA (5), MSRS (7), and TRA (5) and excludes appointees/ex-officio', () => {
    const pera = parseMnPeraBoardHtml(PERA_HTML, { readOn: '2027-01-15', today: '2027-01-15' });
    const msrs = parseMnMsrsBoardHtml(MSRS_HTML, { readOn: '2027-01-15' });
    const tra = parseMnTraBoardHtml(TRA_HTML, { readOn: '2027-01-15' });

    expect(pera.rows).toHaveLength(5);
    expect(msrs.rows).toHaveLength(7);
    expect(tra.rows).toHaveLength(5);
    expect(pera.rows.length + msrs.rows.length + tra.rows.length).toBe(17);

    const all = [...pera.rows, ...msrs.rows, ...tra.rows];
    const serialized = JSON.stringify(all);
    expect(serialized).not.toContain('Frank Foster');
    expect(serialized).not.toContain('Julie Blaha');
    expect(serialized).not.toContain('Noah Nelson');
    expect(serialized).not.toContain('Tina Taylor');

    // Member-only voting is explicitly recorded on every trustee row.
    expect(all.every((r) => r.electedFrom === 'Members only (not public voters)')).toBe(true);
    expect(all.every((r) => r.quote.includes('members only vote'))).toBe(true);

    // MSRS maps cleanly onto all four template offices (4 + 1 + 1 + 1).
    expect(
      msrs.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.msrsGeneral),
    ).toHaveLength(4);
    expect(
      msrs.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.msrsPatrol),
    ).toHaveLength(1);
    expect(
      msrs.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.msrsCorrectional),
    ).toHaveLength(1);
    expect(
      msrs.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.msrsRetired),
    ).toHaveLength(1);
  });

  it('withholds expired PERA trustees as vacant starting 2027-02-01 under Minn. Stat. 353.03', () => {
    const onJan31 = parseMnPeraBoardHtml(PERA_HTML, { readOn: '2027-01-31', today: '2027-01-31' });
    expect(onJan31.rows).toHaveLength(5);

    const onFeb1 = parseMnPeraBoardHtml(PERA_HTML, { readOn: '2027-02-01', today: '2027-02-01' });
    expect(onFeb1.rows).toHaveLength(0);
    expect(onFeb1.unread).toHaveLength(5);
    expect(onFeb1.unread.every((msg) => msg.includes('353.03'))).toBe(true);
  });

  it('extracts active PERA and TRA member-only election windows and candidates', () => {
    const peraElection = parseMnPensionElectionPage(
      '<div><h2>2027 Board Election Candidates</h2><ul><li>Candidate: Alice Anderson</li><li>Candidate: Victor Vance</li></ul></div>',
      'PERA',
    );
    expect(peraElection).toMatchObject({
      system: 'PERA',
      seatsUp: 5,
      electorate: 'members_only',
      votingOpens: '2026-12-14',
      votingCloses: '2027-01-31',
      certificationDate: '2027-02-18',
      candidates: ['Alice Anderson', 'Victor Vance'],
    });

    const traElection = parseMnPensionElectionPage(
      '<div><h2>Spring 2027 Election</h2><ul><li>Candidate: Olivia Olson</li></ul></div>',
      'TRA',
    );
    expect(traElection).toMatchObject({
      system: 'TRA',
      seatsUp: 2,
      electorate: 'members_only',
      certificationDate: '2027-05-12',
      termStartDate: '2027-07-01',
    });
  });

  it('parses real live PERA, MSRS, and TRA fixtures (17 of 17 trustees) and places all 17 onto MN statewide pension-board offices', async () => {
    const fixDir = join(import.meta.dirname, '__fixtures__');
    const peraHtml = readFileSync(join(fixDir, 'mn-pera-board-members.html'), 'utf8');
    const msrsHtml = readFileSync(join(fixDir, 'mn-msrs-board-of-directors.html'), 'utf8');
    const traHtml = readFileSync(join(fixDir, 'mn-tra-trustees.html'), 'utf8');

    expect(parsePensionTermEnd('Trustee since Mar. 2013 | Term expires Jan. 2027')).toBe(
      '2027-01-31',
    );
    expect(parsePensionTermEnd('Term ends 5/2030')).toBe('2030-05-31');
    expect(parsePensionTermEnd('Start date: July 1, 2023 | Term expires: June 30, 2027')).toBe(
      '2027-06-30',
    );

    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [MN_PERA_BOARD_URL]: { body: peraHtml, contentType: 'text/html' },
      [MN_MSRS_BOARD_URL]: { body: msrsHtml, contentType: 'text/html' },
      [MN_TRA_BOARD_URL]: { body: traHtml, contentType: 'text/html' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-15T12:00:00Z') });
    const readResult = await readMnPensionBoards(ctx);
    expect(readResult.kind).toBe('ok');
    if (readResult.kind !== 'ok') return;

    // 5 PERA + 7 MSRS + 5 TRA = 17 member-elected trustees; zero appointees or emails.
    expect(readResult.rows).toHaveLength(17);
    expect(
      readResult.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.peraMember),
    ).toHaveLength(5);
    expect(
      readResult.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.msrsGeneral),
    ).toHaveLength(4);
    expect(
      readResult.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.msrsPatrol),
    ).toHaveLength(1);
    expect(
      readResult.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.msrsCorrectional),
    ).toHaveLength(1);
    expect(
      readResult.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.msrsRetired),
    ).toHaveLength(1);
    expect(
      readResult.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.traMember),
    ).toHaveLength(4);
    expect(
      readResult.rows.filter((r) => r.officeTitle === MN_PENSION_OFFICE_TITLES.traRetiree),
    ).toHaveLength(1);

    const serialized = JSON.stringify(readResult.rows);
    expect(serialized).not.toContain('Julie Blaha');
    expect(serialized).not.toContain('Mary Benner');
    expect(serialized).not.toContain('Joel Stencel');
    expect(serialized).not.toContain('@');

    // Place all 17 trustees onto the 7 MN statewide pension-board offices from data/templates/mn/statewide.yaml.
    const officeSpecs: readonly [string, string, number][] = [
      ['mn-pera-member-trustees', MN_PENSION_OFFICE_TITLES.peraMember, 5],
      ['mn-msrs-state-employee-directors', MN_PENSION_OFFICE_TITLES.msrsGeneral, 4],
      ['mn-msrs-state-patrol-director', MN_PENSION_OFFICE_TITLES.msrsPatrol, 1],
      ['mn-msrs-correctional-director', MN_PENSION_OFFICE_TITLES.msrsCorrectional, 1],
      ['mn-msrs-retired-director', MN_PENSION_OFFICE_TITLES.msrsRetired, 1],
      ['mn-tra-member-trustees', MN_PENSION_OFFICE_TITLES.traMember, 4],
      ['mn-tra-retiree-trustee', MN_PENSION_OFFICE_TITLES.traRetiree, 1],
    ];
    const refs: OfficeRefRow[] = [];
    const records = new Map<string, BOffice>();
    for (const [slug, title, seats] of officeSpecs) {
      records.set(slug, {
        slug,
        source_key: slug,
        jurisdiction_key: 'state:MN',
        district_key: 'state:MN',
        office_type_id: 'pension-board',
        title,
        seats,
        body_size: null,
        term_years: 4,
        partisan: null,
        placeholder: false,
      } as BOffice);
      refs.push({
        slug,
        jurisdiction_key: 'state:MN',
        jurisdiction_kind: 'state',
        district_key: 'state:MN',
        county_geoid: null,
        office_type_id: 'pension-board',
        template_key: slug.slice(3),
        origin: 's04-expand',
        seats,
        body_size: null,
        template_seats: seats,
        term_years: 4,
        partisan: null,
        party: null,
        stagger_group: null,
        schedule: 'mn_pension_board',
        track_set: 'mn_pension_board',
      } as OfficeRefRow);
    }

    const storedRead: RosterRead<StoredDirectories> = {
      state: 'MN',
      source: 'directories',
      read_on: '2027-01-15',
      read_at: '2027-01-15T12:00:00.000Z',
      payload: {
        outcomes: { [MN_PENSION_BOARDS.key]: 'ok' },
        rows: readResult.rows.map((r) => ({
          directory: r.directory,
          unit_name: r.unit.name,
          unit_kind: r.unit.kind,
          office_title: r.officeTitle,
          body_name: r.bodyName,
          seat: r.seat,
          name: r.holder?.full ?? null,
          first: r.holder?.first ?? null,
          middle: r.holder?.middle ?? null,
          last: r.holder?.last ?? null,
          suffix: r.holder?.suffix ?? null,
          role: r.role,
          term_start: r.termStart,
          term_end: r.termEnd,
          term_years: r.termYears,
          body_size: r.bodySize,
          meeting_schedule: r.meetingSchedule,
          unit_site: r.unitSite,
          body_page: r.bodyPage,
          source_url: r.sourceUrl,
          quote: r.quote,
          read_on: r.readOn,
        })),
      },
    };

    const placedJan = statePensionBoardSeats({
      read: storedRead,
      now: new Date('2027-01-15T18:00:00.000Z'),
      refs,
      records,
      blocked: new Set(),
    });
    expect(placedJan).toHaveLength(17);

    // On 2027-02-01, even from a carried January read, the 5 PERA seats (term_end 2027-01-31)
    // become vacant under Minn. Stat. 353.03 while the 12 MSRS/TRA trustees remain seated.
    const placedFeb = statePensionBoardSeats({
      read: storedRead,
      now: new Date('2027-02-01T18:00:00.000Z'),
      refs,
      records,
      blocked: new Set(),
    });
    expect(placedFeb).toHaveLength(12);
    expect(placedFeb.some((h) => h.officeKey === 'mn-pera-member-trustees')).toBe(false);
  });

  it('holds the prior pension board roster when any of the three board pages fails to fetch', async () => {
    const fixDir = join(import.meta.dirname, '__fixtures__');
    const peraHtml = readFileSync(join(fixDir, 'mn-pera-board-members.html'), 'utf8');
    const msrsHtml = readFileSync(join(fixDir, 'mn-msrs-board-of-directors.html'), 'utf8');
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [MN_PERA_BOARD_URL]: { body: peraHtml, contentType: 'text/html' },
      [MN_MSRS_BOARD_URL]: { body: msrsHtml, contentType: 'text/html' },
      // TRA omitted -> fails to fetch
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-15T12:00:00Z') });
    const result = await readMnPensionBoards(ctx);
    expect(result.kind).toBe('fetch_error');
  });
});
