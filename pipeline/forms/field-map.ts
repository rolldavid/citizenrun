// Field maps of fillable forms (PIPE-forms "Field map"): the YAML file, its row and wire shapes,
// and the structural check of a map against the bytes it was written for.
import { join } from 'node:path';
import {
  PDFButton,
  PDFCheckBox,
  PDFDropdown,
  PDFOptionList,
  PDFRadioGroup,
  PDFSignature,
  PDFTextField,
} from '@cantoo/pdf-lib';
import type { PDFField } from '@cantoo/pdf-lib';
import { FieldMapSchema, Hex64Schema } from '@citizenrun/shared';
import type { FieldMap, FormView } from '@citizenrun/shared';
import { z } from 'zod';
import { repoRoot } from '../lib/paths.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { openPdf } from './inspect.ts';

/** A form id: unique in its state, its first two letters the state's code. */
export const FORM_ID = /^[a-z]{2}-[a-z0-9]+(-[a-z0-9]+)*$/;

export type FieldMapFile = FieldMap & { form_id: string; sha256: string };

/** data/forms/<st>/<id>.fieldmap.yaml: 02 section 4.2's shape plus the form id and the hash it was written against. */
export const FieldMapFileSchema: z.ZodType<FieldMapFile> = z.strictObject({
  form_id: z.string().max(80).regex(FORM_ID),
  sha256: Hex64Schema,
  ...FieldMapSchema.shape,
});

/** Reads and validates a field map file; throws DataFileError with the YAML path of each problem. */
export function loadFieldMap(repoRelativePath: string): Promise<FieldMapFile> {
  return readYamlFile(join(repoRoot(), repoRelativePath), FieldMapFileSchema);
}

/** The B-forms row's field_map: form_id and sha256 removed, keys in 02's order. */
export function toRowFieldMap(file: FieldMapFile): FieldMap {
  return {
    fields: file.fields.map((field) => ({
      pdf_name: field.pdf_name,
      type: field.type,
      source: field.source,
      option_value: field.option_value,
      max_length: field.max_length,
      note: field.note,
    })),
    never_fill: [...file.never_fill],
    flatten: file.flatten,
    rows_per_sheet: file.rows_per_sheet,
  };
}

/**
 * snake_case to 03b's camelCase FormView.fieldMap, the shape fillForm takes. The return type is
 * written with FormView from the root entry: a non-test pipeline file may not import
 * @citizenrun/shared/forms, not even a type (01 section 5.10).
 */
export function toFormFieldMap(map: FieldMap): NonNullable<FormView['fieldMap']> {
  return {
    fields: map.fields.map((field) => ({
      pdfName: field.pdf_name,
      type: field.type,
      source: field.source,
      optionValue: field.option_value,
      maxLength: field.max_length,
      note: field.note,
    })),
    neverFill: [...map.never_fill],
    flatten: map.flatten,
    rowsPerSheet: map.rows_per_sheet,
  };
}

export type FieldMapProblem = {
  readonly pdfName: string;
  readonly problem:
    | 'missing'
    | 'wrong_type'
    | 'signature_or_button'
    | 'option_missing'
    | 'never_fill_missing'
    | 'mapped_and_never_fill'
    | 'max_length_differs';
};

type MapField = FieldMap['fields'][number];

function typeMatches(type: MapField['type'], field: PDFField): boolean {
  switch (type) {
    case 'text':
      return field instanceof PDFTextField;
    case 'checkbox':
      return field instanceof PDFCheckBox;
    case 'radio':
      return field instanceof PDFRadioGroup;
    case 'choice':
      return field instanceof PDFDropdown || field instanceof PDFOptionList;
  }
}

function problemOf(
  entry: MapField,
  field: PDFField | undefined,
): FieldMapProblem['problem'] | null {
  if (field === undefined) {
    return 'missing';
  }
  if (field instanceof PDFSignature || field instanceof PDFButton) {
    return 'signature_or_button';
  }
  if (!typeMatches(entry.type, field)) {
    return 'wrong_type';
  }
  if (
    entry.option_value !== null &&
    (field instanceof PDFRadioGroup ||
      field instanceof PDFDropdown ||
      field instanceof PDFOptionList) &&
    !field.getOptions().includes(entry.option_value)
  ) {
    return 'option_missing';
  }
  if (field instanceof PDFTextField) {
    const own = field.getMaxLength();
    if (own !== undefined && entry.max_length !== own) {
      return 'max_length_differs';
    }
  }
  return null;
}

