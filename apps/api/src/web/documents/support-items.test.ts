import { createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  renderSupportItemFields,
  renderSupportItemKinds,
  supportItemErrorText,
} from './support-items.ts';

// TEST-documents (the form's money and record kinds; CTL-72): the radios, the two fields and the
// error under each.

const t = createI18n({ lng: 'en' }).getFixedT('en');
const VALUES = { itemUrl: '', sourceUrl: '' };
const BOTH = { money: true, record: true };
const MONEY_RADIO =
  '<label><input type="radio" name="kind" value="money"> A money row, a &quot;none&quot; line in Funding, a committee&#39;s topic, group or platform status</label>';
const RECORD_RADIO =
  '<label><input type="radio" name="kind" value="record"> A vote, a tag, a count or a quote</label>';

describe('the money and record kinds of the /support form', () => {
  it('each radio carries its kind and its label', () => {
    expect(renderSupportItemKinds(t, BOTH, null)).toBe(`${MONEY_RADIO}\n${RECORD_RADIO}`);
    expect(renderSupportItemKinds(t, BOTH, 'money')).toContain('value="money" checked>');
    expect(renderSupportItemKinds(t, BOTH, 'record')).toContain('value="record" checked>');
    expect(renderSupportItemKinds(t, BOTH, 'record')).not.toContain('value="money" checked>');
  });

  it('the record kind shows while records is on and is absent while it is off', () => {
    expect(renderSupportItemKinds(t, { money: false, record: true }, null)).toBe(RECORD_RADIO);
    expect(renderSupportItemKinds(t, { money: true, record: false }, null)).toBe(MONEY_RADIO);
    expect(renderSupportItemKinds(t, { money: false, record: false }, null)).toBe('');
  });

  it('the two fields render while either kind shows and neither while both are off', () => {
    for (const shown of [BOTH, { money: false, record: true }, { money: true, record: false }]) {
      expect(renderSupportItemFields(t, shown, VALUES, null)).toContain('name="itemUrl"');
    }
    expect(renderSupportItemFields(t, { money: false, record: false }, VALUES, null)).toBe('');
  });

  it('the two fields are plain text inputs that need no script', () => {
    const html = renderSupportItemFields(t, BOTH, VALUES, null);
    expect(html).toContain('<label for="support-itemUrl">Link to the item</label>');
    expect(html).toContain(
      '<label for="support-sourceUrl">Link to the official page or filing</label>',
    );
    expect(html).toContain('<input type="text" id="support-itemUrl" name="itemUrl"');
    expect(html).toContain('<input type="text" id="support-sourceUrl" name="sourceUrl"');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('aria-invalid');
    // No reason field: the first reason of the item's target is stored.
    expect(html).not.toContain('name="reason"');
  });

  it('the values sent back are escaped', () => {
    const html = renderSupportItemFields(
      t,
      BOTH,
      { itemUrl: '"><script>x</script>', sourceUrl: "https://www.fec.gov/?a=1&b='2'" },
      null,
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('value="&quot;&gt;&lt;script&gt;x&lt;/script&gt;"');
    expect(html).toContain('value="https://www.fec.gov/?a=1&amp;b=&#39;2&#39;"');
  });

  it('the item error sits directly under the item field', () => {
    const html = renderSupportItemFields(t, BOTH, VALUES, {
      ok: false,
      field: 'itemUrl',
      errorKey: 'common:legalPages.fieldErrorItemUrl',
    });
    const lines = html.split('\n');
    const input = lines.findIndex((line) => line.includes('name="itemUrl"'));
    expect(lines[input]).toContain('aria-invalid="true"');
    expect(lines[input]).toContain('aria-describedby="itemUrl-error"');
    expect(lines[input + 1]).toBe(
      '<p role="alert" id="itemUrl-error">Use the item&#39;s own link on this site, from &quot;Report a problem&quot; or the share menu.</p>',
    );
    expect(lines.filter((line) => line.includes('role="alert"'))).toHaveLength(1);
  });

  it('a source error names the link rule, the official hosts or the recent review', () => {
    const invalid = {
      ok: false as const,
      field: 'sourceUrl' as const,
      errorKey: 'common:legalPages.fieldErrorSourceUrl',
    };
    expect(supportItemErrorText(t, invalid)).toBe(
      'Use a link that starts with https:// to the official page or filing.',
    );
    const offList = { ...invalid, errorKey: 'errors:source_not_official' };
    expect(supportItemErrorText(t, offList)).toBe(
      'That link is not on an official site for this item.',
    );
    const reviewed = { ...invalid, errorKey: 'errors:measure_recently_reviewed' };
    expect(supportItemErrorText(t, reviewed)).toBe(
      'This measure was reviewed in the last 30 days. A new report needs a different official page.',
    );
    const html = renderSupportItemFields(t, BOTH, VALUES, reviewed);
    const lines = html.split('\n');
    const input = lines.findIndex((line) => line.includes('name="sourceUrl"'));
    expect(lines[input]).toContain('aria-invalid="true"');
    expect(lines[input]).toContain('aria-describedby="sourceUrl-error"');
    expect(lines[input + 1]).toContain('<p role="alert" id="sourceUrl-error">');
  });
});
