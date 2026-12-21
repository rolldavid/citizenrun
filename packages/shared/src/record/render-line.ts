// Every RenderedLine becomes text here, in the catalog's language, or null when this build has no
// key for its template. The nested phrases are rendered first from their own keys and passed in;
// no other phrase is ever built.
import type { TFunction } from 'i18next';
import { cycleLabel } from '../funding/window.ts';
import type { RenderedLine } from '../schemas/record.ts';

type Values = RenderedLine['values'];
type Params = Record<string, string | number | boolean | null>;

/** A value no catalog holds: what `t` answers for a key it does not have. */
const MISSING = '\u0000missing';
/** `money.not_shown_item` with no ratio reads its `_no_total` form. */
const NO_TOTAL_TEMPLATE = 'money.not_shown_item';
const NO_TOTAL_CONTEXT = 'no_total';
const TYPE_BREAKDOWN_ROW = 'money.type_breakdown_row';

/** The namespace a template id lives in: 'funding' for ids that start 'money.', 'record' for 'record.'. */
export function namespaceOf(template: string): 'funding' | 'record' | null {
  if (template.startsWith('money.')) {
    return 'funding';
  }
  if (template.startsWith('record.')) {
    return 'record';
  }
  return null;
}

/** `t` with a default only this module writes, so a missing key is told from a found one. */
function lookup(t: TFunction, key: string, params: Params): string | null {
  const text: unknown = t(key, { ...params, defaultValue: MISSING });
  return typeof text === 'string' && text !== MISSING ? text : null;
}

/** A nested phrase from its family's key for the code, or from the family's `other` key. */
function phrase(t: TFunction, key: string, fallbackKey: string | null, params: Params): string {
  return (
    lookup(t, key, params) ?? (fallbackKey === null ? null : lookup(t, fallbackKey, params)) ?? ''
  );
}

function code(value: Values[string] | undefined): string {
  return typeof value === 'string' ? value : 'other';
}

function has(values: Values, key: string): boolean {
  return Object.hasOwn(values, key);
}

function periodLabel(value: Values[string] | undefined): string {
  return typeof value === 'number' ? cycleLabel(value) : '';
}

/** The nested phrases the line's codes name, keyed by the variable each template reads. */
function phrasesOf(line: RenderedLine, t: TFunction): Params {
  const { values } = line;
  const phrases: Params = {};
  if (has(values, 'fecKind')) {
    phrases.fecKindPhrase = phrase(
      t,
      `funding:fecKind.${code(values.fecKind)}`,
      'funding:fecKind.other',
      {},
    );
  }
  if (has(values, 'election')) {
    const params = { year: values.year ?? null };
    const election = code(values.election);
    phrases.electionPhrase = phrase(
      t,
      `funding:electionIn.${election}`,
      'funding:electionIn.other',
      params,
    );
    phrases.electionYearPhrase = phrase(
      t,
      `funding:electionYear.${election}`,
      'funding:electionYear.other',
      params,
    );
  }
  if (has(values, 'fromCycle')) {
    phrases.window =
      values.fromCycle === values.toCycle
        ? phrase(t, 'funding:windowOne', null, { cycle: periodLabel(values.fromCycle) })
        : phrase(t, 'funding:windowRange', null, {
            from: periodLabel(values.fromCycle),
            to: periodLabel(values.toCycle),
          });
  }
  if (has(values, 'reason')) {
    phrases.reasonPhrase = phrase(t, `record:changeReason.${code(values.reason)}`, null, {});
  }
  if (has(values, 'oldForm')) {
    phrases.oldPhrase = phrase(t, `record:labelValue.${formOf(values.oldForm)}`, null, {
      topic: values.oldTopic ?? null,
      phrase: values.oldRubricPhrase ?? null,
      name: values.oldName ?? null,
    });
    phrases.newPhrase = phrase(t, `record:labelValue.${formOf(values.newForm)}`, null, {
      topic: values.newTopic ?? null,
      phrase: values.newRubricPhrase ?? null,
      name: values.newName ?? null,
    });
  }
  if (has(values, 'purpose')) {
    phrases.purposePhrase = phrase(
      t,
      `funding:purpose.${code(values.purpose)}`,
      'funding:purpose.not_categorised',
      {},
    );
  }
  if (line.template === TYPE_BREAKDOWN_ROW) {
    phrases.kindPhrase = phrase(t, `funding:committeeKind.${code(values.kind)}`, null, {});
  }
  return phrases;
}

/** A label form; a side with no label is `none`. */
function formOf(value: Values[string] | undefined): string {
  return typeof value === 'string' ? value : 'none';
}

/**
 * The line as text in the catalog's language, or null when this build has no key for the template
 * (the caller leaves the line out). Never the template id. Data in `values` is printed as sent.
 */
export function renderLine(line: RenderedLine, t: TFunction): string | null {
  const template: string = line.template;
  const namespace = namespaceOf(template);
  if (namespace === null) {
    return null;
  }
  const params: Params = { ...line.values, ...phrasesOf(line, t) };
  if (template === NO_TOTAL_TEMPLATE && typeof line.values.differenceBp !== 'number') {
    params.context = NO_TOTAL_CONTEXT;
  }
  return lookup(t, `${namespace}:${template}`, params);
}
