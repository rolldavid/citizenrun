import { describe, expect, it } from 'vitest';
import {
  MD_ANNE_ARUNDEL_PARTY,
  MD_FREDERICK_PARTY,
  mdBatch1Period,
  parseAnneArundelParty,
  parseFrederickParty,
} from './md-party-batch1.ts';

describe('Maryland party batch 1 (Frederick & Anne Arundel Republican Central Committees)', () => {
  it('validates the 2026-2030 central committee term', () => {
    expect(mdBatch1Period('2026-12-22')).toBe(true);
    expect(mdBatch1Period('2026-11-01')).toBe(false);
    expect(mdBatch1Period('2030-12-01')).toBe(false);
  });

  it('parses Frederick County elected members and excludes appointed non-member Treasurer', () => {
    const cardList: readonly (readonly [string, string])[] = [
      ['Alex Sample', 'Chairman'],
      ['Jordan Example', 'Vice Chairman'],
      ['Taylor Placeholder', 'Secretary'],
      ['Casey Synthetic', 'Member'],
      ['Morgan Fixture', 'Treasurer'], // appointed non-member -> excluded
    ];
    const cards = cardList
      .map(
        ([name, role]) =>
          `<div><img alt="${name}" src="/photo.jpg"/><div>${name}</div><div>${role}</div></div>`,
      )
      .join('');
    const html = `<html><head><title>Central Committee Members</title></head><body>${cards}</body></html>`;
    const read = parseFrederickParty(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(MD_FREDERICK_PARTY.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => r.holder?.full)).toEqual([
      'Alex Sample',
      'Jordan Example',
      'Taylor Placeholder',
      'Casey Synthetic',
    ]);
    expect(read.rows.some((r) => r.holder?.full === 'Morgan Fixture')).toBe(false);

    expect(
      parseFrederickParty(
        html.replace('</body>', '<a href="/terms-of-use">Terms of Use</a></body>'),
        '2026-12-22',
      ).kind,
    ).toBe('refused');
  });

  it('parses Anne Arundel County district & at-large members and drops mailto links', () => {
    const cellList: readonly (readonly [string, string])[] = [
      ['Alex Sample', 'Council District 1'],
      ['Jordan Example', 'Council District 2'],
      ['Taylor Placeholder', 'Council District 3'],
      ['Casey Synthetic', 'Council District 4'],
      ['Morgan Fixture', 'At Large'],
      ['Vacant', 'Council District 5'],
    ];
    const cells = cellList
      .map(([name, seat]) => `<td><a href="mailto:test@example.org">${name}</a><br/>${seat}</td>`)
      .join('');
    const html = `<html><head><title>Leadership - Anne Arundel County Republican Central Committee</title></head><body><table><tr>${cells}</tr></table></body></html>`;
    const read = parseAnneArundelParty(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(MD_ANNE_ARUNDEL_PARTY.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.holder?.full, r.seat])).toEqual([
      ['Alex Sample', 'Council District 1'],
      ['Jordan Example', 'Council District 2'],
      ['Taylor Placeholder', 'Council District 3'],
      ['Casey Synthetic', 'Council District 4'],
      ['Morgan Fixture', 'At Large'],
    ]);
    for (const row of read.rows) {
      expect(row.quote).not.toContain('mailto');
      expect(row.quote).not.toContain('@');
    }
  });
});
