import type {
  IssuedFile,
  OpenedFile,
  PreparedShare,
  ShareModule,
  ShareOutcome,
  ShareRequest,
} from '@/platform/share/types';

export type ShareFakeCall = {
  op: 'prepare' | 'shareImage' | 'shareLink' | 'copyLink' | 'downloadImage' | 'release';
  kind: ShareRequest['kind'];
  url: string;
};

type ShareCapabilities = {
  nativeSheetSupported: boolean;
  copySupported: boolean;
  downloadSupported: boolean;
};
type ScriptedOp = 'shareImage' | 'shareLink' | 'copyLink' | 'downloadImage';
/** How the next office prepare answers: with the image, without it, or when the test settles it. */
type PrepareScript = 'image' | 'noImage' | 'pending';

const DEFAULT_CAPABILITIES: ShareCapabilities = {
  nativeSheetSupported: true,
  copySupported: false,
  downloadSupported: false,
};
const DEFAULT_OUTCOMES: Readonly<Record<ScriptedOp, ShareOutcome>> = {
  shareImage: 'shared',
  shareLink: 'shared',
  copyLink: 'copied',
  downloadImage: 'downloaded',
};

const calls: ShareFakeCall[] = [];
const state: {
  capabilities: ShareCapabilities;
  outcomes: Record<ScriptedOp, ShareOutcome>;
  prepared: number;
  nextPrepare: PrepareScript | null;
  /** The words put on the clipboard. */
  copied: string[];
  /** Whether the clipboard takes them. */
  copies: boolean;
  /** The files handed to the person. */
  saved: IssuedFile[];
  /** Those this device had opened itself. */
  opened: OpenedFile[];
  saves: boolean;
  /** Office prepares waiting for resolvePending, oldest first. */
  pending: ((hasImage: boolean) => void)[];
} = {
  capabilities: { ...DEFAULT_CAPABILITIES },
  outcomes: { ...DEFAULT_OUTCOMES },
  prepared: 0,
  nextPrepare: null,
  copied: [],
  copies: true,
  saved: [],
  opened: [],
  saves: true,
  pending: [],
};

function record(op: ShareFakeCall['op'], request: ShareRequest): void {
  calls.push({ op, kind: request.kind, url: request.url });
}

function act(op: ScriptedOp, prepared: PreparedShare): Promise<ShareOutcome> {
  record(op, prepared.request);
  return Promise.resolve(state.outcomes[op]);
}

export const share: ShareModule = {
  get nativeSheetSupported() {
    return state.capabilities.nativeSheetSupported;
  },
  get copySupported() {
    return state.capabilities.copySupported;
  },
  get downloadSupported() {
    return state.capabilities.downloadSupported;
  },
  prepare: (request) => {
    record('prepare', request);
    state.prepared += 1;
    const id = `share-${String(state.prepared)}`;
    if (request.kind !== 'office') {
      return Promise.resolve({ id, request, hasImage: false });
    }
    const script = state.nextPrepare;
    state.nextPrepare = null;
    if (script === 'pending') {
      return new Promise<PreparedShare>((resolve) => {
        state.pending.push((hasImage) => {
          resolve({ id, request, hasImage });
        });
      });
    }
    return Promise.resolve({ id, request, hasImage: script !== 'noImage' });
  },
  shareImage: (prepared) => act('shareImage', prepared),
  shareLink: (prepared) => act('shareLink', prepared),
  copyLink: (prepared) => act('copyLink', prepared),
  copyText: (text) => {
    state.copied.push(text);
    return Promise.resolve(state.copies);
  },
  downloadImage: (prepared) => act('downloadImage', prepared),
  saveFile: (file) => {
    state.saved.push(file);
    return Promise.resolve(state.saves ? 'saved' : 'failed');
  },
  saveOpened: (file) => {
    state.opened.push(file);
    file.release();
    return Promise.resolve(state.saves ? 'saved' : 'failed');
  },
  release: (prepared) => {
    record('release', prepared.request);
  },
};

export const shareFake = {
  calls: calls as readonly ShareFakeCall[],
  copied: (): readonly string[] => state.copied,
  /** Whether the next words reach the clipboard. */
  scriptCopy: (copies: boolean): void => {
    state.copies = copies;
  },
  saved: (): readonly IssuedFile[] => state.saved,
  opened: (): readonly OpenedFile[] => state.opened,
  /** Whether the next files reach the person. */
  scriptSave: (saves: boolean): void => {
    state.saves = saves;
  },
  scriptOutcome: (op: ScriptedOp, outcome: ShareOutcome): void => {
    state.outcomes[op] = outcome;
  },
  /** Sets how the next office prepare answers; a link prepare is not affected. */
  scriptPrepare: (answer: PrepareScript): void => {
    state.nextPrepare = answer;
  },
  /** Settles the oldest office prepare scripted 'pending'. The fake has no timer of its own. */
  resolvePending: (hasImage: boolean): void => {
    state.pending.shift()?.(hasImage);
  },
  setCapabilities: (flags: Partial<ShareCapabilities>): void => {
    state.capabilities = { ...state.capabilities, ...flags };
  },
  reset: (): void => {
    calls.length = 0;
    state.capabilities = { ...DEFAULT_CAPABILITIES };
    state.outcomes = { ...DEFAULT_OUTCOMES };
    state.prepared = 0;
    state.nextPrepare = null;
    state.copied = [];
    state.copies = true;
    state.saved = [];
    state.opened = [];
    state.saves = true;
    state.pending = [];
  },
};
