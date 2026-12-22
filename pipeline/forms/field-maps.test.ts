// The fill test of every field map (PIPE-forms "Fill test", TEST-forms-fill `fills and reads back`
// and `never touches what it must not`): the one fillForm of the app, run on the committed blank
// of each map, every mapped field read back. A map reaches main only with this test passing.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFSignature,
  PDFTextField,
} from '@cantoo/pdf-lib';
import type { PDFField } from '@cantoo/pdf-lib';
import { normaliseOption, fillForm } from '@citizenrun/shared/forms';
import type { FormSource } from '@citizenrun/shared/forms';
import { extractText, getDocumentProxy } from 'unpdf';
import { describe, expect, it } from 'vitest';
import { formsStates, loadFormsLibrary } from '../stages/s12-forms.ts';
import { checkFieldMap, toFormFieldMap, toRowFieldMap } from './field-map.ts';
import type { FieldMapFile } from './field-map.ts';
import type { FormEntry } from './collect.ts';
import { fillableEligible, inspectPdf } from './inspect.ts';

const NOTICE =
  'Prepared from official forms on November 2, 2026. Confirm with your election office before filing.';

const FIXTURE_VALUES: Readonly<Record<FormSource, string>> = {
  name: 'Fixture Candidate',
  address: '1 Fixture Way, Fixture City',
  office: 'Fixture Office',
  district: 'Fixture District 1',
  election_date: '11/02/2027',
  party: 'Fixture Party',
};

const SOURCES = Object.keys(FIXTURE_VALUES) as FormSource[];
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

type Mapped = { readonly state: string; readonly entry: FormEntry; readonly map: FieldMapFile };

/** Every entry of every `data/forms/<st>.yaml` that names a field map, with its map. */
async function mappedForms(): Promise<readonly Mapped[]> {
  const out: Mapped[] = [];
  for (const state of await formsStates()) {
    const library = await loadFormsLibrary(state);
    for (const entry of library.entries) {
      const map = library.maps.get(entry.id);
      if (map !== undefined) {
        out.push({ state, entry, map });
      }
    }
  }
  return out;
}

const MAPPED = await mappedForms();

function blankPath({ state, map }: Mapped, ext: 'pdf' | 'meta.json'): string {
  return join(import.meta.dirname, '__fixtures__', state.toLowerCase(), `${map.sha256}.${ext}`);
}

function blank(mapped: Mapped): Uint8Array {
  return new Uint8Array(readFileSync(blankPath(mapped, 'pdf')));
}

/** The values the test fills: an option source takes its first option value; text is cut to its smallest limit. */
function valuesFor(map: FieldMapFile): Readonly<Record<FormSource, string>> {
  const values: Record<FormSource, string> = { ...FIXTURE_VALUES };
  for (const source of SOURCES) {
    const option = map.fields.find(
      (f) => f.source === source && f.type !== 'text' && f.option_value !== null,
    );
    if (option !== undefined && option.option_value !== null) {
      values[source] = option.option_value;
    }
    const limits = map.fields
      .filter((f) => f.source === source && f.type === 'text' && f.max_length !== null)
      .map((f) => f.max_length ?? Number.POSITIVE_INFINITY);
    if (limits.length > 0) {
      values[source] = Array.from(values[source])
        .slice(0, Math.min(...limits))
        .join('');
    }
  }
  return values;
}

/**
 * The source of the first text field with a limit, in map order, and the smallest limit among that
 * source's text fields: a value one longer is first blocked by a field of exactly that limit.
 */
function smallestLimit(map: FieldMapFile): { source: FormSource; limit: number } | null {
  const first = map.fields.find((f) => f.type === 'text' && f.max_length !== null);
  if (first === undefined) {
    return null;
  }
  const limits = map.fields
    .filter((f) => f.source === first.source && f.type === 'text')
    .flatMap((f) => (f.max_length === null ? [] : [f.max_length]));
  return { source: first.source, limit: Math.min(...limits) };
}

async function open(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch {
    return PDFDocument.load(bytes, { updateMetadata: false, password: '' });
  }
}

/** The raw /V of a field, as text, so any kind of field compares with its blank. */
function rawValue(field: PDFField): string {
  return String(field.acroField.dict.lookup(PDFName.of('V')) ?? '');
}

async function pageTexts(bytes: Uint8Array): Promise<readonly string[]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const { text } = await extractText(pdf, { mergePages: false });
  return text.map((page) => page.replace(/\s+/g, ' '));
}