/** Structural check of a map against the bytes it claims: every name exists with its type and options. */
export async function checkFieldMap(
  bytes: Uint8Array,
  map: FieldMap,
): Promise<readonly FieldMapProblem[]> {
  const { doc } = await openPdf(bytes);
  const form = doc.getForm();
  const neverFill = new Set(map.never_fill);
  const problems: FieldMapProblem[] = [];
  for (const entry of map.fields) {
    if (neverFill.has(entry.pdf_name)) {
      problems.push({ pdfName: entry.pdf_name, problem: 'mapped_and_never_fill' });
      continue;
    }
    const problem = problemOf(entry, form.getFieldMaybe(entry.pdf_name));
    if (problem !== null) {
      problems.push({ pdfName: entry.pdf_name, problem });
    }
  }
  for (const name of map.never_fill) {
    if (form.getFieldMaybe(name) === undefined) {
      problems.push({ pdfName: name, problem: 'never_fill_missing' });
    }
  }
  return problems;
}

export type FieldDescription = {
  readonly pdfName: string;
  readonly libraryType:
    'text' | 'checkbox' | 'radio' | 'dropdown' | 'option_list' | 'signature' | 'button';
  readonly maxLength: number | null;
  readonly options: readonly string[];
  readonly page: number | null;
};

function libraryType(field: PDFField): FieldDescription['libraryType'] | null {
  if (field instanceof PDFTextField) {
    return 'text';
  }
  if (field instanceof PDFCheckBox) {
    return 'checkbox';
  }
  if (field instanceof PDFRadioGroup) {
    return 'radio';
  }
  if (field instanceof PDFDropdown) {
    return 'dropdown';
  }
  if (field instanceof PDFOptionList) {
    return 'option_list';
  }
  if (field instanceof PDFSignature) {
    return 'signature';
  }
  if (field instanceof PDFButton) {
    return 'button';
  }
  return null;
}

/** Every field of the file, in the form's order: name, library type, limit, options and page (from 1). */
export async function describeFields(bytes: Uint8Array): Promise<readonly FieldDescription[]> {
  const { doc } = await openPdf(bytes);
  const form = doc.getForm();
  const pages = doc.getPages();
  const out: FieldDescription[] = [];
  for (const field of form.getFields()) {
    const type = libraryType(field);
    if (type === null) {
      continue;
    }
    const widget = field.acroField.getWidgets()[0];
    let index = -1;
    if (widget !== undefined) {
      const pageRef = widget.P();
      index = pageRef === undefined ? -1 : pages.findIndex((p) => p.ref === pageRef);
      const widgetRef = doc.context.getObjectRef(widget.dict);
      if (index === -1 && widgetRef !== undefined) {
        index = pages.findIndex((p) => p.node.Annots()?.asArray().includes(widgetRef) === true);
      }
    }
    const page = index === -1 ? null : index + 1;
    out.push({
      pdfName: field.getName(),
      libraryType: type,
      maxLength: field instanceof PDFTextField ? (field.getMaxLength() ?? null) : null,
      options:
        field instanceof PDFRadioGroup ||
        field instanceof PDFDropdown ||
        field instanceof PDFOptionList
          ? field.getOptions()
          : [],
      page,
    });
  }
  return out;
}

const MAP_TYPE: Readonly<Record<FieldDescription['libraryType'], string>> = {
  text: 'text',
  checkbox: 'checkbox',
  radio: 'radio',
  dropdown: 'choice',
  option_list: 'choice',
  signature: 'never_fill',
  button: 'removed',
};

/**
 * The skeleton `forms fields` prints: a field map with every signature field in `never_fill` and
 * one commented line per field, to be edited into the form's map (PIPE-forms).
 */
export function fieldMapSkeleton(
  formId: string,
  sha256: string,
  fields: readonly FieldDescription[],
): string {
  const quote = (s: string) => JSON.stringify(s);
  const signatures = fields
    .filter((f) => f.libraryType === 'signature')
    .map((f) => quote(f.pdfName));
  const lines = [
    `form_id: ${formId}`,
    `sha256: ${sha256}`,
    'flatten: true',
    'rows_per_sheet: null',
    `never_fill: [${signatures.join(', ')}]`,
    'fields:',
  ];
  for (const field of fields) {
    const max = field.maxLength === null ? 'null' : String(field.maxLength);
    const options =
      field.options.length === 0 ? '' : `, options ${field.options.map(quote).join(' ')}`;
    const page = field.page === null ? 'page unknown' : `page ${String(field.page)}`;
    lines.push(
      `  # - { pdf_name: ${quote(field.pdfName)}, type: ${MAP_TYPE[field.libraryType]}, source: <source>, option_value: null, max_length: ${max}, note: null }  # ${field.libraryType}, ${page}${options}`,
    );
  }
  return `${lines.join('\n')}\n`;
}
