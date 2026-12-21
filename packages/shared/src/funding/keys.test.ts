import { describe, expect, it } from 'vitest';
import { civicId } from '../bundle/civic-id.ts';
import {
  comparisonKey,
  entityKey,
  entityLinkKey,
  entitySpellingKey,
  filerKey,
  financeLinkKey,
  fundingNoneTargetKey,
  groupKey,
  labelChangeKey,
  moneyFilingKey,
  moneyRowKey,
  moneyScopeKey,
  parseComparisonKey,
  parseEntityKey,
  parseEntityLinkKey,
  parseEntitySpellingKey,
  parseFilerKey,
  parseFinanceLinkKey,
  parseFundingNoneTargetKey,
  parseGroupKey,
  parseLabelChangeKey,
  parseMoneyFilingKey,
  parseMoneyRowKey,
  parseMoneyScopeKey,
  issueMoneyListKey,
  parseIssueMoneyListKey,
  parsePersonCycleKey,
  parseTopicLineTargetKey,
  parseTopicLinkKey,
  personCycleKey,
  topicLineTargetKey,
  topicLinkKey,
  type MoneyRowKeyParts,
} from './keys.ts';

// The civic-id vectors use the real committee ids the key table prints as examples; every other
// value here is a fixture (C999999nn, state ZZ).
describe('civic id vectors', () => {
  it.each([
    ['donor_entities', 'fec:C00797670', '67283bf8-c897-5ccb-a638-ac3ceb67cae0'],
    [
      'entity_groups',
      'group:american-israel-public-affairs-committee',
      '84e24a0e-a5c0-5188-a4c1-623d282d3535',
    ],
    [
      'money_receipts',
      'fec:2026:C00573949:C00797670:earmarked_through',
      '80da091e-3cee-534e-a264-bbb1fc5bcc72',
    ],
    ['money_filers', 'fec:C00797670|2026', '205e5026-83f2-5e8f-ae42-9fd8025a6a14'],
    ['money_scopes', 'federal', '87bba447-6af9-582a-85df-4cc80d75db1f'],
  ] as const)('%s %s', (table, key, id) => {
    expect(civicId(table, key)).toBe(id);
  });
});

