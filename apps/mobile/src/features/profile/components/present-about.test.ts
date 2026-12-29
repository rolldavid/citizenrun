import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import type { FactLine, LineSource, RoleLine } from '@/lib/view-models/over-time.types';

import { presentAbout, presentAboutRoles } from './present-about';
import type { AboutLine } from './present-about';

const t = createI18n().getFixedT('en') as unknown as TFunction;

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

const about = (...facts: FactLine[]): AboutLine[] => presentAbout(facts, t);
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

  it('has the words alone, with nothing of where they were read or who states them', () => {
    const [line] = about(fact('job', ['Farmer'], { statedBy: 'dataset' }));
    expect(line).toEqual({
      kind: 'job',
      label: 'Job',
      text: 'Farmer',
      testID: 'person.about-job',
    });
  });

  it('says what a person says of themselves as theirs, apart from what others state', () => {
    const own = {
      statedBy: 'person',
      source: { ...SOURCE, host: 'fixture-for-wren.example' },
    } as const;
    expect(textOf(fact('job', ['Farmer'], own))).toBe('Farmer · From their campaign site');
    expect(textOf(fact('job', ['Teacher']), fact('job', ['Farmer'], own))).toBe(
      'Teacher\nFarmer · From their campaign site',
    );
    // What somebody else states too needs no such words.
    expect(textOf(fact('job', ['Farmer']), fact('job', ['Farmer'], own))).toBe('Farmer');
    // Their statement in a voter guide of the state is no campaign site.
    const guide = { ...own, source: { ...SOURCE, host: 'sos.fixture.gov' } };
    expect(textOf(fact('job', ['Farmer'], guide))).toBe('Farmer · In their own words');
  });

  it('is said whole: nothing is only counted, for nothing opens the rest', () => {
    const long = Array.from({ length: 6 }, (_none, n) => `A job of some twenty l${String(n)}`);
    expect(textOf(fact('job', long))).toBe(long.join(' · '));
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
});

describe('the roles of a person inside a body', () => {
  const role = (text: string, input: Partial<RoleLine> = {}): RoleLine => ({
    key: text,
    role: 'other',
    text,
    chosenBy: null,
    since: null,
    source: SOURCE,
    pay: null,
    ...input,
  });
  const rolesOf = (...roles: RoleLine[]): string | undefined =>
    presentAboutRoles(roles, t, 'en')?.text;

  it('are not said again where the line under the name says all of them', () => {
    expect(rolesOf()).toBeUndefined();
    expect(rolesOf(role('Council president'), role('Committee chair'))).toBeUndefined();
  });

  it('are the ones that line has no room for, and what is known of each', () => {
    expect(
      presentAboutRoles([role('Whip'), role('Clerk'), role('Chair of Roads')], t, 'en'),
    ).toEqual({
      kind: 'roles',
      label: 'Role',
      text: 'Chair of Roads',
      testID: 'person.about-roles',
    });
    expect(
      rolesOf(
        role('Council president', {
          since: '2026-01',
          chosenBy: 'the council',
          pay: { annualCents: 6_000_000, source: SOURCE },
        }),
      ),
    ).toBe('Council president · Since Jan 2026 · Chosen by the council · $60,000 a year');
  });
});
