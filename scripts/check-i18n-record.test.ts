import { describe, expect, it } from 'vitest';
import {
  featureKeyFormProblem,
  featurePluralBase,
  scanFeatureCatalog,
} from './check-i18n-record.ts';
import type { FeatureNamespace } from './check-i18n-record.ts';

function split(id: string): [FeatureNamespace, string] {
  const colon = id.indexOf(':');
  const namespace = id.slice(0, colon);
  if (namespace !== 'record' && namespace !== 'funding' && namespace !== 'method') {
    throw new Error(`not a feature namespace: ${id}`);
  }
  return [namespace, id.slice(colon + 1)];
}

describe('key forms', () => {
  it.each([
    'record:record.too_few',
    'record:record.one_or_two',
    'funding:money.ie_none',
    'funding:money.earmarked_one',
    'funding:money.earmarked_other',
    'funding:fecKind.Q',
    'funding:fecKind.other',
    'funding:committeeKind.pac_corporation_without_stock',
    'funding:electionIn.general',
    'funding:electionYear.primary',
    'funding:windowOne',
    'funding:windowRange',
    'record:changeReason.dispute_upheld',
    'record:labelValue.notListed',
    'record:publicPage.title',
    'funding:publicPage.title',
    'funding:ui.group.campaign',
    'record:ui.option.not_voting',
    'method:statusName.over_itemised',
    'method:statements.disclosure',
    'method:order.noRank',
  ])('%s is allowed', (id) => {
    expect(featureKeyFormProblem(...split(id))).toBeNull();
  });

  it.each([
    'funding:somethingElse',
    'funding:fecKind.QQ',
    'record:ui.a.b.c',
    'funding:Money.direct',
    'funding:money.Direct',
    'record:money.direct',
    'funding:record.too_few',
    'funding:changeReason.dispute_upheld',
    'record:fecKind.Q',
    'method:a.b.c.d',
    'method:Statements.disclosure',
    'method:statements.not-a-value',
  ])('%s is refused with a reason', (id) => {
    const reason = featureKeyFormProblem(...split(id));
    expect(reason).toEqual(expect.any(String));
    expect(reason?.length).toBeGreaterThan(10);
  });
});

describe('plural suffixes', () => {
  it('splits only a final _one or _other', () => {
    expect(featurePluralBase('money.earmarked_other')).toEqual({
      base: 'money.earmarked',
      plural: 'other',
    });
    expect(featurePluralBase('money.earmarked_one')).toEqual({
      base: 'money.earmarked',
      plural: 'one',
    });
    expect(featurePluralBase('record.one_or_two')).toEqual({
      base: 'record.one_or_two',
      plural: null,
    });
    expect(featurePluralBase('money.earmarked_about')).toEqual({
      base: 'money.earmarked_about',
      plural: null,
    });
  });
});

describe('scan output', () => {
  it('prints one line per finding', () => {
    expect(
      scanFeatureCatalog('funding', 'en', {
        'money.direct': '{{committee}} spent {{amountCents, money}}.',
      }),
    ).toEqual(['funding:money.direct spending_attribution: "{{committee}} spent"']);
  });

  it('prints nothing for a catalog that passes', () => {
    expect(scanFeatureCatalog('method', 'en', { 'order.noRank': 'No person is ranked.' })).toEqual(
      [],
    );
  });
});
