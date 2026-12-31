import { describe, expect, it } from 'vitest';
import { deskNamed } from './contact-desks.ts';
import { hoursText } from './contact-hours.ts';
import { siteOf, sourceOf } from './contact-hosts.ts';
import {
  BContactPointSchema,
  OWN_UNIT,
  contactBodyKey,
  contactPointKey,
  contactPointSet,
  contactTakedownKeys,
  isRefusedContactPoint,
} from './contact-points.ts';
import type { BContactPoint, ContactPointProblem, ContactUnit } from './contact-points.ts';
import { FORMS_UNIT } from './contact-forms.fixtures.ts';
import { RULES, TOWN, UNIT_KEY, point, readRow, unitOf } from './contact-rows.fixtures.ts';
import type { PointChange } from './contact-rows.fixtures.ts';
import { unitCore, unitWords } from './contact-text.ts';

const OTHER = unitOf({ key: 'census:654321', name: 'Other Town' });
const THEIRS = { owner_key: OTHER.key };

/** What a file of these rows gives: the reason, or the stored value, of each. */
function together(rows: readonly (readonly [PointChange, ContactUnit?])[]): string[] {
  const set = contactPointSet<number>(RULES);
  rows.forEach(([change, unit = TOWN], at) => {
    set.add(at, point(change), unit);
  });
  const said = new Map<number, string>([
    ...set.problems().map(({ ref, problem }) => [ref, problem] as const),
    ...set.points().map(({ ref, point: read }) => [ref, read.value] as const),
  ]);
  return rows.map((_, at) => said.get(at) ?? 'neither');
}

const read = (change: PointChange, unit?: Partial<ContactUnit>) => readRow(['', change, unit]);
const value = (change: PointChange, unit?: Partial<ContactUnit>): string => {
  const row = read(change, unit);
  return typeof row === 'string' ? row : row.value;
};
const desk = (change: PointChange): string => {
  const row = read(change);
  return typeof row === 'string' ? row : row.desk;
};
const HALL = 'Town Hall, 201 S. Main Street, Suite B, Fixture, NC 27000';
const address = (text: string, quote = text): PointChange => ({
  kind: 'postal_address',
  label: 'mailing address',
  value: text,
  quote,
});

describe('B-contact_points', () => {
  it('takes each kind for a unit, a body and an office', () => {
    for (const [kind, text] of [
      ['phone', '(336) 555-2368'],
      ['postal_address', 'PO Box 12, Fixture, NC 27000'],
      ['office_mailbox', 'clerk@town.example.test'],
      ['hours', 'Mon-Fri 8 am - 5 pm'],
      ['social_account', 'https://www.facebook.com/fixturetown'],
      ['meeting_link', 'https://town.example.test/meetings'],
      ['contact_page', 'https://town.example.test/contact'],
    ] as const) {
      for (const [owner_kind, owner_key] of [
        ['unit', UNIT_KEY],
        ['body', contactBodyKey(UNIT_KEY, 'city-council')],
        ['office', 'fixture-town-mayor'],
      ] as const) {
        const row = point({ kind, value: text, owner_kind, owner_key });
        expect(BContactPointSchema.safeParse(row).success, `${kind} ${owner_kind}`).toBe(true);
      }
    }
  });

  it('never takes a person, a held row, or a row without its proof', () => {
    const wrong: Record<string, unknown>[] = [
      { person_name: 'Jane Roe' },
      { owner_kind: 'person' },
      { confirmation: 'held' },
      { quote: '' },
      { source_url: 'http://town.example.test/' },
      { source_url: 'https://town.example.test/?to=jane%40town.example.test' },
      { source_url: 'https://jane@town.example.test/' },
      { checked_at: '2026-02-30' },
      { owner_key: 'census:123456|mayor' },
      { label: 'main \ud800 office' },
      { source_key: 'unit|census:123456|phone|1' },
    ];
    for (const change of wrong) {
      expect(BContactPointSchema.safeParse({ ...point(), ...change }).success).toBe(false);
    }
  });

  it('is keyed by owner, kind and value: not by the label or by how the value is written', () => {
    const key = (change: PointChange): string => contactPointKey(point(change));
    expect(key({ value: '336.555.2368' })).toBe(key({ label: 'clerk' }));
    expect(key(address('201 South Main Street, Suite B, Fixture, NC 27000'))).toBe(
      key(address('201 S. Main St., Ste. B, Fixture, NC 27000')),
    );
    expect(
      key({ kind: 'social_account', value: 'https://m.facebook.com/FixtureTown/?ref=1' }),
    ).toBe(key({ kind: 'social_account', value: 'https://www.facebook.com/fixturetown' }));
    expect(key({ owner_kind: 'office', owner_key: 'mayor' })).not.toBe(key({}));
    expect(key({ value: '(336) 555-2369' })).not.toBe(key({}));
  });
});