describe('round trips', () => {
  it('each builder makes a key its parser reads back as the same parts', () => {
    const entity = { kind: 'fec', committeeId: 'C99999901' } as const;
    expect(parseEntityKey(entityKey(entity))).toEqual(entity);
    const org = { kind: 'org', slug: 'fixture-org' } as const;
    expect(parseEntityKey(entityKey(org))).toEqual(org);
    const state = { kind: 'state', state: 'ZZ', slug: 'fixture-donor' } as const;
    expect(parseEntityKey(entityKey(state))).toEqual(state);

    expect(parseEntitySpellingKey(entitySpellingKey('fec:C99999901', 'FIXTURE PAC | INC'))).toEqual(
      {
        entityKey: 'fec:C99999901',
        spelling: 'FIXTURE PAC | INC',
      },
    );
    expect(parseGroupKey(groupKey('fixture-group'))).toEqual({ slug: 'fixture-group' });

    const link = {
      fromEntityKey: 'fec:C99999902',
      linkType: 'funded_by',
      toKey: 'org:fixture-org',
      cycle: 2026,
    } as const;
    expect(parseEntityLinkKey(entityLinkKey(link))).toEqual(link);
    const connected = { ...link, linkType: 'connected_org', cycle: null } as const;
    expect(entityLinkKey(connected)).toBe('fec:C99999902|connected_org|org:fixture-org|');
    expect(parseEntityLinkKey(entityLinkKey(connected))).toEqual(connected);

    expect(parseMoneyScopeKey(moneyScopeKey('federal'))).toEqual({ scope: 'federal' });
    expect(parseMoneyScopeKey(moneyScopeKey('ZZ'))).toEqual({ scope: 'ZZ' });
    expect(parseFilerKey(filerKey('fec:C99999901', 2026))).toEqual({
      entityKey: 'fec:C99999901',
      cycle: 2026,
    });
    expect(parseMoneyFilingKey(moneyFilingKey(90_000_001))).toEqual({ fileNumber: 90_000_001 });

    const finance = { personKey: 'bioguide:X000001', filerId: 'H0ZZ00000', cycle: 2026 };
    expect(parseFinanceLinkKey(financeLinkKey(finance))).toEqual(finance);
    const stateFinance = {
      personKey: 'openstates:ocd-person/fixture',
      filerId: 'ZZ:FIX:001',
      cycle: 2025,
    };
    expect(parseFinanceLinkKey(financeLinkKey(stateFinance))).toEqual(stateFinance);

    const rows: MoneyRowKeyParts[] = [
      {
        form: 'federal_contribution',
        cycle: 2026,
        recipientCommitteeId: 'C99999903',
        committeeId: 'C99999901',
        channel: 'direct',
        jfcCommitteeId: null,
      },
      {
        form: 'federal_contribution',
        cycle: 2026,
        recipientCommitteeId: 'C99999903',
        committeeId: 'C99999901',
        channel: 'via_jfc',
        jfcCommitteeId: 'C99999904',
      },
      {
        form: 'federal_spending',
        cycle: 2026,
        candidateId: 'H0ZZ00000',
        committeeId: 'C99999902',
        channel: 'ie_oppose',
        election: 'primary',
      },
      {
        form: 'state',
        state: 'ZZ',
        cycle: 2025,
        stateFilerId: 'FIX:001',
        entityKey: 'state:ZZ:fixture-donor',
        channel: 'state_ie',
        position: 'oppose',
      },
      {
        form: 'state',
        state: 'ZZ',
        cycle: 2025,
        stateFilerId: 'A:org',
        entityKey: 'fec:C99999901',
        channel: 'state_direct',
        position: null,
      },
    ];
    for (const row of rows) {
      expect(parseMoneyRowKey(moneyRowKey(row))).toEqual(row);
    }

    const cycle = { personKey: 'bioguide:X000001', scope: 'federal', cycle: 2026 };
    expect(parsePersonCycleKey(personCycleKey(cycle))).toEqual(cycle);
    const stateCycle = { personKey: 'bioguide:X000001', scope: 'ZZ', cycle: 2025 };
    expect(parsePersonCycleKey(personCycleKey(stateCycle))).toEqual(stateCycle);

    const comparison = {
      entityKey: 'fec:C99999901',
      cycle: 2026,
      channel: 'earmarked_through',
      campaignGroup: 'senate_2028',
    };
    expect(parseComparisonKey(comparisonKey(comparison))).toEqual(comparison);

    const label = {
      subjectType: 'entity_display_name',
      subjectKey: 'fec:C99999901',
      changedOn: '2026-11-16',
      n: 2,
    } as const;
    expect(parseLabelChangeKey(labelChangeKey(label))).toEqual(label);

    const none = {
      personKey: 'bioguide:X000001',
      scope: 'federal',
      cycle: 2026,
      line: 'ie_none',
    } as const;
    expect(parseFundingNoneTargetKey(fundingNoneTargetKey(none))).toEqual(none);
  });

  it('the entity and group vector keys parse and rebuild', () => {
    const entity = parseEntityKey('fec:C00797670');
    expect(entity).toEqual({ kind: 'fec', committeeId: 'C00797670' });
    expect(entity && entityKey(entity)).toBe('fec:C00797670');
    const group = parseGroupKey('group:american-israel-public-affairs-committee');
    expect(group && groupKey(group.slug)).toBe('group:american-israel-public-affairs-committee');
  });

  it('the other vector keys parse and rebuild byte for byte', () => {
    const link = 'fec:C00799031|funded_by|org:american-israel-public-affairs-committee|2026';
    const linkParts = parseEntityLinkKey(link);
    expect(linkParts).not.toBeNull();
    expect(linkParts && entityLinkKey(linkParts)).toBe(link);

    const filer = parseFilerKey('fec:C00797670|2026');
    expect(filer && filerKey(filer.entityKey, filer.cycle)).toBe('fec:C00797670|2026');

    const finance = parseFinanceLinkKey('bioguide:X000001|C00573949|2026');
    expect(finance).toEqual({ personKey: 'bioguide:X000001', filerId: 'C00573949', cycle: 2026 });
    expect(finance && financeLinkKey(finance)).toBe('bioguide:X000001|C00573949|2026');

    for (const key of [
      'fec:2026:C00573949:C00797670:earmarked_through',
      'fec:2026:H0ZZ00000:C00799031:ie_oppose:primary',
    ]) {
      const row = parseMoneyRowKey(key);
      expect(row).not.toBeNull();
      expect(row && moneyRowKey(row)).toBe(key);
    }
    expect(parseMoneyRowKey('fec:2026:H0ZZ00000:C00799031:ie_oppose:primary')).toMatchObject({
      form: 'federal_spending',
      candidateId: 'H0ZZ00000',
      committeeId: 'C00799031',
      election: 'primary',
    });

    const cycle = parsePersonCycleKey('bioguide:X000001|federal|2026');
    expect(cycle && personCycleKey(cycle)).toBe('bioguide:X000001|federal|2026');

    const comparison = parseComparisonKey('fec:C00797670|2026|earmarked_through|house');
    expect(comparison && comparisonKey(comparison)).toBe(
      'fec:C00797670|2026|earmarked_through|house',
    );
  });
});

