import { describe, expect, it } from 'vitest';

import { officialRuleUrl } from './official-rule';

describe('officialRuleUrl', () => {
  it('takes the page of a public body', () => {
    for (const url of [
      'https://law.example.gov/code/12',
      'https://www.leg.state.zz.us/statutes/104B.htm',
      'https://www.co.fixture.zz.us/elections',
      'https://ci.fixture.zz.us/clerk',
      'https://fixture.k12.zz.us/board',
    ]) {
      expect(officialRuleUrl(url), url).toBe(url);
    }
  });

  it('is null for every other address, and for none', () => {
    for (const url of [
      null,
      undefined,
      '',
      'not an address',
      'http://law.example.gov/code/12',
      'https://example.test/elections',
      'https://law.example.gov.example.test/code/12',
      'https://examplegov/code',
      // Anybody can have a name that ends in .us.
      'https://fixture-elections.us/rules',
      'https://vote.zz.us/rules',
      'javascript:alert(1)',
    ]) {
      expect(officialRuleUrl(url), String(url)).toBeNull();
    }
  });
});