describe('what is stored of a contact point', () => {
  it('is a desk of the catalog, by the label or the role', () => {
    expect(desk({ label: 'Accounts receivable' })).toBe('accounts_receivable');
    expect(desk({ label: 'office phone (site footer)' })).toBe('main_office');
    expect(desk({ label: 'Fixture Town Hall' })).toBe('main_office');
    expect(desk({ label: 'phone', official_role: 'Town Clerk' })).toBe('clerk');
    expect(desk({ label: 'water billing', official_role: 'Town Clerk' })).toBe('utility_billing');
    expect(desk({ label: 'Finance, Payroll' })).toBe('finance');
    expect(desk({ label: 'Jane Roe' })).toBe('desk_not_known');
    expect(desk({ label: 'Power, Town Clerk' })).toBe('desk_not_known');
    expect(desk({ label: 'clerk', official_role: 'Mayor Hall' })).toBe('desk_not_known');
  });

  it('is a value written again from its parts', () => {
    expect(value({ value: '336.555.2368' })).toBe('(336) 555-2368');
    expect(value(address(HALL))).toBe('201 S Main St, Ste B, Fixture, NC 27000');
    expect(value(address('City of Fixture, P.O. BOX 40, FIXTURE, NORTH CAROLINA 27000-0040'))).toBe(
      'PO Box 40, Fixture, NC 27000-0040',
    );
    expect(value(address('Jane Roe Town Hall, 14 Elm St, Fixture, NC 27000'))).toBe(
      '14 Elm St, Fixture, NC 27000',
    );
    expect(
      value({
        kind: 'office_mailbox',
        value: 'Clerk@Town.Example.Test',
        quote: 'clerk@town.example.test',
      }),
    ).toBe('clerk@town.example.test');
    expect(
      value({ kind: 'social_account', value: 'https://twitter.com/FixtureTown?lang=en' }),
    ).toBe('https://x.com/FixtureTown');
  });

  it('is a street with the marks of its number and its name in full', () => {
    const at = (street: string): string =>
      value(address(`${street}, Fixture, NC 27000`, `Town Hall, ${street}, Fixture`));
    for (const [given, shown] of [
      ['100 Court Street', '100 Court St'],
      ['1 Plaza Drive', '1 Plaza Dr'],
      ['14 - 16 Elm Street', '14-16 Elm St'],
      ['14 1/2 Elm Street', '14 1/2 Elm St'],
      ['12500 N 400 E', '12500 N 400 E'],
      ['14 Elm Court', '14 Elm Ct'],
    ] as const) {
      expect(at(given), given).toBe(`${shown}, Fixture, NC 27000`);
      // What is stored reads the same again.
      expect(at(shown), shown).toBe(`${shown}, Fixture, NC 27000`);
    }
  });

  it('is hours with every day and time spelled the same way', () => {
    expect(hoursText('Mon. - Fri. 8:00am-4:30 p.m.; closed 12-1 for lunch')).toBe(
      'Monday - Friday 8:00 AM - 4:30 PM; closed 12:00 - 1:00 for lunch',
    );
    expect(hoursText('M-Th 9-5')).toBe('Monday - Thursday 9:00 - 5:00');
    expect(hoursText('1st and 3rd Monday, 5:30 pm')).toBe('1st and 3rd Monday, 5:30 PM');
    expect(hoursText('By appointment')).toBe('By appointment');
    for (const no of ['Call after 5', 'Mon 9-5 Jane', '336 555 2368', 'Monday', '25-26', 'open']) {
      expect(hoursText(no), no).toBeNull();
    }
  });
});

