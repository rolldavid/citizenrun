// The key forms and the wording scan of the record and funding catalogs (CTL-108, CTL-73).
import { scanCatalog } from '@citizenrun/shared/record';

export const FEATURE_NAMESPACES = ['record', 'funding', 'method'] as const; // the `review` catalog is the admin repository's (D-801)
export const SCANNED_NAMESPACES = ['record', 'funding', 'method'] as const;

export type FeatureNamespace = (typeof FEATURE_NAMESPACES)[number];
export type ScannedNamespace = (typeof SCANNED_NAMESPACES)[number];

const PLURAL = /_(one|other)$/;
const CAMEL_SEGMENT = /^[a-z][a-zA-Z0-9]*$/;
/** An enumerated value in its own spelling, allowed as the last segment of a label. */
const VALUE_SEGMENT = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
const MAX_SEGMENTS = 3;

const TEMPLATE_ID: Readonly<Record<'record' | 'funding', RegExp>> = {
  record: /^record\.[a-z0-9]+(?:_[a-z0-9]+)*$/,
  funding: /^money\.[a-z0-9]+(?:_[a-z0-9]+)*$/,
};
const NESTED_PHRASE: Readonly<Record<'record' | 'funding', readonly RegExp[]>> = {
  funding: [
    /^fecKind\.(?:[A-Z]|other)$/,
    /^committeeKind\.[a-z]+(?:_[a-z]+)*$/,
    /^electionIn\.[a-z]+$/,
    /^electionYear\.[a-z]+$/,
    /^purpose\.[a-z]+(?:_[a-z]+)*$/,
    /^windowOne$/,
    /^windowRange$/,
  ],
  record: [/^changeReason\.[a-z]+(?:_[a-z]+)*$/, /^labelValue\.[a-z][a-zA-Z]*$/],
};
const PAGE_TITLE = /^publicPage\.[a-z][a-zA-Z0-9]*$/;

/** Splits a final _one or _other off a key of a feature namespace; no other suffix is a plural suffix there. */
export function featurePluralBase(key: string): { base: string; plural: 'one' | 'other' | null } {
  const found = PLURAL.exec(key);
  if (found === null) {
    return { base: key, plural: null };
  }
  return { base: key.slice(0, found.index), plural: found[1] === 'one' ? 'one' : 'other' };
}

/** At most three segments, each camelCase, except a last one that may be an enumerated value. */
function isLabelPath(base: string): boolean {
  const segments = base.split('.');
  return (
    segments.length <= MAX_SEGMENTS &&
    segments.every((segment, index) =>
      index === segments.length - 1
        ? CAMEL_SEGMENT.test(segment) || VALUE_SEGMENT.test(segment)
        : CAMEL_SEGMENT.test(segment),
    )
  );
}

/** Null when the key has an allowed form in its feature namespace, else the reason. */
export function featureKeyFormProblem(namespace: FeatureNamespace, key: string): string | null {
  const { base } = featurePluralBase(key);
  if (namespace === 'method') {
    return isLabelPath(base)
      ? null
      : 'must be at most three camelCase segments, the last of which may be an enumerated value';
  }
  if (TEMPLATE_ID[namespace].test(base)) {
    return null;
  }
  if (NESTED_PHRASE[namespace].some((pattern) => pattern.test(base))) {
    return null;
  }
  if (PAGE_TITLE.test(base)) {
    return null;
  }
  if (base.startsWith('ui.')) {
    return isLabelPath(base)
      ? null
      : 'a ui. label must be at most three camelCase segments, the last of which may be an enumerated value';
  }
  const prefix = namespace === 'record' ? 'record.' : 'money.';
  return `must be a template id (${prefix}<id> in lower snake_case), a nested-phrase key, a publicPage. key or a ui. label`;
}

/** L-never-used's catalog scan over one catalog, as printable problems '<namespace>:<key> <rule>: "<match>"'. */
export function scanFeatureCatalog(
  namespace: ScannedNamespace,
  locale: 'en' | 'es',
  catalog: Record<string, string>,
): string[] {
  return scanCatalog(namespace, locale, Object.entries(catalog)).map(
    (finding) => `${namespace}:${finding.key} ${finding.rule}: "${finding.match}"`,
  );
}
