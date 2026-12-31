import { newId } from '@citizenrun/shared';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform, Share, TurboModuleRegistry } from 'react-native';
import type { TurboModule } from 'react-native';

import { holdSession, onSessionEnd } from '@/lib/session-generation';
import { isIssuedUrlAllowed } from '@/platform/links/issued-url';
import { session } from '@/platform/session';

import { shareImageUrl } from './image-url';
import type {
  IssuedFile,
  OpenedFile,
  PreparedShare,
  ShareModule,
  ShareOutcome,
  ShareRequest,
} from './types';

// PM-share and PM-share-image on iOS and Android: a link through the system share sheet, and an
// office's image downloaded to the cache when the menu opens and shared as a PNG file (D-184, D-541).

/** What of the system's clipboard this module uses. */
interface ClipboardModule extends TurboModule {
  readonly setString: (text: string) => void;
}

type OfficeRequest = Extract<ShareRequest, { kind: 'office' }>;

/** The members of expo-file-system's File this module uses (SDK 58). */
type CacheFile = {
  readonly uri: string;
  readonly exists: boolean;
  delete(): void;
  move(destination: File): Promise<void>;
};

// the web type-check reads the library's web typing, whose File declares none of these members
function asCacheFile(file: File): CacheFile {
  const members: unknown = file;
  return members as CacheFile;
}

let counter = 0;
/** The downloaded image of each prepared office share, by prepared id. */
const images = new Map<string, { name: string; file: CacheFile }>();
/** The office downloads still in flight, by prepared id. */
const inFlight = new Set<string>();
/** Ids released while their download was in flight: the file goes as soon as it lands. */
const released = new Set<string>();
/** The cache file name each prepare writes, mapped to the id of the newest prepare writing it. */
const writers = new Map<string, string>();

function fileNameOf(request: OfficeRequest): string {
  return 'share-' + request.officeId + '.png';
}

/** Deletes the file unless a newer prepare of the same office now owns it. Never throws. */
function discard(id: string, name: string, file: CacheFile | null): void {
  if (writers.get(name) !== id) {
    return;
  }
  writers.delete(name);
  try {
    if (file?.exists) {
      file.delete();
    }
  } catch {
    // A file that cannot be deleted is left to the system's cache cleaning.
  }
}

async function prepareImage(id: string, request: OfficeRequest): Promise<PreparedShare> {
  const base = fileNameOf(request);
  const previous = writers.get(base);
  // A timed-out download can still write its destination. Give an overlapping
  // download a private path so neither completion can overwrite the other.
  const overlap = previous !== undefined && inFlight.has(previous);
  const name = overlap ? id + '-' + base : base;
  if (previous !== undefined && !overlap) images.delete(previous);
  writers.set(name, id);
  inFlight.add(id);
  let file: CacheFile | null = null;
  try {
    const destination = new File(Paths.cache, name);
    file = asCacheFile(destination);
    // No headers: the image request carries no session. An older copy of the same office is overwritten.
    await File.downloadFileAsync(
      shareImageUrl(session.apiOrigin, request.officeId, request.locale),
      destination,
      { idempotent: true },
    );
  } catch {
    inFlight.delete(id);
    released.delete(id);
    discard(id, name, file);
    return { id, request, hasImage: false };
  }
  inFlight.delete(id);
  if (released.delete(id)) {
    discard(id, name, file);
    return { id, request, hasImage: false };
  }
  images.set(id, { name, file });
  return { id, request, hasImage: true };
}

function prepare(request: ShareRequest): Promise<PreparedShare> {
  counter += 1;
  const id = 'share-' + String(counter);
  if (request.kind === 'office') {
    return prepareImage(id, request);
  }
  return Promise.resolve({ id, request, hasImage: false });
}

async function shareImage(prepared: PreparedShare): Promise<ShareOutcome> {
  const file = prepared.hasImage ? images.get(prepared.id)?.file : undefined;
  if (file === undefined) {
    return 'unsupported';
  }
  try {
    await Sharing.shareAsync(file.uri, {
      mimeType: 'image/png',
      UTI: 'public.png',
      dialogTitle: prepared.request.title,
    });
    // The system does not say whether the person finished; a sheet that closes counts as shared.
    return 'shared';
  } catch {
    return 'failed';
  }
}