describe('what proves a contact point', () => {
  it('is a page of the unit, its state, its county or a national directory', () => {
    const from = (url: string, unit: Partial<ContactUnit> = {}): string | null =>
      sourceOf(new URL(url), unitOf(unit));
    expect(from('https://town.example.test/contact')).toBe('own');
    expect(from('https://water.town.example.test/')).toBe('own');
    expect(from('https://www.townoffixturenc.gov/')).toBe('own');
    expect(from('https://www.sos.nc.gov/divisions')).toBe('government');
    expect(from('https://www.census.gov/governments')).toBe('government');
    expect(
      from('https://carto.nationalmap.gov/arcgis/rest/services/structures/MapServer/39/query'),
    ).toBe('government');
    const county = { countyWebsite: 'https://www.county.example.test/' };
    expect(from('https://county.example.test/towns', county)).toBe('government');
    expect(from('https://county.example.test/towns')).toBeNull();
    // The .gov name registered to the unit's county, a name below it, and no other county's.
    const registered = { countyGovSite: 'https://wrencounty.gov/' };
    expect(from('https://www.wrencounty.gov/towns', registered)).toBe('government');
    expect(from('https://clerk.wrencounty.gov/towns', registered)).toBe('government');
    for (const other of ['fernwrencounty.gov', 'ferncounty.gov', 'wrencounty.gov.example.test']) {
      expect(from(`https://${other}/towns`, registered), other).toBeNull();
    }
    expect(from('https://www.wrencounty.gov/towns')).toBeNull();
    // The field holds a .gov name or proves nothing.
    expect(
      from('https://county.example.test/towns', { countyGovSite: 'https://county.example.test/' }),
    ).toBeNull();
    expect(from('https://www.othertown.gov/')).toBeNull();
    expect(from('https://sos.va.gov/')).toBeNull();
    expect(from('https://town.example.test.evil.example/')).toBeNull();
    const below = { website: 'https://villages.example.test/fixture/' };
    expect(from('https://villages.example.test/fixture/contact', below)).toBe('own');
    expect(from('https://villages.example.test/fixtures/contact', below)).toBeNull();
    expect(from('https://mail.villages.example.test/fixture/', below)).toBeNull();
    expect(siteOf('https://www.facebook.com/fixturetown')).toBeNull();
  });

  it('is a quote that holds the value', () => {
    const quoted = (quote: string): string => value({ quote });
    expect(quoted('Contact us')).toBe('quote_without_value');
    expect(quoted('Clerk 336 / 555 / 2368')).toBe('(336) 555-2368');
    expect(quoted('Clerk 555-2368')).toBe('(336) 555-2368');
    expect(quoted('Clerk 919-555-2368')).toBe('quote_without_value');
    expect(quoted('Main office 336-555-2368, clerk 336-555-7000')).toBe('(336) 555-2368');
    expect(quoted('Clerk 336-555-2368, main office 336-555-7000')).toBe('several_numbers');
    expect(quoted('Town Hall 336-555-2368 Fax 336-555-2369')).toBe('(336) 555-2368');
    expect(value(address('PO Box 12, Fixture, NC 27000', 'PO Box 120, Fixture'))).toBe(
      'quote_without_value',
    );
    expect(value({ kind: 'hours', value: 'Mon-Fri 9-5', quote: 'Open Mon-Fri 9-4' })).toBe(
      'quote_without_value',
    );
  });

  it('is an area code that another row of the unit proves', () => {
    const short: PointChange = { value: '(336) 555-7000', quote: 'Clerk 555-7000' };
    expect(together([[short]])).toEqual(['quote_without_value']);
    expect(together([[short], [{}]])).toEqual(['(336) 555-7000', '(336) 555-2368']);
    expect(together([[short], [{}, OTHER]])[0]).toBe('quote_without_value');
  });

  it('is a public building beside a street', () => {
    const at = (quote: string): string => value(address('14 Elm St, Fixture, NC 27000', quote));
    expect(at('Town Hall, 14 Elm Street, Fixture')).toBe('14 Elm St, Fixture, NC 27000');
    expect(at('Town office, 14 Elm Street, Fixture')).toBe('14 Elm St, Fixture, NC 27000');
    expect(at('Town office: 14 Elm Street, Fixture')).toBe('no_public_building');
    expect(at('14 Elm Street, Fixture')).toBe('no_public_building');
    expect(at('Mail for Town Hall: 14 Elm Street')).toBe('no_public_building');
    const directory = { website: null };
    const source_url = 'https://www.census.gov/governments';
    const listed = (quote: string): string =>
      value({ ...address('14 Elm St, Fixture, NC 27000', quote), source_url }, directory);
    expect(listed('Town office, 14 Elm St')).toBe('no_public_building');
    expect(listed('Town Hall, 14 Elm St')).toBe('14 Elm St, Fixture, NC 27000');
  });

  it('never names a holder or a candidate the bundle knows', () => {
    const unit = { people: ['Marina Wells', 'Dale J. Tibbets'] };
    expect(value({ quote: 'Tibbets, clerk 336-555-2368' }, unit)).toBe('person_named');
    expect(value({ source_url: 'https://town.example.test/tibbets' }, unit)).toBe('person_named');
    expect(value({ quote: 'Wells and septic 336-555-2368' }, unit)).toBe('(336) 555-2368');
    expect(value({ quote: 'Clerk Wells 336-555-2368' }, unit)).toBe('person_named');
  });
});

