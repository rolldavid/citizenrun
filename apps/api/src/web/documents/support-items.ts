// The `money` and `record` kinds of the `/support` form (E-WEB-30, E-WEB-31): their
// radios, the two plain text fields that work with scripts off, and the error under each field.
// The form calls the record service through createSupportItemRequest and supportKindsShown and
// imports nothing else of the feature.
import type { SupportItemResult, SupportKind } from '../../services/records/support-report.ts';
import { escapeHtml } from '../escape.ts';
import type { TFunction } from './load.ts';

/** A field's error as the service names it. */
export type SupportItemFieldError = Extract<SupportItemResult, { field: string }>;

/** The text under the field the service named, from the error key it returned. */
export function supportItemErrorText(t: TFunction, error: SupportItemFieldError): string {
  if (error.field === 'itemUrl') {
    return t('common:legalPages.fieldErrorItemUrl');
  }
  if (error.errorKey === 'errors:source_not_official') {
    return t('errors:source_not_official');
  }
  return error.errorKey === 'errors:measure_recently_reviewed'
    ? t('errors:measure_recently_reviewed')
    : t('common:legalPages.fieldErrorSourceUrl');
}

function kindRadio(kind: SupportKind, label: string, checked: boolean): string {
  const state = checked ? ' checked' : '';
  return [
    '<label>',
    `<input type="radio" name="kind" value="${kind}"${state}>`,
    ` ${escapeHtml(label)}`,
    '</label>',
  ].join('');
}

/**
 * The radios of the kinds shown, money then record: money while Funding shows, record while
 * `records_on` is on; none while neither shows. `checked` is the kind sent back.
 */
export function renderSupportItemKinds(
  t: TFunction,
  shown: { money: boolean; record: boolean },
  checked: SupportKind | null,
): string {
  const radios: string[] = [];
  if (shown.money) {
    radios.push(kindRadio('money', t('common:legalPages.supportKindMoney'), checked === 'money'));
  }
  if (shown.record) {
    radios.push(
      kindRadio('record', t('common:legalPages.supportKindRecord'), checked === 'record'),
    );
  }
  return radios.join('\n');
}

/** The id of a field's error, which the field names with `aria-describedby`. */
export function fieldErrorId(name: string): string {
  return `${name}-error`;
}

function textField(
  name: 'itemUrl' | 'sourceUrl',
  label: string,
  value: string,
  error: string | null,
): string {
  const invalid =
    error === null ? '' : ` aria-invalid="true" aria-describedby="${fieldErrorId(name)}"`;
  return [
    `<label for="support-${name}">${escapeHtml(label)}</label>`,
    `<input type="text" id="support-${name}" name="${name}" maxlength="2000" value="${escapeHtml(value)}"${invalid}>`,
    error === null ? '' : `<p role="alert" id="${fieldErrorId(name)}">${escapeHtml(error)}</p>`,
  ].join('\n');
}

/**
 * The `itemUrl` and `sourceUrl` fields with the values sent back, escaped, and the field error
 * directly under its field (L-public-forms markup); rendered while either kind shows, and empty
 * while neither does.
 */
export function renderSupportItemFields(
  t: TFunction,
  shown: { money: boolean; record: boolean },
  values: { itemUrl: string; sourceUrl: string },
  error: SupportItemFieldError | null,
): string {
  if (!shown.money && !shown.record) {
    return '';
  }
  const errorFor = (name: 'itemUrl' | 'sourceUrl'): string | null =>
    error !== null && error.field === name ? supportItemErrorText(t, error) : null;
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
