import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CT_2026_MODIFIED_FLOOR,
  CT_2026_TERM_END,
  CT_2026_TERM_START,
  CT_PARTY_SITE_TARGETS,
  CT_TOWN_COMMITTEES,
  CT_TOWN_COMMITTEES_SOURCES,
  CT_TOWN_SITE_PARTY_COMMITTEES,
  CT_TOWN_SITE_TARGETS,
  SOURCE_IDS,
  cleanCommitteeMemberName,
  ctTownCommitteePeriod,
  extractPageModifiedDate,
  isStaleCtCommitteePage,
  parseCtTownCommitteePage,
} from './ct-town-committees.ts';
import type { CtTownCommitteeTarget } from './ct-town-committees.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__');
const TODAY = '2026-12-27';

function targetFor(
  targets: readonly CtTownCommitteeTarget[],
  town: string,
  party: 'democratic' | 'republican',
): CtTownCommitteeTarget {
  const found = targets.find((t) => t.town === town && t.party === party);
  if (found === undefined) {
    throw new Error(`Missing target ${town} ${party}`);
  }
  return found;
}

describe('ct-town-committees', () => {
  it('registers disjoint town-site and party-site source tables with one body per town and party', () => {
    expect(SOURCE_IDS).toEqual(['ct-town-site-party-committees', 'ct-town-committees']);
    expect(CT_TOWN_COMMITTEES_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(CT_TOWN_SITE_TARGETS).toHaveLength(6);
    expect(CT_PARTY_SITE_TARGETS.length).toBeGreaterThanOrEqual(50);

    const seen = new Set<string>();
    for (const target of [...CT_TOWN_SITE_TARGETS, ...CT_PARTY_SITE_TARGETS]) {
      const key = `${target.town.toLowerCase()}|${target.party}`;
      expect(seen.has(key), `duplicate town+party ${key}`).toBe(false);
      seen.add(key);
      // East Haven is covered by municipal endorsement certificates; never overlap.
      expect(target.town.toLowerCase()).not.toBe('east haven');
      expect(target.url.startsWith('https://')).toBe(true);
    }

    expect(ctTownCommitteePeriod('2026-03-08')).toBe(false);
    expect(ctTownCommitteePeriod(CT_2026_TERM_START)).toBe(true);
    expect(ctTownCommitteePeriod(TODAY)).toBe(true);
    expect(ctTownCommitteePeriod(CT_2026_TERM_END)).toBe(false);
  });

  it('parses Salem CivicPlus member table with printed 2026-2028 terms, leaves blank terms unknown, and drops alternates', async () => {
    const html = await readFile(
      join(FIXTURES_DIR, 'ct-salem-democratic-town-committee.html'),
      'utf8',
    );
    const target = targetFor(CT_TOWN_SITE_TARGETS, 'Salem', 'democratic');
    const parsed = parseCtTownCommitteePage(html, target, TODAY);
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.droppedContact).toBe(0);
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.rows.map((r) => r.holder?.full)).toEqual([
      'Alice Example',
      'Bob Sample',
      'Carol River-Stone',
      'Elena Birch',
    ]);
    // Alternate David Pine must be excluded.
    expect(parsed.rows.some((r) => r.holder?.full === 'David Pine')).toBe(false);

    // Rows with printed 2026-2028 keep statutory term dates; blank term row stays null.
    const dated = parsed.rows.filter((r) => r.termEnd !== null);
    expect(dated).toHaveLength(3);
    for (const row of dated) {
      expect(row.directory).toBe(CT_TOWN_SITE_PARTY_COMMITTEES.key);
      expect(row.unit.name).toBe('Salem Democratic Town Committee');
      expect(row.officeTitle).toBe('Town Committee Member');
      expect(row.party).toBe('democratic');
      expect(row.termStart).toBe(CT_2026_TERM_START);
      expect(row.termEnd).toBe(CT_2026_TERM_END);
    }
    const undated = parsed.rows.find((r) => r.holder?.full === 'Elena Birch');
    expect(undated?.termStart).toBeNull();
    expect(undated?.termEnd).toBeNull();
  });

  it('parses Lisbon CivicPlus member list, deduplicates officer/member repeats, drops honorary members, and leaves terms unknown', async () => {
    const html = await readFile(
      join(FIXTURES_DIR, 'ct-lisbon-republican-town-committee.html'),
      'utf8',
    );
    const target = targetFor(CT_TOWN_SITE_TARGETS, 'Lisbon', 'republican');
    const parsed = parseCtTownCommitteePage(html, target, TODAY);
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.rows.map((r) => r.holder?.full)).toEqual([
      'Frank Harbor',
      'Grace Meadow',
      'Hannah Brook',
      'Isaac Valley Jr',
    ]);
    expect(parsed.rows.some((r) => r.holder?.full === 'Julia Ridge')).toBe(false);
    for (const row of parsed.rows) {
      expect(row.unit.name).toBe('Lisbon Republican Town Committee');
      expect(row.termStart).toBeNull();
      expect(row.termEnd).toBeNull();
    }
  });

  it('parses Preston CivicPlus table, strips all emails and phones at parse time, and preserves distinct middle initials', async () => {
    const html = await readFile(
      join(FIXTURES_DIR, 'ct-preston-democratic-town-committee.html'),
      'utf8',
    );
    const target = targetFor(CT_TOWN_SITE_TARGETS, 'Preston', 'democratic');
    const parsed = parseCtTownCommitteePage(html, target, TODAY);
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.droppedContact).toBe(0);
    expect(parsed.rows.map((r) => r.holder?.full)).toEqual([
      'Kevin Elm',
      'Laura Oak',
      'Martin Cedar',
      'Nora E. Maple',
      'Owen Birch',
      'Nora S. Maple',
    ]);
    for (const row of parsed.rows) {
      expect(row.termStart).toBeNull();
      expect(row.termEnd).toBeNull();
      expect(row.quote).not.toMatch(/@|860-555|\bemail\b|\bphone\b/iu);
    }
  });

  it('parses Westport 2026-2028 districts, deduplicates officers with district assignment, and stops before expired 2024-26 at-large block', async () => {
    const html = await readFile(
      join(FIXTURES_DIR, 'ct-westport-democratic-town-committee.html'),
      'utf8',
    );
    const target = targetFor(CT_PARTY_SITE_TARGETS, 'Westport', 'democratic');
    const parsed = parseCtTownCommitteePage(html, target, TODAY);
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.rows.map((r) => r.holder?.full)).toEqual([
      'Paula Beacon',
      'Quinn Shore',
      'Rachel Sound',
      'Samuel Cove',
      'Tessa Harbor',
      'Victor Marsh',
      'Wendy Bluff',
    ]);
    // Expired 2024-26 members and vacant slot must never appear.
    expect(parsed.rows.some((r) => r.holder?.full === 'Xavier Expired')).toBe(false);
    expect(parsed.rows.some((r) => r.holder?.full === 'Yolanda Prior')).toBe(false);

    const paula = parsed.rows.find((r) => r.holder?.full === 'Paula Beacon');
    expect(paula?.seat).toBe('District 1');
    expect(paula?.termStart).toBe(CT_2026_TERM_START);
    expect(paula?.termEnd).toBe(CT_2026_TERM_END);
    expect(paula?.directory).toBe(CT_TOWN_COMMITTEES.key);
  });

  it('parses Old Lyme 3-column table keeping only full Members columns and dropping Associate, Honorary, and Emeritus members', async () => {
    const html = await readFile(
      join(FIXTURES_DIR, 'ct-old-lyme-democratic-town-committee.html'),
      'utf8',
    );
    const target = targetFor(CT_PARTY_SITE_TARGETS, 'Old Lyme', 'democratic');
    const parsed = parseCtTownCommitteePage(html, target, TODAY);
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.rows.map((r) => r.holder?.full)).toEqual([
      'Aaron Tide',
      'Brenda Sound',
      'Caleb Marsh',
      'Diana Cove',
      'Edward Point',
      'Fiona Bay',
    ]);
    expect(parsed.rows.some((r) => /Assoc|Honor|Former/u.test(r.holder?.full ?? ''))).toBe(false);
    for (const row of parsed.rows) {
      expect(row.termStart).toBe(CT_2026_TERM_START);
      expect(row.termEnd).toBe(CT_2026_TERM_END);
      expect(row.quote).not.toMatch(/@|P\.O\.\s*Box/iu);
    }
  });

  it('enforces comma-list and heading-card boundaries, bot-challenge rejection, expired cycle guard, and zero-PII cleaning', () => {
    const redding = targetFor(CT_PARTY_SITE_TARGETS, 'Redding', 'democratic');
    const commaHtml = `<html><body>
      <h2>Members of the Redding Democratic Town Committee</h2>
      <p>Alice First, Bob Second, and Carol Third</p>
      <p>Associate Members: Dave Associate, Eve Associate</p>
    </body></html>`;
    const commaParsed = parseCtTownCommitteePage(commaHtml, redding, TODAY);
    expect(commaParsed?.rows.map((r) => r.holder?.full)).toEqual([
      'Alice First',
      'Bob Second',
      'Carol Third',
    ]);
    expect(commaParsed?.rows.every((r) => r.termEnd === null)).toBe(true);

    const washingtonR = targetFor(CT_PARTY_SITE_TARGETS, 'Washington', 'republican');
    const cardHtml = `<html><body>
      <h2>Frank Card</h2><p>Bio text with 123 Main St</p>
      <h2>Grace Card, Secretary</h2>
      <h2>Henry Past, Chair Emeritus</h2>
    </body></html>`;
    const cardParsed = parseCtTownCommitteePage(cardHtml, washingtonR, TODAY);
    expect(cardParsed?.rows.map((r) => r.holder?.full)).toEqual(['Frank Card', 'Grace Card']);

    // Bot challenge pages must always be rejected cleanly.
    const challengeHtml =
      '<html><head><title>Just a moment...</title></head><body>CHECKING YOUR REQUEST Please wait while we verify your request.</body></html>';
    expect(parseCtTownCommitteePage(challengeHtml, redding, TODAY)).toBeNull();

    // A cycle_2026_2028 target whose page reverts to an expired year must be rejected.
    const westport = targetFor(CT_PARTY_SITE_TARGETS, 'Westport', 'democratic');
    const staleHtml =
      '<html><body><h1>Officers &amp; Members 2024 - 2026</h1><p>Alice Old</p></body></html>';
    expect(parseCtTownCommitteePage(staleHtml, westport, TODAY)).toBeNull();

    // Direct zero-PII and excluded-role cleaning checks.
    expect(cleanCommitteeMemberName('Jane Sample, 123 Oak Street, Hartford, CT 06103')?.full).toBe(
      'Jane Sample',
    );
    expect(cleanCommitteeMemberName('John Smith john@example.test (860) 555-0199')?.full).toBe(
      'John Smith',
    );
    expect(cleanCommitteeMemberName('Mary Alternate (Alternate)')).toBeNull();
    expect(cleanCommitteeMemberName('Pat Ex-Officio')).toBeNull();
    expect(cleanCommitteeMemberName('Sam Deceased (In Memoriam)')).toBeNull();
  });

  it('resets active district at non-district section headings and skips District Chairs summary sections', () => {
    const bloomfield = targetFor(CT_PARTY_SITE_TARGETS, 'Bloomfield', 'democratic');
    const bloomfieldHtml = `
      <html><body>
        <h2>Executive Committee</h2>
        <h3>District 5</h3>
        <p>Alice Sample</p>
        <h2>DTC Membership</h2>
        <p>Bob Sample</p>
        <p>Carol Sample</p>
      </body></html>
    `;
    const bParsed = parseCtTownCommitteePage(bloomfieldHtml, bloomfield, TODAY);
    expect(bParsed).not.toBeNull();
    const byName = new Map(bParsed?.rows.map((r) => [r.holder?.full, r.seat]) ?? []);
    expect(byName.get('Alice Sample')).toBe('District 5');
    expect(byName.get('Bob Sample')).toBeNull();
    expect(byName.get('Carol Sample')).toBeNull();

    const trumbull = targetFor(CT_PARTY_SITE_TARGETS, 'Trumbull', 'republican');
    const trumbullHtml = `
      <html><body>
        <h2>District 1</h2>
        <p>Dana Sample</p>
        <h2>District 2</h2>
        <p>Evan Sample</p>
        <h2>District Chairs</h2>
        <p>Dana Sample</p>
        <p>District 1</p>
        <p>Evan Sample</p>
        <p>District 2</p>
      </body></html>
    `;
    const tParsed = parseCtTownCommitteePage(trumbullHtml, trumbull, TODAY);
    expect(tParsed).not.toBeNull();
    expect(tParsed?.rows).toHaveLength(2);
    const tByName = new Map(tParsed?.rows.map((r) => [r.holder?.full, r.seat]) ?? []);
    expect(tByName.get('Dana Sample')).toBe('District 1');
    expect(tByName.get('Evan Sample')).toBe('District 2');
  });

  it('reads article:modified_time and holds committee pages older than March 2026 while keeping current and undated pages', () => {
    expect(CT_2026_MODIFIED_FLOOR).toBe('2026-03-01');
    const middlefield = targetFor(CT_PARTY_SITE_TARGETS, 'Middlefield', 'democratic');
    const andover = targetFor(CT_PARTY_SITE_TARGETS, 'Andover', 'democratic');

    const staleMiddlefieldHtml = `
      <html>
        <head><meta property="article:modified_time" content="2021-04-14T15:30:00+00:00" /></head>
        <body>
          <h2>Officers</h2>
          <p>Alice Sample</p>
          <p>Bob Example</p>
        </body>
      </html>
    `;
    expect(extractPageModifiedDate(staleMiddlefieldHtml)).toBe('2021-04-14');
    expect(isStaleCtCommitteePage(staleMiddlefieldHtml)).toBe(true);
    expect(parseCtTownCommitteePage(staleMiddlefieldHtml, middlefield, TODAY)).toBeNull();

    const staleAndoverHtml = `
      <html>
        <head><meta property="article:modified_time" content="2023-10-18T12:00:00+00:00" /></head>
        <body>
          <h2>Committee Members</h2>
          <p>Carol Sample, David Example, Elena Fixture</p>
        </body>
      </html>
    `;
    expect(extractPageModifiedDate(staleAndoverHtml)).toBe('2023-10-18');
    expect(isStaleCtCommitteePage(staleAndoverHtml)).toBe(true);
    expect(parseCtTownCommitteePage(staleAndoverHtml, andover, TODAY)).toBeNull();

    // Once updated in or after March 2026, the same page parses cleanly.
    const freshAndoverHtml = staleAndoverHtml.replace('2023-10-18', '2026-03-15');
    expect(extractPageModifiedDate(freshAndoverHtml)).toBe('2026-03-15');
    expect(isStaleCtCommitteePage(freshAndoverHtml)).toBe(false);
    expect(
      parseCtTownCommitteePage(freshAndoverHtml, andover, TODAY)?.rows.map((r) => r.holder?.full),
    ).toEqual(['Carol Sample', 'David Example', 'Elena Fixture']);

    // Pages without a modification timestamp are not falsely held.
    const undatedHtml = `<html><body><h2>Committee Members</h2><p>Frank Sample, Grace Example</p></body></html>`;
    expect(extractPageModifiedDate(undatedHtml)).toBeNull();
    expect(isStaleCtCommitteePage(undatedHtml)).toBe(false);
    expect(
      parseCtTownCommitteePage(undatedHtml, andover, TODAY)?.rows.map((r) => r.holder?.full),
    ).toEqual(['Frank Sample', 'Grace Example']);
  });
});