describe('the source of a contact point', () => {
  const pageOf = (source_url: string, unit: Partial<ContactUnit> = {}): string => {
    const row = read({ source_url }, unit);
    return typeof row === 'string' ? row : row.source_page;
  };

  it('is shown whole only when every part of its address is a known word', () => {
    expect(pageOf('https://www.town.example.test/departments/town-clerk')).toBe(
      'https://www.town.example.test/departments/town-clerk',
    );
    expect(pageOf('https://town.example.test/clerk/roe')).toBe('https://www.town.example.test/');
    expect(pageOf('https://town.example.test/contact?id=12')).toBe(
      'https://www.town.example.test/',
    );
    expect(pageOf('https://town.example.test/5552368')).toBe('https://www.town.example.test/');
    expect(pageOf('https://library.town.example.test/hours')).toBe(
      'https://library.town.example.test/hours',
    );
    expect(pageOf('https://roe.town.example.test/contact')).toBe('https://www.town.example.test/');
    const county = { countyWebsite: 'https://www.county.example.test/' };
    expect(pageOf('https://county.example.test/towns/roe', county)).toBe(
      'https://www.county.example.test/',
    );
    expect(pageOf('https://elections.nc.gov/x1')).toBe('https://elections.nc.gov/');
    expect(pageOf('https://roe.fixturenc.gov/contact')).toBe('https://fixturenc.gov/');
  });

  it('is no other body below its state’s name, and no candidate’s site', () => {
    expect(pageOf('https://roe.nc.gov/contact')).toBe('source_not_official');
    expect(pageOf('https://fixture.nc.gov/contact')).toBe('https://fixture.nc.gov/contact');
    const website = 'https://roeforclerk.example.test/';
    expect(pageOf(website, { website })).toBe('source_not_official');
  });

  it('is no page of who runs, however its address joins the words', () => {
    for (const path of [
      '2026primary.pdf',
      'primary2026',
      'docs/2026PrimaryList.pdf',
      'clerk/who-is-running',
      'clerk/whos-running',
      'clerk/cand-list',
      'clerk/cand2026',
      'clerk/slate',
      'clerk/petitions-2026',
      'clerk/petition',
      'clerk/voter-guide',
      'clerk/voterguide2026',
    ]) {
      const source_url = `https://town.example.test/${path}`;
      expect(read({ source_url }), path).toBe('campaign');
      const elections = { source_url, label: 'elections', quote: 'Elections 336-555-2368' };
      expect(read(elections), path).toBe('campaign');
    }
    for (const path of ['primary-school/contact', 'primarycare2', 'departments/town-clerk']) {
      expect(pageOf(`https://town.example.test/${path}`), path).toContain('https://');
    }
  });

  it('is no unknown page for a post of one person, unless the quote names its office', () => {
    // Lists of candidates by their addresses, and pages whose words are on no list.
    const LISTS = `2026primary.pdf primary2026 2026Primary who-is-running WhoIsRunning whoisrunning
      who_is_running_2026 whos-running cand-list.pdf CandList2026.pdf candlist.pdf 2026-slate.pdf
      slate2026.pdf petitions/2026 petition-filers voter-guide/2026 voterguide VoterGuide2026
      voters-guide running-2026 running-for-office 2026-general general2026 qualifiedlist
      qualifying-2026 nominees nominations caucus2026 offices-up-in-2026 sample_ballot Race2026
      townclerkrace contest12 filed-for-office certified-list docs/seats-2026.pdf primary%202026
      2026-Prim.pdf`.split(/\s+/);
    expect(LISTS).toHaveLength(38);
    const county = { countyWebsite: 'https://www.county.example.test/' };
    const N = '336-555-2368';
    for (const path of LISTS) {
      for (const site of ['https://town.example.test/', 'https://www.county.example.test/']) {
        for (const quote of [
          `Town Clerk ${N}`,
          `Office: Town Clerk Phone: ${N}`,
          `Office name: Town Clerk Phone: ${N}`,
          `Office (Town Clerk) Phone ${N}`,
          `Office of Town Clerk Phone ${N}`,
        ]) {
          const row = read({ label: 'Town clerk', quote, source_url: `${site}${path}` }, county);
          expect(typeof row, `${site}${path} ${quote}`).toBe('string');
        }
      }
    }
    const source_url = 'https://town.example.test/fixture-notices';
    const clerk = (quote: string): PointChange => ({ label: 'clerk', quote, source_url });
    expect(read(clerk(`Town Clerk ${N}`))).toBe('office_not_named');
    for (const quote of [
      `Town Clerk’s Office: ${N}`,
      `Clerk's Office ${N}`,
      `Town Clerk, office phone ${N}`,
      `Town Clerk Office Phone ${N}`,
    ]) {
      expect(value(clerk(quote)), quote).toBe('(336) 555-2368');
    }
    for (const label of ['Highway superintendent', 'Council president', 'Surveyor']) {
      const post = (quote: string): PointChange => ({ label, quote, source_url });
      expect(read(post(`${label} ${N}`)), label).toBe('office_not_named');
      expect(value(post(`${label}, office phone ${N}`)), label).toBe('(336) 555-2368');
    }
    // A desk of several people is no post, and a page of known words needs no more.
    expect(value({ source_url, label: 'main office', quote: `Main office ${N}` })).toBe(
      '(336) 555-2368',
    );
    for (const path of ['', 'town-clerk', 'departments/clerk', 'contact']) {
      const known = {
        ...clerk(`Town Clerk ${N}`),
        source_url: `https://town.example.test/${path}`,
      };
      expect(value(known), path).toBe('(336) 555-2368');
    }
  });

  it('is no unknown page for the mailbox of a post either', () => {
    const mailbox = (name: string, quote = 'Email'): PointChange => ({
      kind: 'office_mailbox',
      label: 'office mailbox',
      value: `${name}@town.example.test`,
      quote: `${quote} ${name}@town.example.test`,
      source_url: 'https://town.example.test/fixture-notices',
    });
    for (const name of ['clerk', 'townclerk', 'mayor', 'town.clerk', 'treasurer']) {
      expect(read(mailbox(name)), name).toBe('office_not_named');
      expect(value(mailbox(name, 'Office email')), name).toContain('@town.example.test');
      const contact = { ...mailbox(name), source_url: 'https://town.example.test/contact' };
      expect(value(contact), name).toContain('@town.example.test');
    }
    for (const name of ['info', 'clerksoffice', 'water']) {
      expect(value(mailbox(name)), name).toContain('@town.example.test');
    }
  });

  it('proves no office by the heading of a post', () => {
    const county = { countyWebsite: 'https://www.county.example.test/' };
    const from = (quote: string): PointChange => ({
      source_url: 'https://www.county.example.test/towns',
      label: 'clerk',
      quote,
    });
    for (const quote of [
      'Office: Town Clerk 336-555-2368',
      'Office name: Town Clerk 336-555-2368',
      'Office Title - Town Clerk 336-555-2368',
      'Office (Town Clerk) 336-555-2368',
      'Office [Clerk] 336-555-2368',
      'Office / Clerk: 336-555-2368',
      'Office title: "Town Clerk" 336-555-2368',
      'Office... Clerk 336-555-2368',
      'Office No. 3 Town Clerk Phone 336-555-2368',
      'Office No 3: Town Clerk 336-555-2368',
      'Office Position: Town Clerk Phone 336-555-2368',
      'Office Position No. 2 - Town Clerk 336-555-2368',
      'Office 1: Town Clerk Phone 336-555-2368',
      'Office #12 Town Clerk 336-555-2368',
    ]) {
      expect(typeof read(from(quote), county), quote).toBe('string');
      expect(['office_not_named', 'words_beside_value'], quote).toContain(
        read(from(quote), county),
      );
    }
    expect(value(from('Town Clerk’s Office: 336-555-2368'), county)).toBe('(336) 555-2368');
  });

  it('is no page of an election, but for the elections desk', () => {
    const source_url = 'https://town.example.test/elections/office';
    expect(read({ source_url })).toBe('campaign');
    const elections = { source_url, label: 'elections', quote: 'Elections 336-555-2368' };
    expect(value(elections)).toBe('(336) 555-2368');
    expect(value({ ...elections, source_url: `${source_url}/candidates` })).toBe('campaign');
  });
});

