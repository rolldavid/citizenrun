// An ASP.NET grid's export, replayed as the page's own postback (D-1005 item 1): the page is read
// through the fetcher, its form state parsed, and the form posted back with `__EVENTTARGET` set to
// the export control. The export ignores the grid's paging, so one post returns the whole list.
// The page is read into memory only (a list page can show contact data, 7.1 rule 8), and the
// export's answer goes to its sink.
import type { Logger } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { PAGE_MAX_BYTES } from '../fetcher.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../types.ts';
import { hostOf, readInMemory, resultFields, sendToSink } from './json-export.ts';
import type { ExportSink } from './json-export.ts';

/** The hidden fields that carry a WebForms page's state. */
export const ASPNET_STATE_FIELDS = ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION'];

const EVENT_TARGET = '__EVENTTARGET';
const EVENT_ARGUMENT = '__EVENTARGUMENT';

/**
 * `grid`: the form as a browser posts it (every successful control) with the export control as
 * the event target. `tracer_results`: only the results page's own fresh state fields and the
 * export control's fields; Colorado TRACER's export answers 500 on event validation otherwise.
 */
export type AspnetExportVariant = 'grid' | 'tracer_results';

export type AspnetExportOptions = {
  readonly pageUrl: string;
  /** The export control's UniqueID, the `__EVENTTARGET` of the postback. */
  readonly target: string;
  /** Fields the export control needs beyond the page's state, set over the page's own values. */
  readonly extraFields?: Readonly<Record<string, string>>;
  readonly variant: AspnetExportVariant;
  readonly sink: ExportSink;
  /** `adapter` by default. Only an `api` answer outside 2xx carries `bodyHead` (D-984). */
  readonly class?: 'adapter' | 'api';
  readonly state?: string;
  readonly purpose?: string;
  /** The export's byte limit; the fetcher's default for its sink when absent. */
  readonly maxBytes?: number;
  readonly log?: Logger;
};

/** Why a page could not be posted back: it has no WebForms state, no such control, or posts elsewhere. */
export type AspnetFormProblem = 'no_form_state' | 'no_target' | 'foreign_action';

export type AspnetExportResult =
  FetchResult | { readonly kind: 'format'; readonly reason: AspnetFormProblem };

/** A WebForms page's form: where it posts, its state fields, and every successful control. */
export type AspnetForm = {
  readonly action: string;
  /** The hidden `__…` fields (view state, generator, event validation), in page order. */
  readonly state: readonly (readonly [string, string])[];
  /** Every control a browser would post, in page order, the state fields included. */
  readonly controls: readonly (readonly [string, string])[];
};

const SKIPPED_INPUT_TYPES: ReadonlySet<string> = new Set([
  'submit',
  'button',
  'image',
  'reset',
  'file',
  'password',
]);

function isEventField(name: string): boolean {
  return name === EVENT_TARGET || name === EVENT_ARGUMENT;
}

/** The form that holds `__VIEWSTATE`, or null when the page has none. */
function stateForm($: CheerioAPI) {
  const input = $('input[name="__VIEWSTATE"]').first();
  if (input.length === 0) {
    return null;
  }
  const form = input.closest('form');
  return form.length === 0 ? null : form;
}

/**
 * The page's WebForms form, read with cheerio, or null when the page has no `__VIEWSTATE`. The
 * action is resolved against `pageUrl`. A password field is never read or posted.
 */
export function readAspnetForm(html: string, pageUrl: string): AspnetForm | null {
  const $ = load(html);
  const form = stateForm($);
  if (form === null) {
    return null;
  }
  let action: string;
  try {
    action = new URL(form.attr('action') ?? '', pageUrl).href;
  } catch {
    // Not a URL: hostOf reads it as another host, so the page is never posted.
    action = '';
  }
  const state: [string, string][] = [];
  const controls: [string, string][] = [];
  for (const element of form.find('input, select, textarea').toArray()) {
    const control = $(element);
    const name = control.attr('name');
    if (name === undefined || name === '' || control.attr('disabled') !== undefined) {
      continue;
    }
    const tag = element.tagName.toLowerCase();
    if (tag === 'input') {
      const type = (control.attr('type') ?? 'text').toLowerCase();
      if (SKIPPED_INPUT_TYPES.has(type)) {
        continue;
      }
      if ((type === 'checkbox' || type === 'radio') && control.attr('checked') === undefined) {
        continue;
      }
      const value = control.attr('value') ?? (type === 'checkbox' || type === 'radio' ? 'on' : '');
      if (type === 'hidden' && name.startsWith('__') && !isEventField(name)) {
        state.push([name, value]);
      }
      controls.push([name, value]);
    } else if (tag === 'select') {
      const options = control.find('option').toArray();
      const selected = options.filter((option) => $(option).attr('selected') !== undefined);
      const chosen =
        selected.length > 0
          ? control.attr('multiple') !== undefined
            ? selected
            : selected.slice(-1)
          : options.slice(0, 1);
      for (const option of chosen) {
        controls.push([name, $(option).attr('value') ?? $(option).text()]);
      }
    } else {
      controls.push([name, control.text()]);
    }
  }
  return { action, state, controls };
}