function label({ state, entry }: Mapped): string {
  return `${state} ${entry.id}`;
}

describe('the field maps', () => {
  it('every field map has its committed blank and sidecar', async () => {
    for (const mapped of MAPPED) {
      const name = label(mapped);
      expect(existsSync(blankPath(mapped, 'pdf')), name).toBe(true);
      const bytes = blank(mapped);
      expect(createHash('sha256').update(bytes).digest('hex'), name).toBe(mapped.map.sha256);
      const sidecar = JSON.parse(readFileSync(blankPath(mapped, 'meta.json'), 'utf8')) as Record<
        string,
        unknown
      >;
      expect(sidecar.url, name).toBe(mapped.entry.source_url);
      expect(sidecar.sha256, name).toBe(mapped.map.sha256);
      expect(sidecar.fetchedAt, name).toMatch(ISO_INSTANT);
      expect(sidecar.contentType, name).toBe('application/pdf');
      expect(fillableEligible(await inspectPdf(bytes)), name).toBe(true);
      expect(await checkFieldMap(bytes, mapped.map), name).toEqual([]);
    }
  }, 60_000);

  for (const mapped of MAPPED) {
    const name = label(mapped);
    const fieldMap = toFormFieldMap(toRowFieldMap(mapped.map));

    it(`${name} fills and reads back`, async () => {
      const bytes = blank(mapped);
      const values = valuesFor(mapped.map);
      const result = await fillForm(bytes, { ...fieldMap, flatten: false }, values, {
        copies: 1,
        packetNotice: NOTICE,
      });
      expect(result.kind).toBe('filled');
      if (result.kind !== 'filled') {
        return;
      }
      const before = (await open(bytes)).getForm();
      const after = (await open(result.bytes)).getForm();
      for (const entry of mapped.map.fields) {
        const value = values[entry.source];
        const field = after.getField(entry.pdf_name);
        const wanted = entry.option_value;
        const matches = wanted !== null && normaliseOption(value) === normaliseOption(wanted);
        if (field instanceof PDFTextField) {
          expect(field.getText(), entry.pdf_name).toBe(value);
        } else if (field instanceof PDFCheckBox) {
          expect(field.isChecked(), entry.pdf_name).toBe(wanted === null || matches);
        } else if (field instanceof PDFRadioGroup) {
          expect(field.getSelected(), entry.pdf_name).toBe(
            matches ? wanted : before.getRadioGroup(entry.pdf_name).getSelected(),
          );
        } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
          const option =
            wanted === null
              ? field.getOptions().find((o) => normaliseOption(o) === normaliseOption(value))
              : matches
                ? wanted
                : undefined;
          if (option !== undefined) {
            expect(field.getSelected(), entry.pdf_name).toContain(option);
          }
        }
      }
      const untouched = new Set(mapped.map.never_fill);
      for (const field of before.getFields()) {
        if (field instanceof PDFSignature) {
          untouched.add(field.getName());
        }
      }
      for (const fieldName of untouched) {
        const was = before.getFieldMaybe(fieldName);
        const now = after.getFieldMaybe(fieldName);
        expect(now, fieldName).toBeDefined();
        if (was !== undefined && now !== undefined) {
          expect(rawValue(now), fieldName).toBe(rawValue(was));
        }
      }
    });

    const limit = smallestLimit(mapped.map);
    if (limit !== null) {
      it(`${name} blocks a value one longer than its limit`, async () => {
        const values = { ...valuesFor(mapped.map), [limit.source]: 'x'.repeat(limit.limit + 1) };
        expect(
          await fillForm(blank(mapped), fieldMap, values, { copies: 1, packetNotice: NOTICE }),
        ).toEqual({ kind: 'value_too_long', source: limit.source, maxLength: limit.limit });
      });
    }

    it(`${name} as shipped`, async () => {
      const values = valuesFor(mapped.map);
      const result = await fillForm(blank(mapped), fieldMap, values, {
        copies: 1,
        packetNotice: NOTICE,
      });
      expect(result.kind).toBe('filled');
      if (result.kind !== 'filled') {
        return;
      }
      if (mapped.map.flatten) {
        expect((await open(result.bytes)).getForm().getFields()).toHaveLength(0);
      }
      const pages = await pageTexts(result.bytes);
      if (
        mapped.map.fields.some((f) => f.source === 'name' && f.type === 'text') &&
        mapped.map.flatten
      ) {
        expect(pages.join(' ')).toContain(values.name);
      }
      for (const page of pages) {
        expect(page).toContain(NOTICE);
      }
    });
  }
});