describe('the contact points of a file together', () => {
  it('refuse a street two units use, and not one a unit and its own office use', () => {
    const office = { owner_kind: 'office', owner_key: 'fixture-town-mayor' } as const;
    const stored = '201 S Main St, Ste B, Fixture, NC 27000';
    expect(together([[address(HALL)], [{ ...address(HALL), ...office }]])).toEqual([
      stored,
      stored,
    ]);
    expect(together([[address(HALL)], [{ ...address(HALL), ...THEIRS }, OTHER]])).toEqual([
      'shared_street',
      'shared_street',
    ]);
    // The other unit's row is refused itself, and still shows the street to be somebody's.
    const bare = address('201 S Main St, Fixture, NC 27000');
    expect(together([[address(HALL)], [{ ...bare, ...THEIRS }, OTHER]])).toEqual([
      'shared_street',
      'no_public_building',
    ]);
  });

  it('refuse a value everywhere in the unit once one row shows it to be private', () => {
    const home: PointChange = {
      quote: 'Clerk, home 336-555-2368',
      owner_kind: 'office',
      owner_key: 'fixture-town-clerk',
    };
    expect(together([[{}], [home]])).toEqual(['home_line', 'home_line']);
    expect(together([[{}, OTHER], [home]])[0]).toBe('(336) 555-2368');
  });

  it('refuse the second row of one key', () => {
    expect(together([[{}], [{ label: 'clerk' }]])).toEqual(['(336) 555-2368', 'repeated']);
  });
});