describe('person keys with pipes', () => {
  const PERSON = 'filing:NC|nc-sbe|2028-03-07|nc house of representatives district 012|Jane Q. Doe';

  it('a filing person key round-trips through the three keys that start with a person', () => {
    const finance = { personKey: PERSON, filerId: 'C99999901', cycle: 2026 };
    expect(financeLinkKey(finance)).toBe(`${PERSON}|C99999901|2026`);
    expect(parseFinanceLinkKey(financeLinkKey(finance))).toEqual(finance);
    const cycle = { personKey: PERSON, scope: 'federal', cycle: 2026 };
    expect(parsePersonCycleKey(personCycleKey(cycle))).toEqual(cycle);
    const none = { ...cycle, line: 'no_committee_money' } as const;
    expect(parseFundingNoneTargetKey(fundingNoneTargetKey(none))).toEqual(none);
  });
});

describe('label change subject with pipes', () => {
  it('an entity_link subject key round-trips', () => {
    const label = {
      subjectType: 'entity_link',
      subjectKey: 'fec:C99999902|funded_by|org:fixture-org|2026',
      changedOn: '2026-11-16',
      n: 1,
    } as const;
    const key = labelChangeKey(label);
    expect(key).toBe('entity_link|fec:C99999902|funded_by|org:fixture-org|2026|2026-11-16|1');
    expect(parseLabelChangeKey(key)).toEqual(label);
  });
});

describe('state rows', () => {
  it('reads the filer id, the entity key and the position', () => {
    expect(parseMoneyRowKey('ZZ:2026:FIX:001:state:ZZ:fixture-donor:state_ie:support')).toEqual({
      form: 'state',
      state: 'ZZ',
      cycle: 2026,
      stateFilerId: 'FIX:001',
      entityKey: 'state:ZZ:fixture-donor',
      channel: 'state_ie',
      position: 'support',
    });
    expect(parseMoneyRowKey('ZZ:2026:FIX001:state:ZZ:fixture-donor:state_direct')).toEqual({
      form: 'state',
      state: 'ZZ',
      cycle: 2026,
      stateFilerId: 'FIX001',
      entityKey: 'state:ZZ:fixture-donor',
      channel: 'state_direct',
      position: null,
    });
  });

  it('a state_ie key with no position, or a state_direct key with one, is null', () => {
    expect(parseMoneyRowKey('ZZ:2026:FIX001:state:ZZ:fixture-donor:state_ie')).toBeNull();
    expect(
      parseMoneyRowKey('ZZ:2026:FIX001:state:ZZ:fixture-donor:state_direct:support'),
    ).toBeNull();
    expect(parseMoneyRowKey('ZZ:2026:state:ZZ:fixture-donor:state_direct')).toBeNull();
  });
});