async function shareLink(prepared: PreparedShare): Promise<ShareOutcome> {
  const { url, title } = prepared.request;
  try {
    const result =
      Platform.OS === 'ios'
        ? await Share.share({ url })
        : await Share.share({ message: url, title });
    // A share the system cannot report is counted as shared (PC6C-26).
    return result.action === Share.dismissedAction ? 'cancelled' : 'shared';
  } catch {
    return 'failed';
  }
}

function release(prepared: PreparedShare): void {
  const image = images.get(prepared.id);
  if (image !== undefined) {
    images.delete(prepared.id);
    discard(prepared.id, image.name, image.file);
    return;
  }
  if (inFlight.has(prepared.id)) {
    released.add(prepared.id);
  }
}

const FILES_FOLDER = 'chat-files';
/** How long another app may read the file after Android's sheet has closed. */
const READ_AFTER_MS = 60_000;

type CacheFolder = {
  readonly exists: boolean;
  create(options?: { intermediates?: boolean }): void;
  delete(): void;
};

function folder(...parts: string[]): { directory: Directory; members: CacheFolder } {
  const directory = new Directory(Paths.cache, FILES_FOLDER, ...parts);
  const members: unknown = directory; // the web type-check reads the library's web typing
  return { directory, members: members as CacheFolder };
}

function removeFolder(...parts: string[]): void {
  try {
    const { members } = folder(...parts);
    if (members.exists) members.delete();
  } catch {
    // Left to the next save, which clears the folder first.
  }
}

/** The files being handed over; what else lies in the folder an ended process left. */
const saving = new Set<string>();

// What a process left that ended while another app could still read: the app's start loads this module.
removeFolder();
onSessionEnd(() => {
  saving.clear();
  removeFolder();
});

/** A name somebody else gave, as one name inside of the folder. */
function nameIn(fileName: string): string {
  return fileName.replace(/[/\\:]/g, '-').replace(/^\.+/, '') || 'file';
}

/** Has a file brought into a folder of its own, under its name, and gives it to the system's sheet. */
async function handOver(
  { fileName, mimeType }: Pick<IssuedFile, 'fileName' | 'mimeType'>,
  bringTo: (file: File) => Promise<unknown>,
): Promise<'saved' | 'failed'> {
  if (saving.size === 0) removeFolder();
  const isSameSession = holdSession();
  const id = newId();
  saving.add(id);
  const forget = (): void => {
    saving.delete(id);
    removeFolder(id);
  };
  try {
    const { directory, members } = folder(id);
    members.create({ intermediates: true });
    const file = new File(directory, nameIn(fileName));
    await bringTo(file);
    if (!isSameSession()) {
      forget();
      return 'failed';
    }
    await Sharing.shareAsync(asCacheFile(file).uri, { mimeType, dialogTitle: fileName });
  } catch {
    forget();
    return 'failed';
  }
  if (Platform.OS === 'ios') forget();
  else setTimeout(forget, READ_AFTER_MS);
  return 'saved';
}

async function saveFile(issued: IssuedFile): Promise<'saved' | 'failed'> {
  if (!isIssuedUrlAllowed(issued.url)) return 'failed';
  // No headers: the address alone opens it.
  return handOver(issued, (file) => File.downloadFileAsync(issued.url, file));
}

/** Moved, not copied: there is one readable copy at any time. */
async function saveOpened(opened: OpenedFile): Promise<'saved' | 'failed'> {
  let isReleased = false;
  const release = (): void => {
    if (!isReleased) opened.release();
    isReleased = true;
  };
  const outcome = await handOver(opened, async (file) => {
    await asCacheFile(new File(opened.uri)).move(file);
    release();
  });
  release();
  return outcome;
}

export const share: ShareModule = {
  nativeSheetSupported: true,
  // The system sheet has its own Copy.
  copySupported: false,
  downloadSupported: false,
  prepare,
  shareLink,
  copyLink: () => Promise.resolve('unsupported'),
  copyText: (text) => {
    // The clipboard the framework carries on both systems; no library is needed to write to it.
    const clipboard = TurboModuleRegistry.get<ClipboardModule>('Clipboard');
    clipboard?.setString(text);
    return Promise.resolve(clipboard !== null);
  },
  shareImage,
  downloadImage: () => Promise.resolve('unsupported'),
  saveFile,
  saveOpened,
  release,
};

export type * from './types';