describe('the keys of a takedown', () => {
  const keys = (change: PointChange, row: Partial<BContactPoint> = {}): string[] => {
    const full = point({ ...change, ...row });
    const stored = read(change);
    if (typeof stored === 'string') {
      throw new Error(stored);
    }
    return contactTakedownKeys(UNIT_KEY, { ...full, value_keys: stored.value_keys });
  };

  it('are the row’s own and one for each part of its value, in its unit', () => {
    const [own, ...parts] = keys(address('PO Box 88, Town Hall, 201 S Main St, Fixture, NC 27000'));
    expect(own).toMatch(/^unit\|census:123456\|postal_address\|[0-9a-f]{32}$/);
    // The street and the box each by the town and by the ZIP code, and both for the unit alone.
    expect(parts).toHaveLength(6);
    const street = keys(address(HALL)).slice(1);
    const box = keys(address('PO Box 88, Fixture, NC 27000')).slice(1);
    expect(new Set(parts)).toEqual(new Set([...street, ...box]));
    expect(parts.join()).not.toContain('Main');
  });
});

describe('one contact in its many spellings', () => {
  const keysOf = (change: PointChange): string[] => {
    const stored = read(change, FORMS_UNIT);
    if (typeof stored === 'string') {
      throw new Error(`${stored}: ${change.value ?? ''}`);
    }
    return contactTakedownKeys(UNIT_KEY, {
      source_key: 'fixture',
      kind: change.kind ?? 'phone',
      value_keys: stored.value_keys,
    }).slice(1);
  };
  /** The keys that hold in other units too. */
  const wideKeysOf = (change: PointChange): string[] =>
    keysOf(change).filter((key) => !key.includes(OWN_UNIT));
  const at = (street: string, place = 'Fixture, NC 27000'): PointChange =>
    address(`${street}, ${place}`, `Town Hall, ${street}, Fixture`);
  const link =
    (kind: 'contact_page' | 'meeting_link' | 'social_account') =>
    (text: string): PointChange => ({ kind, value: text, label: 'website', quote: 'Contact' });
  const hours = (text: string): PointChange => ({
    kind: 'hours',
    label: 'office hours',
    value: text,
    quote: `Hours: ${text}`,
  });
  const page = 'https://town.example.test';
  const cases: [string, (text: string) => PointChange, string[]][] = [
    [
      'a street',
      at,
      [
        '14 E Elm St',
        '14 Elm Street',
        '014 Elm St',
        '14 Elm St E',
        '14A Elm St',
        '14 A Elm St',
        '14 Elm Ave',
      ],
    ],
    [
      'a county road',
      at,
      [
        '4410 County Road 12',
        '4410 CR 12',
        '4410 Co Rd 12',
        '4410 Co. Road 12',
        '4410 County Highway 12',
        '4410 Rd 12',
      ],
    ],
    [
      'a national road',
      at,
      [
        '5000 US Highway 9',
        '5000 US 9',
        '5000 US-9',
        '5000 Highway 9',
        '5000 US Hwy. 9 N',
        '5000 N US Route 9',
      ],
    ],
    [
      'a state road',
      at,
      ['120 State Route 7', '120 SR 7', '120 NC 7', '120 NC Highway 7', '120 Hwy 7', '120 Route 7'],
    ],
    [
      'a street of a long name',
      at,
      [
        '8 Martin Luther King Jr Blvd',
        '8 Dr Martin Luther King Jr Blvd',
        '8 Martin Luther King Blvd',
        '8 MLK Blvd',
      ],
    ],
    ['a saint', at, ['9 Saint Mary St', '9 St Mary St', '9 St. Marys St', '9 St. Mary’s St']],
    ['a name in two words', at, ['9 Old Mill Rd', '9 Oldmill Rd', '9 Mill Rd']],
    ['a box', at, ['PO Box 12', 'P.O. Box 012', 'POB 12', 'PO Drawer 12', 'PO Box 12-A']],
    [
      'a page',
      link('contact_page'),
      [
        `${page}/contact`,
        'https://www.town.example.test/Contact/',
        `${page}/contact-us`,
        `${page}/contact.html`,
        `${page}/index.php/contact`,
        `${page}/en/contact/index.html`,
      ],
    ],
    [
      'an account',
      link('social_account'),
      ['https://www.facebook.com/fixturetown', 'https://m.facebook.com/Fixture.Town/?ref=x'],
    ],
    ['hours', hours, ['Mon-Fri 8-5', 'Monday - Friday 8:00 AM - 5:00 PM', 'By appointment only']],
  ];
  for (const [what, change, spellings] of cases) {
    it(`is taken down once for all: ${what}`, () => {
      // Hours hold in their own unit alone; every other value is one wherever it holds.
      const keys = what === 'hours' ? keysOf : wideKeysOf;
      const [first = [], ...others] = spellings.map((text) => keys(change(text)));
      for (const [index, own] of others.entries()) {
        expect(
          own.some((key) => first.includes(key)),
          spellings[index + 1],
        ).toBe(true);
      }
    });
  }

  it('is one page as a meeting link and as a contact page, and another page is another', () => {
    const [meetings, contact] = ['meetings', 'contact'].map((name) =>
      keysOf(link('contact_page')(`${page}/${name}`)),
    );
    expect(keysOf(link('meeting_link')(`${page}/meetings`))).toEqual(meetings);
    expect(contact).not.toEqual(meetings);
    expect(wideKeysOf(at('14 Oak St'))).not.toEqual(wideKeysOf(at('14 Elm St')));
    expect(wideKeysOf(at('15 Elm St'))).not.toEqual(wideKeysOf(at('14 Elm St')));
  });

  it('is any street of its own unit, however it is written, and no box', () => {
    const own = (change: PointChange): string[] =>
      keysOf(change).filter((key) => key.includes(OWN_UNIT));
    const street = own(at('14 Elm St'));
    expect(street).toHaveLength(1);
    for (const text of ['14-16 Elm St', '16 Elm St', '14 Elmwood Ave', '9 Oak Ct', '4410 CR 12']) {
      expect(own(at(text)), text).toEqual(street);
    }
    expect(own(at('PO Box 12'))).not.toEqual(street);
    expect(own(at('PO Box 12', 'Raleigh, NC 27600'))).toEqual(own(at('PO Box 12')));
  });

  it('is an address of one town in other units, by its name or its ZIP code', () => {
    for (const text of ['PO Box 1', '14 Elm St']) {
      const here = wideKeysOf(at(text));
      const shares = (place: string): boolean =>
        wideKeysOf(at(text, place)).some((key) => here.includes(key));
      expect(shares('Fixture, NC'), text).toBe(true);
      expect(shares('Raleigh, NC 27000'), text).toBe(true);
      expect(shares('Raleigh, NC 27600'), text).toBe(false);
    }
  });
});

