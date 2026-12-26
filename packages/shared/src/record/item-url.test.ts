import { describe, expect, it } from 'vitest';
import { itemUrl, parseItemUrl } from './item-url.ts';
import { measureSlug, personQuoteKey } from './keys.ts';

const ORIGIN = 'https://app.example.test';
const ROW_KEY = 'fec:2026:C99999801:C99999901:direct';
const LINK_KEY = 'filing:a|b|H9ZZ00001|2026';
const FACT_KEY = 'fec:C99999901|connected_org|fec:C99999902|';
const NONE_KEY = 'bioguide:X000001|federal|2026|no_committee_money';
const NO_RECORD_PARTS = {
  issueId: null,
  measureSlug: null,
  rollCallKey: null,
  familyId: null,
  bodyKey: null,
};

describe('itemUrl and parseItemUrl', () => {
  it('each money target round-trips', () => {
    const rowPath = itemUrl({
      targetType: 'money_row',
      targetKey: ROW_KEY,
      personSlug: 'fixture-person-1',
      committeeFecId: null,
    });
    expect(rowPath).toBe(
      '/c/fixture-person-1/funding?row=fec%3A2026%3AC99999801%3AC99999901%3Adirect',
    );
    expect(parseItemUrl(ORIGIN + rowPath, ORIGIN)).toEqual({
      targetType: 'money_row',
      targetKey: ROW_KEY,
      personSlug: 'fixture-person-1',
      committeeFecId: null,
      none: null,
      ...NO_RECORD_PARTS,
    });

    const linkPath = itemUrl({
      targetType: 'finance_link',
      targetKey: LINK_KEY,
      personSlug: 'fixture-person-1',
      committeeFecId: null,
    });
    expect(linkPath).toBe('/c/fixture-person-1/funding?link=filing%3Aa%7Cb%7CH9ZZ00001%7C2026');
    expect(parseItemUrl(ORIGIN + linkPath, ORIGIN)).toEqual({
      targetType: 'finance_link',
      targetKey: LINK_KEY,
      personSlug: 'fixture-person-1',
      committeeFecId: null,
      none: null,
      ...NO_RECORD_PARTS,
    });

    const nonePath = itemUrl({
      targetType: 'funding_none',
      targetKey: NONE_KEY,
      personSlug: 'fixture-person-1',
      committeeFecId: null,
    });
    expect(nonePath).toBe('/c/fixture-person-1/funding?none=no_committee_money&cycle=2026');
    expect(parseItemUrl(ORIGIN + nonePath, ORIGIN)).toEqual({
      targetType: 'funding_none',
      targetKey: null,
      personSlug: 'fixture-person-1',
      committeeFecId: null,
      none: { line: 'no_committee_money', cycle: 2026 },
      ...NO_RECORD_PARTS,
    });

    const factPath = itemUrl({
      targetType: 'entity_link',
      targetKey: FACT_KEY,
      personSlug: null,
      committeeFecId: 'C99999901',
    });
    expect(factPath).toBe(
      '/committees/C99999901?fact=fec%3AC99999901%7Cconnected_org%7Cfec%3AC99999902%7C',
    );
    expect(parseItemUrl(ORIGIN + factPath, ORIGIN)).toEqual({
      targetType: 'entity_link',
      targetKey: FACT_KEY,
      personSlug: null,
      committeeFecId: 'C99999901',
      none: null,
      ...NO_RECORD_PARTS,
    });

    const platformPath = itemUrl({
      targetType: 'entity_platform',
      targetKey: 'fec:C99999901',
      personSlug: null,
      committeeFecId: 'C99999901',
    });
    expect(platformPath).toBe('/committees/C99999901?platform=1');
    expect(parseItemUrl(ORIGIN + platformPath, ORIGIN)).toEqual({
      targetType: 'entity_platform',
      targetKey: 'fec:C99999901',
      personSlug: null,
      committeeFecId: 'C99999901',
      none: null,
      ...NO_RECORD_PARTS,
    });
  });

  it('throws when the slug or committee id it needs is null', () => {
    expect(() =>
      itemUrl({
        targetType: 'money_row',
        targetKey: ROW_KEY,
        personSlug: null,
        committeeFecId: null,
      }),
    ).toThrow(RangeError);
    expect(() =>
      itemUrl({
        targetType: 'entity_platform',
        targetKey: 'fec:C99999901',
        personSlug: 'fixture-person-1',
        committeeFecId: null,
      }),
    ).toThrow(RangeError);
  });

  it('a foreign origin is null', () => {
    const path = '/committees/C99999901?platform=1';
    expect(parseItemUrl(`https://app.example.test.evil.test${path}`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`http://app.example.test${path}`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`https://app.example.test:8443${path}`, ORIGIN)).toBeNull();
    expect(parseItemUrl(path, ORIGIN)).toBeNull();
    expect(parseItemUrl('not a url', ORIGIN)).toBeNull();
  });

  it('an upper-case committee id in lower case is null', () => {
    expect(parseItemUrl(`${ORIGIN}/committees/c00797670?platform=1`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${ORIGIN}/committees/C00797670?platform=1`, ORIGIN)).not.toBeNull();
  });

  it('a path with both row and link is null', () => {
    const query = `row=${encodeURIComponent(ROW_KEY)}&link=${encodeURIComponent(LINK_KEY)}`;
    expect(parseItemUrl(`${ORIGIN}/c/fixture-person-1/funding?${query}`, ORIGIN)).toBeNull();
    expect(
      parseItemUrl(
        `${ORIGIN}/committees/C99999901?platform=1&fact=${encodeURIComponent(FACT_KEY)}`,
        ORIGIN,
      ),
    ).toBeNull();
    expect(
      parseItemUrl(
        `${ORIGIN}/c/fixture-person-1/funding?row=${encodeURIComponent(ROW_KEY)}&row=${encodeURIComponent(ROW_KEY)}`,
        ORIGIN,
      ),
    ).toBeNull();
  });

  it('a none line needs a cycle', () => {
    expect(parseItemUrl(`${ORIGIN}/c/fixture-person-1/funding?none=ie_none`, ORIGIN)).toBeNull();
    expect(
      parseItemUrl(`${ORIGIN}/c/fixture-person-1/funding?none=topic_none&cycle=2026`, ORIGIN),
    ).toBeNull();
  });

  it('an odd cycle is null', () => {
    expect(
      parseItemUrl(`${ORIGIN}/c/fixture-person-1/funding?none=ie_none&cycle=2025`, ORIGIN),
    ).toBeNull();
    expect(
      parseItemUrl(`${ORIGIN}/c/fixture-person-1/funding?none=ie_none&cycle=1998`, ORIGIN),
    ).toBeNull();
  });

  it('a row key that does not parse is null', () => {
    expect(
      parseItemUrl(`${ORIGIN}/c/fixture-person-1/funding?row=fec%3A2026%3Ax`, ORIGIN),
    ).toBeNull();
    expect(
      parseItemUrl(`${ORIGIN}/c/Fixture/funding?row=${encodeURIComponent(ROW_KEY)}`, ORIGIN),
    ).toBeNull();
    expect(
      parseItemUrl(
        `${ORIGIN}/c/fixture-person-1/funding/?row=${encodeURIComponent(ROW_KEY)}`,
        ORIGIN,
      ),
    ).toBeNull();
  });

  it('the none path has no key and names its line', () => {
    const parsed = parseItemUrl(
      `${ORIGIN}/c/fixture-person-1/funding?none=ie_none&cycle=2026`,
      ORIGIN,
    );
    expect(parsed?.targetKey).toBeNull();
    expect(parsed?.none).toEqual({ line: 'ie_none', cycle: 2026 });
  });
});

describe('the record targets', () => {
  const PERSON_KEY = 'bioguide:X000001';
  const ISSUE = 'defund-israel';
  const FAMILY = 'defund-israel.weapons-aid';
  const ROLL_CALL = 'house:119:1:123';
  const VOTE_KEY = `${ROLL_CALL}|${PERSON_KEY}`;
  const CLAIM_KEY = `${PERSON_KEY}|us-house|${FAMILY}|votes`;
  const QUOTE_KEY = personQuoteKey({
    personKey: PERSON_KEY,
    issueId: ISSUE,
    quote: 'Fixture quote.',
  });
  const QUOTE_HASH = QUOTE_KEY.slice(QUOTE_KEY.lastIndexOf('|') + 1);
  const SLUG = measureSlug('US', '119', 'HR 1234', 'congress:119:hr:1234');
  const PERSON = { personSlug: 'fixture-person-1', committeeFecId: null, measureSlug: null };
  const PARSED_PERSON = {
    ...NO_RECORD_PARTS,
    personSlug: 'fixture-person-1',
    committeeFecId: null,
    issueId: ISSUE,
    none: null,
  };

  it('each new row round-trips', () => {
    const votePath = itemUrl({
      ...PERSON,
      targetType: 'member_vote',
      targetKey: VOTE_KEY,
      issueId: ISSUE,
    });
    expect(votePath).toBe('/c/fixture-person-1/record/defund-israel?vote=house%3A119%3A1%3A123');
    expect(parseItemUrl(ORIGIN + votePath, ORIGIN)).toEqual({
      ...PARSED_PERSON,
      targetType: 'member_vote',
      targetKey: null,
      rollCallKey: ROLL_CALL,
    });

    const labelPath = itemUrl({
      targetType: 'measure_label',
      targetKey: 'congress:119:hr:1234',
      personSlug: null,
      committeeFecId: null,
      issueId: null,
      measureSlug: SLUG,
    });
    expect(labelPath).toBe(`/measures/${SLUG}?label=1`);
    expect(parseItemUrl(ORIGIN + labelPath, ORIGIN)).toEqual({
      ...NO_RECORD_PARTS,
      targetType: 'measure_label',
      targetKey: null,
      personSlug: null,
      committeeFecId: null,
      measureSlug: SLUG,
      none: null,
    });

    const claimPath = itemUrl({
      ...PERSON,
      targetType: 'claim',
      targetKey: CLAIM_KEY,
      issueId: ISSUE,
    });
    expect(claimPath).toBe(
      '/c/fixture-person-1/record/defund-israel?family=defund-israel.weapons-aid&body=us-house',
    );
    expect(parseItemUrl(ORIGIN + claimPath, ORIGIN)).toEqual({
      ...PARSED_PERSON,
      targetType: 'claim',
      targetKey: null,
      familyId: FAMILY,
      bodyKey: 'us-house',
    });

    const quotePath = itemUrl({
      ...PERSON,
      targetType: 'person_quote',
      targetKey: QUOTE_KEY,
      issueId: ISSUE,
    });
    expect(quotePath).toBe(
      `/c/fixture-person-1/record/defund-israel?quote=bioguide%3AX000001%7Cdefund-israel%7C${QUOTE_HASH}`,
    );
    expect(parseItemUrl(ORIGIN + quotePath, ORIGIN)).toEqual({
      ...PARSED_PERSON,
      targetType: 'person_quote',
      targetKey: QUOTE_KEY,
    });

    const linePath = itemUrl({
      ...PERSON,
      targetType: 'topic_line',
      targetKey: `${PERSON_KEY}|${ISSUE}`,
      issueId: ISSUE,
    });
    expect(linePath).toBe('/c/fixture-person-1/record/defund-israel?topicLine=1');
    expect(parseItemUrl(ORIGIN + linePath, ORIGIN)).toEqual({
      ...PARSED_PERSON,
      targetType: 'topic_line',
      targetKey: null,
    });

    const topicPath = itemUrl({
      targetType: 'entity_topic_link',
      targetKey: `fec:C99999901|${ISSUE}`,
      personSlug: null,
      committeeFecId: 'C99999901',
      issueId: ISSUE,
      measureSlug: null,
    });
    expect(topicPath).toBe('/committees/C99999901?topic=defund-israel');
    expect(parseItemUrl(ORIGIN + topicPath, ORIGIN)).toEqual({
      ...NO_RECORD_PARTS,
      targetType: 'entity_topic_link',
      targetKey: 'fec:C99999901|defund-israel',
      personSlug: null,
      committeeFecId: 'C99999901',
      issueId: ISSUE,
      none: null,
    });
  });

  it('a vote in a local body round-trips; a local key that is not an event item is null', () => {
    const local = 'legistar:fixture-city:91001';
    const path = itemUrl({
      ...PERSON,
      targetType: 'member_vote',
      targetKey: `${local}|${PERSON_KEY}`,
      issueId: ISSUE,
    });
    expect(path).toBe(
      '/c/fixture-person-1/record/defund-israel?vote=legistar%3Afixture-city%3A91001',
    );
    expect(parseItemUrl(ORIGIN + path, ORIGIN)).toEqual({
      ...PARSED_PERSON,
      targetType: 'member_vote',
      targetKey: null,
      rollCallKey: local,
    });
    const base = `${ORIGIN}/c/fixture-person-1/record/defund-israel`;
    for (const vote of [
      'legistar:fixture-city',
      'legistar:fixture-city:9x',
      'legistar:Fixture:1',
    ]) {
      expect(parseItemUrl(`${base}?vote=${encodeURIComponent(vote)}`, ORIGIN), vote).toBeNull();
    }
  });

  it('a person key holding a bar keeps its roll call', () => {
    const path = itemUrl({
      ...PERSON,
      targetType: 'member_vote',
      targetKey: `${ROLL_CALL}|filing:a|b`,
      issueId: ISSUE,
    });
    expect(parseItemUrl(ORIGIN + path, ORIGIN)?.rollCallKey).toBe(ROLL_CALL);
  });

  it('a foreign origin is null', () => {
    const path = '/c/fixture-person-1/record/defund-israel?topicLine=1';
    expect(parseItemUrl(`https://elsewhere.example.test${path}`, ORIGIN)).toBeNull();
    expect(
      parseItemUrl(`https://elsewhere.example.test/measures/${SLUG}?label=1`, ORIGIN),
    ).toBeNull();
    expect(parseItemUrl(ORIGIN + path, ORIGIN)).not.toBeNull();
  });

  it('a vote that is not a roll call key, a family that is not a family key and a quote that is not a quote key are null', () => {
    const base = `${ORIGIN}/c/fixture-person-1/record/defund-israel`;
    expect(parseItemUrl(`${base}?vote=house%3A119%3Ax`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${base}?vote=${encodeURIComponent(VOTE_KEY)}`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${base}?family=weapons-aid&body=us-house`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${base}?family=climate.fixture&body=us-house`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${base}?family=${FAMILY}&body=house`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${base}?family=${FAMILY}`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${base}?quote=not-a-quote`, ORIGIN)).toBeNull();
    expect(
      parseItemUrl(
        `${base}?quote=${encodeURIComponent(`${PERSON_KEY}|climate|${QUOTE_HASH}`)}`,
        ORIGIN,
      ),
    ).toBeNull();
    expect(parseItemUrl(`${base}?topicLine=2`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${base}?topicLine=1&vote=${ROLL_CALL}`, ORIGIN)).toBeNull();
  });

  it('an issue, a slug or a topic that is not one is null', () => {
    expect(
      parseItemUrl(`${ORIGIN}/c/fixture-person-1/record/not-an-issue?topicLine=1`, ORIGIN),
    ).toBeNull();
    expect(parseItemUrl(`${ORIGIN}/c/Fixture/record/defund-israel?topicLine=1`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${ORIGIN}/measures/Not_A_Slug?label=1`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${ORIGIN}/measures/${'a'.repeat(121)}?label=1`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${ORIGIN}/measures/${SLUG}?label=0`, ORIGIN)).toBeNull();
    expect(parseItemUrl(`${ORIGIN}/committees/C99999901?topic=not-an-issue`, ORIGIN)).toBeNull();
  });

  it('a vote with no topic links to the page of all votes, and back', () => {
    const vote = { ...PERSON, targetType: 'member_vote', targetKey: VOTE_KEY } as const;
    const path = itemUrl({ ...vote, issueId: null });
    expect(path).toBe(`/c/${PERSON.personSlug}/record/votes?vote=${encodeURIComponent(ROLL_CALL)}`);
    const parsed = parseItemUrl(`${ORIGIN}${path}`, ORIGIN);
    expect(parsed).toEqual({
      ...parseItemUrl(`${ORIGIN}${itemUrl({ ...vote, issueId: ISSUE })}`, ORIGIN),
      issueId: null,
    });
    // No other target stands on that page.
    expect(
      parseItemUrl(`${ORIGIN}/c/fixture-person-1/record/votes?topicLine=1`, ORIGIN),
    ).toBeNull();
    expect(parseItemUrl(`${ORIGIN}/c/fixture-person-1/record/votes`, ORIGIN)).toBeNull();
  });

  it('a needed null slug, issue id, measure slug or committee id throws RangeError', () => {
    expect(() =>
      itemUrl({
        ...PERSON,
        personSlug: null,
        targetType: 'member_vote',
        targetKey: VOTE_KEY,
        issueId: ISSUE,
      }),
    ).toThrow(RangeError);
    expect(() =>
      itemUrl({
        ...PERSON,
        targetType: 'topic_line',
        targetKey: `${PERSON_KEY}|${ISSUE}`,
        issueId: null,
      }),
    ).toThrow(RangeError);
    expect(() =>
      itemUrl({ ...PERSON, targetType: 'claim', targetKey: CLAIM_KEY, issueId: 'not-an-issue' }),
    ).toThrow(RangeError);
    expect(() =>
      itemUrl({
        ...PERSON,
        targetType: 'measure_label',
        targetKey: 'congress:119:hr:1234',
        issueId: null,
      }),
    ).toThrow(RangeError);
    expect(() =>
      itemUrl({
        targetType: 'entity_topic_link',
        targetKey: `fec:C99999901|${ISSUE}`,
        personSlug: null,
        committeeFecId: null,
        issueId: ISSUE,
        measureSlug: null,
      }),
    ).toThrow(RangeError);
    expect(() =>
      itemUrl({
        ...PERSON,
        targetType: 'member_vote',
        targetKey: 'not-a-vote-key',
        issueId: ISSUE,
      }),
    ).toThrow(RangeError);
  });
});
