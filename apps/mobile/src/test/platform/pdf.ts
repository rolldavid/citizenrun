import type {
  FormFillValues,
  FormSource,
  PdfFillOutcome,
  PdfModule,
  PdfOutputAction,
  PdfOutputOutcome,
} from '@/platform/pdf/types';

/** fill and remember record the sources that had a value, never the values. */
export type PdfFakeCall =
  | { op: 'fill'; formId: string; copies: number; sources: readonly FormSource[] }
  | { op: 'output'; action: PdfOutputAction }
  | { op: 'discard' }
  | { op: 'remember'; sources: readonly FormSource[] }
  | { op: 'loadRemembered' }
  | { op: 'forgetRemembered' };

const PHONE_OUTPUTS: Readonly<Record<PdfOutputAction, boolean>> = {
  preview: true,
  share: true,
  print: true,
  download: false,
};

const FILLED: PdfFillOutcome = {
  kind: 'filled',
  document: { id: 'fake-document', fileName: 'form.pdf', byteLength: 1 },
};

const calls: PdfFakeCall[] = [];
const state: {
  rememberSupported: boolean;
  outputs: Readonly<Record<PdfOutputAction, boolean>>;
  fill: PdfFillOutcome;
  output: PdfOutputOutcome;
  remembered: FormFillValues | null;
  forgetThrows: boolean;
  forgetPending: boolean;
  discardedAll: number;
} = {
  rememberSupported: true,
  outputs: PHONE_OUTPUTS,
  fill: FILLED,
  output: 'done',
  remembered: null,
  forgetThrows: false,
  forgetPending: false,
  discardedAll: 0,
};

function sourcesOf(values: FormFillValues): FormSource[] {
  return (Object.keys(values) as FormSource[]).filter((source) => values[source] !== null); // the record's own keys
}

export const pdf: PdfModule = {
  get rememberSupported() {
    return state.rememberSupported;
  },
  get outputs() {
    return state.outputs;
  },
  fill: (form, values, opts) => {
    calls.push({ op: 'fill', formId: form.id, copies: opts.copies, sources: sourcesOf(values) });
    return Promise.resolve(state.fill);
  },
  output: (_document, action) => {
    calls.push({ op: 'output', action });
    return Promise.resolve(state.output);
  },
  discard: () => {
    calls.push({ op: 'discard' });
  },
  discardAll: () => {
    state.discardedAll += 1;
  },
  isForgetPending: () => state.forgetPending,
  tidy: () => Promise.resolve(),
  remember: (values) => {
    calls.push({ op: 'remember', sources: sourcesOf(values) });
    if (state.rememberSupported) {
      state.remembered = { ...values };
    }
    return Promise.resolve();
  },
  loadRemembered: () => {
    calls.push({ op: 'loadRemembered' });
    return Promise.resolve(state.remembered);
  },
  forgetRemembered: () => {
    calls.push({ op: 'forgetRemembered' });
    if (state.forgetThrows) {
      state.forgetThrows = false;
      return Promise.reject(new Error('fixture forget failure'));
    }
    state.remembered = null;
    return Promise.resolve();
  },
};

export const pdfFake = {
  calls: calls as readonly PdfFakeCall[],
  scriptFill: (outcome: PdfFillOutcome): void => {
    state.fill = outcome;
  },
  scriptOutput: (outcome: PdfOutputOutcome): void => {
    state.output = outcome;
  },
  setRememberSupported: (value: boolean): void => {
    state.rememberSupported = value;
  },
  setOutputs: (outputs: Readonly<Record<PdfOutputAction, boolean>>): void => {
    state.outputs = outputs;
  },
  /** The next forgetRemembered rejects (once). */
  scriptForgetThrows: (value: boolean): void => {
    state.forgetThrows = value;
  },
  /** What isForgetPending() answers: the details could not all be removed. */
  scriptForgetPending: (value: boolean): void => {
    state.forgetPending = value;
  },
  /** How often discardAll() was called. */
  discardedAll: (): number => state.discardedAll,
  reset: (): void => {
    calls.length = 0;
    state.rememberSupported = true;
    state.outputs = PHONE_OUTPUTS;
    state.fill = FILLED;
    state.output = 'done';
    state.remembered = null;
    state.forgetThrows = false;
    state.forgetPending = false;
    state.discardedAll = 0;
  },
};