describe('a stored contact point', () => {
  it('is refused by the rules of today for its value or its source', () => {
    const refusedNow = (row: Partial<Parameters<typeof isRefusedContactPoint>[0]>): boolean =>
      isRefusedContactPoint(
        {
          kind: 'phone',
          value: '(336) 555-2368',
          desk: 'main_office',
          source_url: 'https://town.example.test/',
          ...row,
        },
        TOWN,
        RULES,
      );
    expect(refusedNow({})).toBe(false);
    expect(refusedNow({ source_url: 'https://people.example.test/' })).toBe(true);
    expect(refusedNow({ kind: 'office_mailbox', value: 'jane@town.example.test' })).toBe(true);
    expect(refusedNow({ kind: 'postal_address', value: 'PO Box 12, Fixture, NC 27000' })).toBe(
      false,
    );
    expect(refusedNow({ kind: 'postal_address', value: 'PO Box 12, Roe, NC 27000' })).toBe(true);
    expect(refusedNow({ kind: 'hours', value: 'Monday - Friday 9:00 - 5:00' })).toBe(false);
    expect(refusedNow({ kind: 'meeting_link', value: 'https://meet.example.test/roe' })).toBe(true);
  });

  it('accepts official DC Advisory Neighborhood Commission seat mailboxes and refuses non-seat variants', () => {
    const dcCity = unitOf({
      key: 'census:124214',
      name: 'Washington city',
      kind: 'city',
      state: 'DC',
      website: 'https://dc.gov/',
    });
    const dcNoSite = unitOf({
      key: 'census:124214',
      name: 'Washington city',
      kind: 'city',
      state: 'DC',
      website: null,
    });
    const ancMailbox = (mailbox: string, sourceUrl = 'https://oanc.dc.gov/anc-profile/anc-1a') =>
      read(
        {
          owner_kind: 'office',
          owner_key: 'dc-anc-1a01',
          kind: 'office_mailbox',
          label: 'commission office',
          value: mailbox,
          source_url: sourceUrl,
          quote: `ANC 1A Single Member District 1A01 office mailbox ${mailbox}`,
        },
        dcCity,
      );
    expect(ancMailbox('1a01@anc.dc.gov')).toMatchObject({
      desk: 'council_office',
      value: '1a01@anc.dc.gov',
    });
    expect(ancMailbox('8f05@anc.dc.gov', 'https://oanc.dc.gov/anc-profile/anc-68f')).toMatchObject({
      desk: 'council_office',
      value: '8f05@anc.dc.gov',
    });
    expect(
      read(
        {
          owner_kind: 'office',
          owner_key: 'dc-anc-1a01',
          kind: 'office_mailbox',
          label: 'commission office',
          value: '1a01@anc.dc.gov',
          source_url: 'https://oanc.dc.gov/anc-profile/anc-1a',
          quote: 'ANC 1A Single Member District 1A01 office mailbox 1a01@anc.dc.gov',
        },
        dcNoSite,
      ),
    ).toMatchObject({
      desk: 'council_office',
      value: '1a01@anc.dc.gov',
    });
    expect(ancMailbox('jane.doe@anc.dc.gov')).toBe('mailbox_not_official');
    expect(ancMailbox('9a01@anc.dc.gov')).toBe('mailbox_not_official');
    expect(ancMailbox('1a01@gmail.com')).toBe('mailbox_not_official');
    expect(
      isRefusedContactPoint(
        {
          kind: 'office_mailbox',
          value: '1a01@anc.dc.gov',
          desk: 'council_office',
          source_url: 'https://oanc.dc.gov/anc-profile/anc-1a',
        },
        dcCity,
        RULES,
      ),
    ).toBe(false);
    expect(
      isRefusedContactPoint(
        {
          kind: 'office_mailbox',
          value: '1a01@anc.dc.gov',
          desk: 'council_office',
          source_url: 'https://town.example.test/',
        },
        TOWN,
        RULES,
      ),
    ).toBe(true);
  });
});