describe('malformed parts', () => {
  it('each builder throws RangeError on a bad part', () => {
    expect(() => entityKey({ kind: 'fec', committeeId: 'C123' })).toThrow(RangeError);
    expect(() => entityKey({ kind: 'state', state: 'zz', slug: 'fixture-donor' })).toThrow(
      RangeError,
    );
    expect(() => entityKey({ kind: 'org', slug: 'Fixture' })).toThrow(RangeError);
    expect(() => entitySpellingKey('fec:C99999901', '')).toThrow(RangeError);
    expect(() => entitySpellingKey('fec:C99999901', 'x'.repeat(301))).toThrow(RangeError);
    expect(() => groupKey('Fixture Group')).toThrow(RangeError);
    expect(() =>
      entityLinkKey({
        fromEntityKey: 'fec:C99999902',
        linkType: 'funded_by',
        toKey: 'org:fixture-org',
        cycle: 2025,
      }),
    ).toThrow(RangeError);
    expect(() => moneyScopeKey('zz')).toThrow(RangeError);
    expect(() => filerKey('fec:C99999901', 2025)).toThrow(RangeError);
    expect(() => moneyFilingKey(100_000_000)).toThrow(RangeError);
    expect(() => moneyFilingKey(0)).toThrow(RangeError);
    expect(() =>
      financeLinkKey({ personKey: 'bioguide:X000001\u0007', filerId: 'C99999901', cycle: 2026 }),
    ).toThrow(RangeError);
    expect(() =>
      financeLinkKey({ personKey: 'bioguide:X000001', filerId: 'C99999901', cycle: 2025 }),
    ).toThrow(RangeError);
    expect(() =>
      financeLinkKey({ personKey: 'bioguide:X000001', filerId: 'zz:FIX001', cycle: 2025 }),
    ).toThrow(RangeError);
    expect(() =>
      moneyRowKey({
        form: 'federal_contribution',
        cycle: 2025,
        recipientCommitteeId: 'C99999903',
        committeeId: 'C99999901',
        channel: 'direct',
        jfcCommitteeId: null,
      }),
    ).toThrow(RangeError);
    expect(() =>
      moneyRowKey({
        form: 'federal_contribution',
        cycle: 2026,
        recipientCommitteeId: 'C99999903',
        committeeId: 'C123',
        channel: 'direct',
        jfcCommitteeId: null,
      }),
    ).toThrow(RangeError);
    expect(() =>
      moneyRowKey({
        form: 'state',
        state: 'zz',
        cycle: 2025,
        stateFilerId: 'FIX001',
        entityKey: 'state:ZZ:fixture-donor',
        channel: 'state_direct',
        position: null,
      }),
    ).toThrow(RangeError);
    expect(() => personCycleKey({ personKey: '', scope: 'federal', cycle: 2026 })).toThrow(
      RangeError,
    );
    expect(() =>
      personCycleKey({ personKey: 'bioguide:X000001', scope: 'federal', cycle: 2025 }),
    ).toThrow(RangeError);
    expect(() =>
      comparisonKey({
        entityKey: 'fec:C99999901',
        cycle: 2026,
        channel: 'state_direct',
        campaignGroup: 'house',
      }),
    ).toThrow(RangeError);
    expect(() =>
      labelChangeKey({
        subjectType: 'entity_platform',
        subjectKey: 'fec:C99999901',
        changedOn: '2026-11-16',
        n: 0,
      }),
    ).toThrow(RangeError);
    expect(() =>
      labelChangeKey({
        subjectType: 'entity_platform',
        subjectKey: 'fec:C99999901',
        changedOn: '16-11-2026',
        n: 1,
      }),
    ).toThrow(RangeError);
    expect(() =>
      fundingNoneTargetKey({
        personKey: 'bioguide:X000001\u0007',
        scope: 'federal',
        cycle: 2026,
        line: 'ie_none',
      }),
    ).toThrow(RangeError);
  });

  it('a builder refuses a key longer than 600 characters', () => {
    expect(() =>
      personCycleKey({ personKey: `bioguide:${'x'.repeat(600)}`, scope: 'federal', cycle: 2026 }),
    ).toThrow(RangeError);
  });

  it('each parser returns null for a truncated key', () => {
    expect(parseEntityKey('fec:C9999990')).toBeNull();
    expect(parseEntityKey('state:ZZ')).toBeNull();
    expect(parseEntitySpellingKey('fec:C99999901|')).toBeNull();
    expect(parseEntitySpellingKey('fec:C99999901')).toBeNull();
    expect(parseGroupKey('group:')).toBeNull();
    expect(parseEntityLinkKey('fec:C99999902|funded_by|org:fixture-org')).toBeNull();
    expect(parseMoneyScopeKey('Z')).toBeNull();
    expect(parseFilerKey('fec:C99999901|')).toBeNull();
    expect(parseMoneyFilingKey('')).toBeNull();
    expect(parseMoneyFilingKey('0123')).toBeNull();
    expect(parseFinanceLinkKey('bioguide:X000001|C99999901')).toBeNull();
    expect(parseMoneyRowKey('fec:2026:C99999903:C99999901')).toBeNull();
    expect(parseMoneyRowKey('ZZ:2026:FIX001:state:ZZ')).toBeNull();
    expect(parsePersonCycleKey('bioguide:X000001|federal')).toBeNull();
    expect(parseComparisonKey('fec:C99999901|2026|earmarked_through')).toBeNull();
    expect(parseLabelChangeKey('entity_platform|fec:C99999901|2026-11-16')).toBeNull();
    expect(parseFundingNoneTargetKey('bioguide:X000001|federal|2026')).toBeNull();
  });
});