/** True when the page names `target` as a control or in a postback call. */
export function pageHasTarget(html: string, target: string): boolean {
  const $ = load(html);
  if (
    $('[name]')
      .toArray()
      .some((element) => $(element).attr('name') === target)
  ) {
    return true;
  }
  return $('[href], [onclick]')
    .toArray()
    .some((element) =>
      [$(element).attr('href'), $(element).attr('onclick')].some(
        (value) => value !== undefined && value.includes(target),
      ),
    );
}

/** The postback's fields, in order, as the variant sends them. */
export function exportFields(
  form: AspnetForm,
  target: string,
  variant: AspnetExportVariant,
  extraFields: Readonly<Record<string, string>> = {},
): readonly (readonly [string, string])[] {
  const base = variant === 'grid' ? form.controls : form.state;
  const fields: [string, string][] = [
    [EVENT_TARGET, target],
    [EVENT_ARGUMENT, ''],
    ...base
      .filter(([name]) => !isEventField(name))
      .map(([name, value]): [string, string] => [name, value]),
  ];
  for (const [name, value] of Object.entries(extraFields)) {
    const at = fields.findIndex(([field]) => field === name);
    if (at === -1) {
      fields.push([name, value]);
    } else {
      fields[at] = [name, value];
    }
  }
  return fields;
}

/** The fields as an `application/x-www-form-urlencoded` body. */
export function formBody(fields: readonly (readonly [string, string])[]): Uint8Array {
  const params = new URLSearchParams();
  for (const [name, value] of fields) {
    params.append(name, value);
  }
  return new Uint8Array(Buffer.from(params.toString(), 'utf8'));
}

/**
 * Reads the page through the fetcher (`adapter` class, into memory), parses its form state with
 * cheerio, and posts the form back with `__EVENTTARGET = target`. The answer goes to `sink`: a
 * candidate list to its `rawKey` (`download`), anything else to the cache. A challenge, a refusal
 * or a non-2xx of either request ends with that result; a 500 is `error: http_status`, with
 * `bodyHead` when the post is `api` class (D-984), held in memory and never logged.
 */
export async function aspnetExport(
  fetcher: Pick<Fetcher, 'stream' | 'fetch' | 'download'>,
  opts: AspnetExportOptions,
): Promise<AspnetExportResult> {
  const host = hostOf(opts.pageUrl);
  const common = {
    ...(opts.state === undefined ? {} : { state: opts.state }),
    ...(opts.purpose === undefined ? {} : { purpose: opts.purpose }),
  };
  const finish = (result: AspnetExportResult): AspnetExportResult => {
    opts.log?.info('recipe.aspnet_export', {
      host,
      variant: opts.variant,
      ...resultFields(result),
      bytes: result.kind === 'ok' ? result.bytes : null,
    });
    return result;
  };
  const page = await readInMemory(
    fetcher,
    { url: opts.pageUrl, class: 'adapter', method: 'GET', ...common },
    PAGE_MAX_BYTES,
  );
  if (page.kind !== 'read') {
    return finish(page);
  }
  const html = Buffer.from(page.bytes).toString('utf8');
  const form = readAspnetForm(html, page.finalUrl);
  if (form === null) {
    return finish({ kind: 'format', reason: 'no_form_state' });
  }
  if (!pageHasTarget(html, opts.target)) {
    return finish({ kind: 'format', reason: 'no_target' });
  }
  if (hostOf(form.action) !== hostOf(page.finalUrl)) {
    return finish({ kind: 'format', reason: 'foreign_action' });
  }
  const req: FetchRequest = {
    url: form.action,
    class: opts.class ?? 'adapter',
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: formBody(exportFields(form, opts.target, opts.variant, opts.extraFields)),
    ...(opts.maxBytes === undefined ? {} : { maxBytes: opts.maxBytes }),
    ...common,
  };
  return finish(await sendToSink(fetcher, req, opts.sink));
}
