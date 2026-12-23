import { describe, expect, it } from 'vitest';
import {
  CT_REPUBLICAN_TOWN_COMMITTEE_CHAIRS,
  SOURCE_IDS,
  ctPartyPeriod,
  parseCtGopTownChairs,
} from './ct-party-batch1.ts';

function buildCtFixture(): string {
  const towns = [
    ['Andover', 'Alice Example'],
    ['Ansonia', 'Bob Sample'],
    ['Ashford', 'Carol Tester'],
    ['Avon', 'David Mock'],
    ['Barkhamsted', 'Eve Fixture'],
    ['Beacon Falls', 'Frank Demo'],
    ['Berlin', 'Grace Alpha'],
    ['Bethany', 'Henry Beta'],
    ['Bethel', 'Irene Gamma'],
    ['Bethlehem', 'Jack Delta'],
    ['Bloomfield', 'Vacant'],
  ] as const;

  const cards = towns
    .map(
      ([town, author]) => `
      <div class="et_pb_testimonial">
        <div class="et_pb_testimonial_content"><p>${town}</p></div>
        <span class="et_pb_testimonial_author">${author}</span>
        <a href="mailto:test@example.org">Email</a>
      </div>`,
    )
    .join('\n');
  return `<!doctype html><html><head><title>Find Your Local GOP - Connecticut Republican Party</title></head><body>${cards}</body></html>`;
}

describe('ct-party-batch1', () => {
  it('parses sitting CT GOP town committee chairs and skips vacancies', () => {
    expect(SOURCE_IDS).toEqual(['ct-republican-town-committee-chairs']);
    expect(ctPartyPeriod('2026-12-23')).toBe(true);
    const res = parseCtGopTownChairs(buildCtFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(CT_REPUBLICAN_TOWN_COMMITTEE_CHAIRS.key);
    expect(res.rows).toHaveLength(10);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.unit.name).toBe('Andover Republican Town Committee');
    expect(res.rows[0]?.holder?.full).toBe('Alice Example');
    expect(res.rows.find((r) => r.seat === 'Bloomfield')).toBeUndefined();
  });

  it('rejects wrong title and expired dates', () => {
    expect(parseCtGopTownChairs('<html><title>Other</title></html>', '2026-12-23').kind).toBe(
      'format',
    );
    expect(parseCtGopTownChairs(buildCtFixture(), '2030-01-01').kind).toBe('format');
  });
});