describe('via_jfc and spending forms', () => {
  it('the sixth part belongs to via_jfc and the election to spending', () => {
    expect(parseMoneyRowKey('fec:2026:C99999903:C99999901:direct:C99999904')).toBeNull();
    expect(parseMoneyRowKey('fec:2026:C99999903:C99999901:via_jfc')).toBeNull();
    expect(parseMoneyRowKey('fec:2026:H0ZZ00000:C99999902:ie_oppose')).toBeNull();
    expect(() =>
      moneyRowKey({
        form: 'federal_contribution',
        cycle: 2026,
        recipientCommitteeId: 'C99999903',
        committeeId: 'C99999901',
        channel: 'via_jfc',
        jfcCommitteeId: null,
      }),
    ).toThrow(RangeError);
    expect(() =>
      moneyRowKey({
        form: 'federal_contribution',
        cycle: 2026,
        recipientCommitteeId: 'C99999903',
        committeeId: 'C99999901',
        channel: 'direct',
        jfcCommitteeId: 'C99999904',
      }),
    ).toThrow(RangeError);
  });
});

describe('topic keys', () => {
  const PIPE_PERSON =
    'filing:NC|nc-sbe|2028-03-07|nc house of representatives district 012|Jane Q. Doe';

  it('a topic link key and an issue money list key parse', () => {
    expect(parseTopicLinkKey('fec:C00797670|defund-israel')).toEqual({
      entityKey: 'fec:C00797670',
      issueId: 'defund-israel',
    });
    expect(topicLinkKey({ entityKey: 'fec:C99999901', issueId: 'defund-israel' })).toBe(
      'fec:C99999901|defund-israel',
    );
    expect(parseIssueMoneyListKey('defund-israel')).toEqual({ issueId: 'defund-israel' });
    expect(issueMoneyListKey('defund-israel')).toBe('defund-israel');
  });

  it('a topic line target key with a filing key round-trips', () => {
    const key = topicLineTargetKey({ personKey: PIPE_PERSON, issueId: 'defund-israel' });
    expect(key).toBe(`${PIPE_PERSON}|defund-israel`);
    expect(parseTopicLineTargetKey(key)).toEqual({
      personKey: PIPE_PERSON,
      issueId: 'defund-israel',
    });
  });

  it('a malformed entity, issue or person part is refused', () => {
    expect(parseTopicLinkKey('fec:C123|defund-israel')).toBeNull();
    expect(parseTopicLinkKey('fec:C99999901|Defund')).toBeNull();
    expect(parseTopicLinkKey('fec:C99999901')).toBeNull();
    expect(parseIssueMoneyListKey('defund israel')).toBeNull();
    expect(parseTopicLineTargetKey('|defund-israel')).toBeNull();
    expect(parseTopicLineTargetKey('bioguide:X000001')).toBeNull();
    expect(() => topicLinkKey({ entityKey: 'fec:C123', issueId: 'defund-israel' })).toThrow(
      RangeError,
    );
    expect(() => issueMoneyListKey('')).toThrow(RangeError);
    expect(() => topicLineTargetKey({ personKey: '', issueId: 'defund-israel' })).toThrow(
      RangeError,
    );
  });
});

