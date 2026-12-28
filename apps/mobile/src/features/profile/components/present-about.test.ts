import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { FactLine, LineSource } from '@/lib/view-models/over-time.types';

import { presentAbout } from './present-about';
import type { AboutLine } from './present-about';

const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new Date('2026-11-15T17:00:00.000Z'), zone: null };
const bind = { onReport: null, onClose: vi.fn() };

const SOURCE: LineSource = {
  url: 'https://www.wrencounty.example/officials',
  host: 'wrencounty.example',
  withheld: false,
  quote: 'the words of the page',
  checkedOn: '2026-11-09',
  confidence: 'high',
  stale: false,
};

function fact(kind: FactLine['kind'], values: string[], input: Partial<FactLine> = {}): FactLine {
  return {
    key: `${kind}:${values.join()}`,
    kind,
    values,
    issuer: null,
    year: null,
    statedBy: 'official_page',
    source: SOURCE,
    ...input,
  };
}

const about = (...facts: FactLine[]): AboutLine[] => presentAbout(facts, t, ctx, bind);
const textOf = (...facts: FactLine[]): string | undefined => about(...facts)[0]?.text;

describe('what is known of a person beside the office', () => {
  it('is nothing where nothing is known', () => {
    expect(about()).toEqual([]);
    expect(about(fact('job', [])), 'a fact with no words').toEqual([]);
    expect(about(fact('hobby' as FactLine['kind'], ['Chess'])), 'a later kind').toEqual([]);
  });

  it('has one line for each kind, in one order for everybody', () => {
    const lines = about(
      fact('official_evaluation', ['Meets standards'], { issuer: 'Fixture Commission' }),
      fact('education', ['B.A.'], { issuer: 'Wren College', year: 1998 }),
      fact('job', ['Farmer']),
      fact('public_service', ['Library board']),
      fact('military_service', ['Captain'], { year: 2001 }),
    );
    expect(lines.map(({ label, text }) => `${label}: ${text}`)).toEqual([
      'Job: Farmer',
      'Education: B.A., Wren College, 1998',
      'Military service: Captain, 2001',
      'Public service: Library board',
      'Evaluation: Fixture Commission: Meets standards',
    ]);
  });

  it('is short: what does not fit a line is counted', () => {
    expect(textOf(fact('job', ['Farmer', 'Insurance agent']))).toBe('Farmer · Insurance agent');
    const long = Array.from({ length: 6 }, (_none, n) => `A job of some twenty l${String(n)}`);
    expect(textOf(fact('job', long))).toBe(`${long.slice(0, 3).join(' · ')} ·\u00a03\u00a0more`);
    const one = 'x'.repeat(160);
    expect(textOf(fact('job', [one])), 'the first always stands whole').toBe(one);
  });

  it('never says an evaluation without who made it', () => {
    const said = ['Recommended for retention'];
    expect(textOf(fact('official_evaluation', said, { issuer: 'Fixture Bar', year: 2024 }))).toBe(
      'Fixture Bar, 2024: Recommended for retention',
    );
    // The site it stands on is not who made it.
    expect(about(fact('official_evaluation', said))).toEqual([]);
    expect(about(fact('official_evaluation', said, { issuer: ' ' }))).toEqual([]);
  });

  it('opens every fact of its kind with who states it, the quote and the day', () => {
    const [line] = about(
      fact('job', ['Farmer'], { statedBy: 'person' }),
      fact('job', ['Bookkeeper'], {
        statedBy: 'ballot',
        source: { ...SOURCE, confidence: 'medium', url: null, host: null, withheld: true },
      }),
    );
    expect(line?.proof).toMatchObject({
      label: 'Job',
      value: 'Farmer · Bookkeeper',
      confidenceLevel: 'medium',
    });
    expect(line?.proof.sources).toEqual([
      {
        publisher: 'wrencounty.example',
        url: SOURCE.url,
        quote: 'the words of the page',
        checked: 'Checked Nov 9, 2026',
        value: 'Farmer · Stated by the person',
      },
      expect.objectContaining({
        publisher: 'Address not shown because it holds personal details',
        value: 'Bookkeeper · Stated on the ballot',
      }),
    ]);
  });

  it('leaves out a quote that only says the fact again', () => {
    const quoteOf = (quote: string): string | null | undefined =>
      about(fact('job', ['Farmer', 'Bookkeeper'], { source: { ...SOURCE, quote } }))[0]?.proof
        .sources[0]?.quote;
    expect(quoteOf('farmer, bookkeeper')).toBeNull();
    expect(quoteOf('Farmer and bookkeeper in Wren')).toBe('Farmer and bookkeeper in Wren');
  });

  it('says of one fact only who states it: its words head the sheet', () => {
    const by = (statedBy: string): string | null | undefined =>
      about(fact('job', ['Farmer'], { statedBy: statedBy as FactLine['statedBy'] }))[0]?.proof
        .sources[0]?.value;
    expect(by('official_page')).toBe('Stated on an official page');
    expect(by('dataset')).toBe('From a public data set');
    expect(by('a later word')).toBeNull();
  });
});
