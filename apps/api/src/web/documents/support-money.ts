// The `money` kind of the `/support` form (E-WEB-30, E-WEB-31): its
// radio, its two plain text fields that work with scripts off, and the error under each field.
// The form calls the record service through createSupportMoneyRequest and supportMoneyKindShown
// and imports nothing else of the feature.
import type { SupportMoneyResult } from '../../services/records/support-report.ts';
import { escapeHtml } from '../escape.ts';
import type { TFunction } from './load.ts';

/** A field's error as the service names it. */
export type SupportMoneyFieldError = Extract<SupportMoneyResult, { field: string }>;

/** The text under the field the service named, from the error key it returned. */
export function supportMoneyErrorText(t: TFunction, error: SupportMoneyFieldError): string {
  if (error.field === 'itemUrl') {
    return t('common:legalPages.fieldErrorItemUrl');
  }
  return error.errorKey === 'errors:source_not_official'
    ? t('errors:source_not_official')
    : t('common:legalPages.fieldErrorSourceUrl');
}

/** The `money` radio of the `kind` list; only rendered while the kind is shown. */
export function renderSupportMoneyKind(t: TFunction, checked: boolean): string {
  const state = checked ? ' checked' : '';
  return [
    '<label>',
    `<input type="radio" name="kind" value="money"${state}>`,
    ` ${escapeHtml(t('common:legalPages.supportKindMoney'))}`,
    '</label>',
  ].join('');
}

function textField(
  name: 'itemUrl' | 'sourceUrl',
  label: string,
  value: string,
  error: string | null,
): string {
  const invalid = error === null ? '' : ' aria-invalid="true"';
  return [
    `<label for="support-${name}">${escapeHtml(label)}</label>`,
    `<input type="text" id="support-${name}" name="${name}" maxlength="2000" value="${escapeHtml(value)}"${invalid}>`,
    error === null ? '' : `<p role="alert">${escapeHtml(error)}</p>`,
  ].join('\n');
}

/**
 * The `itemUrl` and `sourceUrl` fields with the values sent back, escaped, and the field error
 * directly under its field (L-public-forms markup).
 */
export function renderSupportMoneyFields(
  t: TFunction,
  values: { itemUrl: string; sourceUrl: string },
  error: SupportMoneyFieldError | null,
): string {
  const errorFor = (name: 'itemUrl' | 'sourceUrl'): string | null =>
    error !== null && error.field === name ? supportMoneyErrorText(t, error) : null;
  return [
    textField('itemUrl', t('common:legalPages.fieldItemUrl'), values.itemUrl, errorFor('itemUrl')),
    textField(
      'sourceUrl',
      t('common:legalPages.fieldSourceUrl'),
      values.sourceUrl,
      errorFor('sourceUrl'),
    ),
  ].join('\n');
}
