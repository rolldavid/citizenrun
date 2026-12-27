import { createI18n } from '@citizenrun/shared';
import type { ElectionOfficeView, JurisdictionKind, TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { presentElectionOffice } from './present-election-office';
import type { ProofCtx } from './proof-day';

const t = createI18n().getFixedT('en') as unknown as TFunction;
const CTX: ProofCtx = {
  locale: 'en',
  now: new Date('2026-12-27T17:00:00.000Z'),
  zone: 'America/New_York',
};
const SOURCE = 'https://www.wrencounty.example/elections';

const OFFICE: ElectionOfficeView = {
  desk: 'elections',
  place: { name: 'Fixture Wren County', kind: 'county', state: 'NC' },
  phone: '336-555-2368',
  pageUrl: null,
  sourceUrl: SOURCE,
  checkedOn: '2026-12-20',
};

const nameFor = (
  desk: ElectionOfficeView['desk'],
  name: string,
  kind: JurisdictionKind,
  state = 'OH',
): string | undefined =>
  presentElectionOffice({ ...OFFICE, desk, place: { name, kind, state } }, t, CTX)?.name;

describe('presentElectionOffice', () => {
  it('names the office by the kind of its place', () => {
    expect(nameFor('elections', 'Ohio', 'state')).toBe('State elections office');
    expect(nameFor('elections', 'Fixture Alder County', 'county')).toBe('County elections office');
    expect(nameFor('elections', 'Fixture Alder Parish', 'county', 'LA')).toBe(
      'Parish elections office',
    );
    expect(nameFor('elections', 'Fixture Alder city', 'city')).toBe('City elections office');
    expect(nameFor('clerk', 'Fixture Alder city', 'city')).toBe('City clerk');
    expect(nameFor('clerk', 'Fixture Alder village', 'city')).toBe('Village clerk');
    expect(nameFor('clerk', 'Fixture Alder town', 'township', 'VT')).toBe('Town clerk');
    expect(nameFor('clerk', 'Fixture Alder township', 'township', 'MI')).toBe('Township clerk');
    expect(nameFor('elections', 'Fixture Water District', 'special_district')).toBe(
      'Elections office',
    );
  });

  it('gives the number to call, the page to open and the footing of both', () => {
    expect(presentElectionOffice(OFFICE, t, CTX)).toMatchObject({
      name: 'County elections office',
      place: 'Fixture Wren County',
      number: '(336) 555-2368',
      note: null,
      call: { label: 'Call', name: 'Call County elections office, 336 555 2368' },
      page: null,
      source: {
        name: 'County elections office, see the source',
        publisher: 'wrencounty.example',
        url: SOURCE,
        checked: 'Checked Dec 20, 2026',
      },
    });
    expect(
      presentElectionOffice({ ...OFFICE, phone: null, pageUrl: SOURCE }, t, CTX),
    ).toMatchObject({
      number: null,
      call: null,
      page: {
        href: SOURCE,
        label: 'Open',
        name: 'Open County elections office, contact page, wrencounty.example, opens in your browser',
      },
    });
  });

  it('says that a check of more than a year ago may be out of date', () => {
    const noteOn = (checkedOn: string): string | null | undefined =>
      presentElectionOffice({ ...OFFICE, checkedOn }, t, CTX)?.note;
    expect(noteOn('2025-12-27')).toBeNull();
    expect(noteOn('2025-12-26')).toBe('May be out of date.');
  });

  it('is nothing without an office, without a way to reach it, and in an answer of an older server', () => {
    expect(presentElectionOffice(null, t, CTX)).toBeNull();
    expect(presentElectionOffice(undefined, t, CTX)).toBeNull();
    expect(presentElectionOffice({ ...OFFICE, phone: null }, t, CTX)).toBeNull();
  });
});
