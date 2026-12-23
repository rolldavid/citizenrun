import { describe, expect, it } from 'vitest';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  WI_WCCA_DIRECTORY_URL,
  parseWiWccaClerksJson,
  wiWccaClerkTitle,
} from './wi-wcca-clerks.ts';

const SAMPLE_JSON = [
  {
    title: { rendered: 'Wood County' },
    link: 'https://wisconsincountyclerks.org/counties/wood-county/',
    content: {
      rendered:
        '<div><h3 class="single-section__name">Alex Morgan</h3><span>100 Main St</span><span>555-0100</span></div>',
    },
  },
  {
    title: { rendered: 'Adams County' },
    link: 'https://wisconsincountyclerks.org/counties/adams-county/',
    content: {
      rendered: '<div><h3 class="single-section__name">Jordan Ellis</h3></div>',
    },
  },
  {
    title: { rendered: 'Dane County' },
    content: {
      rendered: '<div><h3 class="single-section__name">Acting Clerk</h3></div>',
    },
  },
];

describe('wi-wcca-clerks', () => {
  it('parses sitting county clerks from the WordPress JSON feed and drops contact fields', () => {
    const parsed = parseWiWccaClerksJson(SAMPLE_JSON, {
      sourceUrl: WI_WCCA_DIRECTORY_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows[0]?.unit.name).toBe('Adams County');
    expect(parsed?.rows[0]?.holder?.full).toBe('Jordan Ellis');
    expect(parsed?.rows[1]?.unit.name).toBe('Wood County');
    expect(parsed?.rows[1]?.holder?.full).toBe('Alex Morgan');
    expect(parsed?.unread).toContain('Dane County | non_sitting');
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows.every((row) => !rowCarriesContact(row))).toBe(true);
  });

  it('maps canonical Wisconsin clerk titles and rejects malformed JSON payloads', () => {
    expect(wiWccaClerkTitle('Wood County', 'Clerk')).toBe('Wood County Clerk');
    expect(wiWccaClerkTitle('Wood County', 'Sheriff')).toBeNull();
    expect(
      parseWiWccaClerksJson(
        { bad: true },
        {
          sourceUrl: WI_WCCA_DIRECTORY_URL,
          readOn: '2026-12-23',
        },
      ),
    ).toBeNull();
  });
});