describe('the desks', () => {
  it('an office that registers voters is not the one that runs the elections', () => {
    for (const label of [
      'Registrar of Voters',
      'Voter Registration',
      'Voter registrar',
      'Registrar',
    ]) {
      expect(deskNamed(label, null), label).toBe('voter_registration');
    }
    for (const label of ['Elections', 'Board of Elections', 'Elections and Registration']) {
      expect(deskNamed(label, null), label).toBe('elections');
    }
  });

  it('are found by their name alone', () => {
    expect(deskNamed('Judge', null)).toBeNull();
    expect(deskNamed('Prosecutor', null)).toBeNull();
    expect(deskNamed('Hall', null)).toBeNull();
  });
});

describe('the own part of a unit’s name', () => {
  it('is without its kind and what a district is for', () => {
    expect(unitCore('Town of Fixture').join(' ')).toBe('fixture');
    expect(unitCore('Fixture city').join(' ')).toBe('fixture');
    expect(unitCore('Fixture Fire Protection District No 3').join(' ')).toBe('fixture');
    expect(unitCore('Lincoln Park city').join(' ')).toBe('lincoln park');
    expect(unitCore('Water District 3')).toEqual([]);
    expect(unitWords('City of Saint Clair').names).toContainEqual(['st', 'clair']);
  });
});

/** Every reason there is, so that a new one is added to the counts' readers on purpose. */
const REASONS: Record<ContactPointProblem, true> = {
  row_not_valid: true,
  owner_not_found: true,
  office_withheld: true,
  repeated: true,
  day_not_past: true,
  desk_not_known: true,
  source_not_official: true,
  quote_not_plain: true,
  quote_without_value: true,
  several_numbers: true,
  words_beside_value: true,
  person_named: true,
  office_not_named: true,
  home_line: true,
  campaign: true,
  phone_not_valid: true,
  address_not_plain: true,
  no_public_building: true,
  shared_street: true,
  mailbox_not_official: true,
  hours_not_plain: true,
  link_not_official: true,
  account_not_official: true,
};
it('has a day in the past', () => {
  expect(read({ checked_at: '2027-01-16' })).toBe('day_not_past');
  expect(read({ checked_at: '1999-12-31' })).toBe('day_not_past');
  expect(Object.keys(REASONS)).toHaveLength(23);
});
