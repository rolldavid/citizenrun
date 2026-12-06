import { createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  renderSupportMoneyFields,
  renderSupportMoneyKind,
  supportMoneyErrorText,
} from './support-money.ts';

// TEST-documents (the form's money kind): the radio, the two fields and the error under each.

const t = createI18n({ lng: 'en' }).getFixedT('en');
const VALUES = { itemUrl: '', sourceUrl: '' };

describe('the money kind of the /support form', () => {
  it('the radio carries the kind and its label', () => {
    expect(renderSupportMoneyKind(t, false)).toBe(
      '<label><input type="radio" name="kind" value="money"> A money row, a &quot;none&quot; line in Funding, a committee&#39;s topic, group or platform status</label>',
    );
    expect(renderSupportMoneyKind(t, true)).toContain('value="money" checked>');
  });

  it('the two fields are plain text inputs that need no script', () => {
    const html = renderSupportMoneyFields(t, VALUES, null);
    expect(html).toContain('<label for="support-itemUrl">Link to the item</label>');
    expect(html).toContain(
      '<label for="support-sourceUrl">Link to the official page or filing</label>',
    );
    expect(html).toContain('<input type="text" id="support-itemUrl" name="itemUrl"');
    expect(html).toContain('<input type="text" id="support-sourceUrl" name="sourceUrl"');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('aria-invalid');
  });

  it('the values sent back are escaped', () => {
    const html = renderSupportMoneyFields(
      t,
      { itemUrl: '"><script>x</script>', sourceUrl: "https://www.fec.gov/?a=1&b='2'" },
      null,
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('value="&quot;&gt;&lt;script&gt;x&lt;/script&gt;"');
    expect(html).toContain('value="https://www.fec.gov/?a=1&amp;b=&#39;2&#39;"');
  });

  it('the item error sits directly under the item field', () => {
    const html = renderSupportMoneyFields(t, VALUES, {
      ok: false,
      field: 'itemUrl',
      errorKey: 'common:legalPages.fieldErrorItemUrl',
    });
    const lines = html.split('\n');
    const input = lines.findIndex((line) => line.includes('name="itemUrl"'));
    expect(lines[input]).toContain('aria-invalid="true"');
    expect(lines[input + 1]).toBe(
      '<p role="alert">Use the item&#39;s own link on this site, from &quot;Report a problem&quot; or the share menu.</p>',
    );
    expect(lines.filter((line) => line.includes('role="alert"'))).toHaveLength(1);
  });

  it('a source error names the link rule or the official hosts', () => {
    const invalid = {
      ok: false as const,
      field: 'sourceUrl' as const,
      errorKey: 'common:legalPages.fieldErrorSourceUrl',
    };
    expect(supportMoneyErrorText(t, invalid)).toBe(
      'Use a link that starts with https:// to the official page or filing.',
    );
    const offList = { ...invalid, errorKey: 'errors:source_not_official' };
    expect(supportMoneyErrorText(t, offList)).toBe(
      'That link is not on an official site for this item.',
    );
    const html = renderSupportMoneyFields(t, VALUES, offList);
    const lines = html.split('\n');
    const input = lines.findIndex((line) => line.includes('name="sourceUrl"'));
    expect(lines[input]).toContain('aria-invalid="true"');
    expect(lines[input + 1]).toContain('<p role="alert">');
  });
});