describe('local scopes', () => {
  it('a local money row key parses with its scope', () => {
    const parts: MoneyRowKeyParts = {
      form: 'state',
      state: 'ZZ-TOWN',
      cycle: 2025,
      stateFilerId: 'FIX:001',
      entityKey: 'state:ZZ-TOWN:fixture-donor',
      channel: 'state_direct',
      position: null,
    };
    const key = moneyRowKey(parts);
    expect(key).toBe('ZZ-TOWN:2025:FIX:001:state:ZZ-TOWN:fixture-donor:state_direct');
    expect(parseMoneyRowKey(key)).toEqual(parts);
    expect(
      parseMoneyRowKey('ZZ-TOWN:2025:FIX001:state:ZZ-TOWN:fixture-donor:state_ie:oppose'),
    ).toEqual({
      form: 'state',
      state: 'ZZ-TOWN',
      cycle: 2025,
      stateFilerId: 'FIX001',
      entityKey: 'state:ZZ-TOWN:fixture-donor',
      channel: 'state_ie',
      position: 'oppose',
    });
  });

  it('the entity, scope, finance link and person cycle keys take a local scope', () => {
    const entity = { kind: 'state', state: 'NY-NYC', slug: 'fixture-donor' } as const;
    expect(entityKey(entity)).toBe('state:NY-NYC:fixture-donor');
    expect(parseEntityKey('state:NY-NYC:fixture-donor')).toEqual(entity);
    expect(moneyScopeKey('NY-NYC')).toBe('NY-NYC');
    expect(parseMoneyScopeKey('CA-NF12')).toEqual({ scope: 'CA-NF12' });
    const link = {
      personKey: 'openstates:ocd-person/fixture',
      filerId: 'ZZ-TOWN:FIX:1',
      cycle: 2025,
    };
    expect(financeLinkKey(link)).toBe('openstates:ocd-person/fixture|ZZ-TOWN:FIX:1|2025');
    expect(parseFinanceLinkKey(financeLinkKey(link))).toEqual(link);
    const cycle = { personKey: 'bioguide:X000001', scope: 'ZZ-TOWN', cycle: 2025 };
    expect(parsePersonCycleKey(personCycleKey(cycle))).toEqual(cycle);
    const none = { ...cycle, line: 'no_committee_money' } as const;
    expect(parseFundingNoneTargetKey(fundingNoneTargetKey(none))).toEqual(none);
  });

  it('a scope that is not federal, a state or a local scope is refused', () => {
    for (const scope of ['NY-', 'ny-nyc', 'NY-A', 'NY-ABCDEFGHI', 'NYC-NY', 'NY_NYC', 'NY-nyc']) {
      expect(parseMoneyScopeKey(scope)).toBeNull();
      expect(() => moneyScopeKey(scope)).toThrow(RangeError);
      expect(parseEntityKey(`state:${scope}:fixture-donor`)).toBeNull();
      expect(
        parseMoneyRowKey(`${scope}:2025:FIX001:state:ZZ:fixture-donor:state_direct`),
      ).toBeNull();
      expect(parseFinanceLinkKey(`bioguide:X000001|${scope}:FIX001|2025`)).toBeNull();
      expect(parsePersonCycleKey(`bioguide:X000001|${scope}|2025`)).toBeNull();
    }
  });

  it('the state and federal forms are unchanged', () => {
    expect(parseMoneyScopeKey('federal')).toEqual({ scope: 'federal' });
    expect(parseMoneyScopeKey('ZZ')).toEqual({ scope: 'ZZ' });
    expect(parseFinanceLinkKey('bioguide:X000001|ZZ:FIX001|2025')).toEqual({
      personKey: 'bioguide:X000001',
      filerId: 'ZZ:FIX001',
      cycle: 2025,
    });
    // A local scope's cycle is a window year, as a state's is; federal stays even.
    expect(parsePersonCycleKey('bioguide:X000001|federal|2025')).toBeNull();
    expect(parsePersonCycleKey('bioguide:X000001|ZZ-TOWN|2025')).not.toBeNull();
  });
});
