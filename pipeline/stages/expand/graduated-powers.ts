// Preserves and attaches verified powers onto offices that graduated out of placeholder status or
// replaced an unsized template entry (`seat_count_known: false`) during stage 4 (via contest
// inventory, body-page facts, or verified board sizes). Placeholder offices remain powerless. Pure.
import { BOfficePowerSchema } from '@citizenrun/shared';
import type { BOffice, BOfficePower } from '@citizenrun/shared';
import { citedConfidence } from '../../templates/output.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { RelevanceDefaults } from '../shared/reference.ts';

export type AttachGraduatedPowersInput = {
  readonly state: string;
  readonly template: TemplateOutput;
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly officePowers: readonly BOfficePower[];
  readonly relevanceDefaults: RelevanceDefaults;
};

export type AttachGraduatedPowersOutput = {
  readonly officePowers: readonly BOfficePower[];
  readonly fromTemplate: number;
  readonly fromDefaults: number;
};

type IndexedEntry = {
  readonly entry: OfficeEntry;
  readonly path: string;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function indexTemplateEntries(template: TemplateOutput): ReadonlyMap<string, IndexedEntry> {
  const byKey = new Map<string, IndexedEntry>();
  const register = (entry: OfficeEntry, path: string): void => {
    if (!byKey.has(entry.key)) {
      byKey.set(entry.key, { entry, path });
    }
  };
  template.template.government_types.forEach((group, i) => {
    group.offices.forEach((entry, j) => {
      register(entry, `government_types.${String(i)}.offices.${String(j)}`);
    });
  });
  template.template.special_districts.forEach((block, i) => {
    block.offices.forEach((entry, j) => {
      register(entry, `special_districts.${String(i)}.offices.${String(j)}`);
    });
  });
  template.template.statewide.forEach((entry, i) => {
    register(entry, `statewide.${String(i)}`);
  });
  template.template.party_committee.offices.forEach((entry, i) => {
    register(entry, `party_committee.offices.${String(i)}`);
  });
  return byKey;
}

/**
 * Attaches powers to non-placeholder offices that currently hold zero `office_powers` rows (for
 * example after graduation from a `placeholder: true` entry, a step-3 unit placeholder, or a
 * `seat_count_known: false` template entry replaced by contest inventory):
 * 1. If the office's `template_key` resolves to a template entry with cited `powers`, attach those
 *    exact powers with their grounded confidence and `checked_at`.
 * 2. Otherwise fall back to the national relevance defaults for `office.office_type_id` at low
 *    confidence (matching stage 4's normal `powerRows` fallback for non-placeholder offices).
 * Never attaches powers to `placeholder: true` offices or overwrites existing power rows.
 */
export function attachGraduatedPowers(
  input: AttachGraduatedPowersInput,
): AttachGraduatedPowersOutput {
  const hasPower = new Set(input.officePowers.map((row) => row.office_key));
  const refBySlug = new Map(input.officeRefs.map((ref) => [ref.slug, ref]));
  const entries = indexTemplateEntries(input.template);

  const added: BOfficePower[] = [];
  let fromTemplate = 0;
  let fromDefaults = 0;

  for (const office of input.offices) {
    if (office.placeholder || hasPower.has(office.slug)) continue;
    const ref = refBySlug.get(office.slug);
    const indexed =
      ref?.template_key !== null && ref?.template_key !== undefined
        ? entries.get(ref.template_key)
        : undefined;

    const unquoted = indexed?.entry.unquoted_powers ?? [];
    if (indexed !== undefined && (indexed.entry.powers.length > 0 || unquoted.length > 0)) {
      const seen = new Set<string>();
      indexed.entry.powers.forEach((power, j) => {
        if (seen.has(power.power)) return;
        seen.add(power.power);
        const at = `${indexed.path}.powers.${String(j)}`;
        added.push(
          BOfficePowerSchema.parse({
            source_key: `${office.slug}|${power.power}`,
            office_key: office.slug,
            power_id: power.power,
            relevance: power.relevance,
            quote: power.quote,
            source_url: power.source_url,
            confidence: citedConfidence(input.template, at),
            checked_at: input.template.grounded[at]?.checked_at ?? null,
          }),
        );
        fromTemplate += 1;
      });
      for (const power of unquoted) {
        if (seen.has(power.power)) continue;
        seen.add(power.power);
        added.push(
          BOfficePowerSchema.parse({
            source_key: `${office.slug}|${power.power}`,
            office_key: office.slug,
            power_id: power.power,
            relevance: power.relevance,
            quote: null,
            source_url: null,
            confidence: 'low',
            checked_at: null,
          }),
        );
        fromTemplate += 1;
      }
      continue;
    }

    const defaults = input.relevanceDefaults.get(office.office_type_id) ?? [];
    for (const [powerId, relevance] of defaults) {
      added.push(
        BOfficePowerSchema.parse({
          source_key: `${office.slug}|${powerId}`,
          office_key: office.slug,
          power_id: powerId,
          relevance,
          quote: null,
          source_url: null,
          confidence: 'low',
          checked_at: null,
        }),
      );
      fromDefaults += 1;
    }
  }

  if (added.length === 0) {
    return { officePowers: input.officePowers, fromTemplate: 0, fromDefaults: 0 };
  }
  const merged = [...input.officePowers, ...added].sort((a, b) =>
    byteOrder(a.source_key, b.source_key),
  );
  return { officePowers: merged, fromTemplate, fromDefaults };
}
