import { describe, expect, it } from 'vitest';
import { placeMember } from '../../stages/local/bodies.ts';
import { matchCanonicalRowOfficer } from '../../stages/local/directory-match.ts';
import {
  MN_TOWN_RESULTS,
  MN_TOWN_RESULT_STORIES,
  MN_TOWN_RESULT_TOWNS,
  SOURCE_IDS,
  isAppointedMnTownOffice,
  isExcludedMnResultTown,
  isHeldMnTownResultSeat,
  mnMarchTermEnd,
  parseMnTownResultStory,
} from './mn-town-results.ts';

describe('mn-town-results', () => {
  it('uses a source key that the fixed mn-NNNNN-townships path does not catch', () => {
    expect(SOURCE_IDS).toEqual(['mn-town-results']);
    expect(/^mn-\d{5}-townships$/u.test(MN_TOWN_RESULTS.key)).toBe(false);
    expect(MN_TOWN_RESULT_STORIES.length).toBe(9);
    // Forest must never appear in the loadable result-town catalog.
    expect(
      MN_TOWN_RESULT_TOWNS.some((t) => t.county === 'Rice' && t.town.toLowerCase() === 'forest'),
    ).toBe(false);
  });

  it('computes exact March term-end dates including 2027-03-09 and special terms', () => {
    expect(mnMarchTermEnd(2024, 'Supervisor')).toBe('2027-03-09');
    expect(mnMarchTermEnd(2025, 'Supervisor')).toBe('2028-03-14');
    expect(mnMarchTermEnd(2026, 'Supervisor')).toBe('2029-03-13');
    expect(mnMarchTermEnd(2025, 'Treasurer')).toBe('2027-03-09');
    expect(mnMarchTermEnd(2026, 'Clerk')).toBe('2028-03-14');
    expect(mnMarchTermEnd(2026, 'Clerk-Treasurer')).toBe('2028-03-14');
    // 1-year special election in 2026 (Cokato) and 2-year special in 2025 (Monticello)
    expect(mnMarchTermEnd(2026, 'Supervisor', 1)).toBe('2027-03-09');
    expect(mnMarchTermEnd(2025, 'Supervisor', 2)).toBe('2027-03-09');
  });

  it('excludes Forest, holds Northfield Treasurer, and skips all 8 appointed offices', () => {
    expect(isExcludedMnResultTown('Rice', 'Forest')).toBe(true);
    expect(isExcludedMnResultTown('Rice', 'Forest Township')).toBe(true);
    expect(isExcludedMnResultTown('Rice', 'Cannon City')).toBe(false);
    expect(isHeldMnTownResultSeat('Rice', 'Northfield', 'Treasurer')).toBe(true);
    expect(isHeldMnTownResultSeat('Rice', 'Northfield', 'Supervisor')).toBe(false);
    expect(isAppointedMnTownOffice('Rice', 'Bridgewater', 'Clerk')).toBe(true);
    expect(isAppointedMnTownOffice('Rice', 'Bridgewater', 'Treasurer')).toBe(false);
    expect(isAppointedMnTownOffice('Wright', 'Monticello', 'Treasurer')).toBe(true);
    expect(isAppointedMnTownOffice('Chisago', 'Franconia', 'Clerk')).toBe(true);
    expect(isAppointedMnTownOffice('Chisago', 'Amador', 'Clerk')).toBe(true);
  });

  it('parses Rice County winners across 2024/2025/2026 while keeping Forest out and holding Northfield Treasurer', () => {
    const html2025 = `
      <article>
        <h3>Cannon City Township</h3>
        <p>Supervisor: Alice Johnson (48) defeated Bob Miller (21).</p>
        <p>Treasurer: Carol Peterson won unopposed.</p>
        <h3>Forest Township</h3>
        <p>Supervisor: David Nelson (34) defeated Eve Brown (19).</p>
        <h3>Northfield Township</h3>
        <p>Supervisor: Frank Larson (25) won election.</p>
        <p>Treasurer: Grace Olson received 3 votes.</p>
        <h3>Bridgewater Township</h3>
        <p>Clerk: Henry Adams won unopposed.</p>
        <p>Treasurer: Irene Thomas (60) won re-election.</p>
      </article>
    `;
    const story2025 = MN_TOWN_RESULT_STORIES.find((s) => s.id === 'rice-2025');
    expect(story2025).toBeDefined();
    if (story2025 === undefined) return;
    const rows = parseMnTownResultStory(html2025, story2025, '2026-12-26');

    expect(
      rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd, r.seat]),
    ).toEqual([
      ['Cannon City', 'Supervisor', 'Alice Johnson', '2028-03-14', null],
      ['Cannon City', 'Treasurer', 'Carol Peterson', '2027-03-09', null],
      ['Northfield', 'Supervisor', 'Frank Larson', '2028-03-14', null],
      ['Bridgewater', 'Treasurer', 'Irene Thomas', '2027-03-09', null],
    ]);
    // Forest is never emitted; Northfield Treasurer is held; Bridgewater appointed Clerk is skipped.
    expect(rows.some((r) => r.unit.name === 'Forest')).toBe(false);
    expect(rows.some((r) => r.unit.name === 'Northfield' && r.officeTitle === 'Treasurer')).toBe(
      false,
    );
    expect(rows.some((r) => r.unit.name === 'Bridgewater' && r.officeTitle === 'Clerk')).toBe(
      false,
    );
  });

  it('holds any 2026 result story printed before 2026-03-10', () => {
    const rice2026 = MN_TOWN_RESULT_STORIES.find((s) => s.id === 'rice-2026');
    expect(rice2026).toBeDefined();
    if (rice2026 === undefined) return;
    const preElectionStory = {
      ...rice2026,
      publishedDate: '2026-03-09',
    };
    const html = `<h3>Cannon City Township</h3><p>Supervisor: Alice Johnson won unopposed.</p>`;
    expect(parseMnTownResultStory(html, preElectionStory, '2026-12-26')).toEqual([]);
  });

  it('handles Wright special election 2027-03-09, combined Clerk-Treasurer, and Monticello seat stripping', () => {
    const html = `
      <article>
        <h3>Cokato Township</h3>
        <p>Supervisor: Mark Anderson (55) defeated Paul White (30).</p>
        <p>Supervisor (1-year special election to March 2027): Sarah Green (49) won election.</p>
        <p>Clerk: Linda Hall won unopposed.</p>
        <h3>Buffalo Township</h3>
        <p>Clerk/Treasurer: Nancy Young (61) won re-election.</p>
        <h3>Monticello Township</h3>
        <p>Supervisor Seat A: Robert King (72) defeated James Hill (41).</p>
        <p>Treasurer: Karen Scott won unopposed.</p>
      </article>
    `;
    const story = MN_TOWN_RESULT_STORIES.find((s) => s.id === 'wright-2026');
    expect(story).toBeDefined();
    if (story === undefined) return;
    const rows = parseMnTownResultStory(html, story, '2026-12-26');

    expect(
      rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd, r.seat]),
    ).toEqual([
      ['Cokato', 'Supervisor', 'Mark Anderson', '2029-03-13', null],
      ['Cokato', 'Supervisor', 'Sarah Green', '2027-03-09', null],
      ['Cokato', 'Clerk', 'Linda Hall', '2028-03-14', null],
      ['Buffalo', 'Clerk-Treasurer', 'Nancy Young', '2028-03-14', null],
      ['Monticello', 'Supervisor', 'Robert King', '2029-03-13', null],
    ]);
  });

  it('places emitted rows cleanly through placeMember and matchCanonicalRowOfficer without a chair', () => {
    const board = {
      slug: 'mn-cannon-city-board',
      jurisdictionKey: 'census:270001',
      officeTypeId: 'township-board',
      title: 'Cannon City township Board of Supervisors',
      seats: 3,
      label: null,
    };
    const clerk = {
      slug: 'mn-cannon-city-clerk',
      jurisdictionKey: 'census:270001',
      officeTypeId: 'township-officer',
      title: 'Cannon City township Clerk',
      seats: 1,
      label: null,
    };
    const records = new Map([
      [board.slug, { title: board.title, placeholder: false }],
      [clerk.slug, { title: clerk.title, placeholder: false }],
    ]);

    expect(
      placeMember({ role: 'member', seat: null, title: 'Supervisor' }, [board], [board, clerk]),
    ).toEqual({ slug: 'mn-cannon-city-board', seat: null });
    expect(
      matchCanonicalRowOfficer({
        officeTitle: 'Clerk',
        seat: null,
        unitName: 'Cannon City township',
        unitOffices: [board, clerk],
        records,
      }),
    ).toEqual({ slug: 'mn-cannon-city-clerk', seat: null });
  });
});
