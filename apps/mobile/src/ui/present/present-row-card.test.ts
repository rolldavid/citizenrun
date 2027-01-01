import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { isValidElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { officeRowClosing, officeRowLine } from '@citizenrun/shared/pages/office-row';

import { OfficeTile } from '@/ui/components/office-tile';

import { FIXTURE_NOW, OFFICE_FIXTURES } from './office-summary.fixtures';
import { presentRowCard } from './present-row-card';

// The closing text is pure and lives in C-DeadlineLine's file. The parts that draw the line and the
// tile load modules only a page or a phone can, and this project has neither; the presenter only
// names the tile, and the text needs none of them.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));
vi.mock('@/ui/components/office-tile', () => ({ OfficeTile: (): null => null }));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_NOW };

describe('presentRowCard', () => {
  it('an office as a row card', () => {
    const office = OFFICE_FIXTURES.known;
    const card = presentRowCard(office, t, ctx);
    expect(card.kind).toBe('office');
    expect(card.title).toBe('County Treasurer');
    expect(card.lines).toEqual([
      officeRowLine(office, t, ctx),
      officeRowClosing(office, t, ctx).text,
    ]);
    expect(card.lines).toEqual([
      'Fixture Wren County, ZZ · pays $52,900 a year',
      'Closes Fri, Nov 27',
    ]);
    expect(card.href).toBe(`/office/${office.slug}`);
    expect(Object.keys(card)).not.toContain('testID');
    expect(card.unavailableText).toBeUndefined();
    // The leading element is a large office tile of the office's illustration, hidden beside the title.
    const leading = card.leading;
    expect(isValidElement(leading)).toBe(true);
    expect(leading.type).toBe(OfficeTile);
    expect(leading.props).toEqual({
      illustration: 'county-treasurer',
      size: 'lg',
      decorative: true,
    });
  });

  it('leaves out the line that would only say what is not known', () => {
    const { noDeadline, noElection } = OFFICE_FIXTURES;
    const linesOf = (office: typeof noDeadline) => presentRowCard(office, t, ctx).lines;
    expect(officeRowClosing(noDeadline, t, ctx).text).toBe('Filing closes: date unavailable');
    expect(linesOf(noDeadline)).toEqual([officeRowLine(noDeadline, t, ctx)]);
    expect(officeRowClosing(noElection, t, ctx).text).toBe('Next election not known yet');
    expect(linesOf(noElection)).toEqual([officeRowLine(noElection, t, ctx)]);
  });

  it('a date, never a bare count', () => {
    for (const name of ['known', 'noDeadline', 'estimate'] as const) {
      const office = OFFICE_FIXTURES[name];
      const { lines } = presentRowCard(office, t, ctx);
      for (const line of lines) {
        expect(line, name).not.toMatch(/^\d+ days?$/);
        expect(line, name).not.toMatch(/\d+ days?\b/);
      }
      // A line with a deadline holds its date.
      if (office.filingDeadline !== null) {
        expect(lines[1], name).toMatch(
          /^Closes (Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \d{1,2}/,
        );
      }
    }
    expect(presentRowCard(OFFICE_FIXTURES.estimate, t, ctx).lines[1]).toBe('Closes Fri, Nov 20');
  });
});
