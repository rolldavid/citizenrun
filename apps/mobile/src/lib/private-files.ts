/**
 * Whether photos and files can be sent and opened in private chats. While it is false a message that
 * holds one says that it cannot be shown.
 */
export const PRIVATE_FILES_OPEN: boolean = false;

/** Why a file did not leave this device. */
export type FileProblem =
  | 'too_large'
  | 'daily_limit'
  | 'paused'
  /** Its bytes are not here any more: it has to be chosen again. */
  | 'not_here'
  | 'refused';

/** The photo, the video or the file of a message in a private chat, as this device knows it. */
export type FileView = {
  kind: 'photo' | 'video' | 'file';
  /** As the sender gave it: it may hold anything. */
  name: string | null;
  contentType: string;
  bytes: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** A still of a video, or a small picture of a photo, can be opened by itself. */
  hasSmall: boolean;
  /** How far it has come; null once it is stored, and for whoever receives it. `share`: from 0 to 1. */
  way:
    | { step: 'waiting' }
    | { step: 'sealing' | 'sending'; share: number }
    | { step: 'failed'; problem: FileProblem }
    | null;
};

/** The one file of a message; null without one, and for several, which nothing here can draw. */
export function fileOfLine(line: {
  message: string;
  files?: readonly FileView[];
}): FileView | null {
  return line.files?.length === 1 ? (line.files[0] ?? null) : null;
}

/** What is chosen, as a message takes it. */
export type FileToSend = Omit<FileView, 'way' | 'hasSmall'> & {
  /** This device's own address of it. */
  uri: string;
  /** The still of a video: a JPEG, stored as a file of its own. */
  small: { uri: string; bytes: number } | null;
  /** Called once, when nothing reads the address any more. */
  release: () => void;
};

/** A file that was opened here: readable, until it is released. */
export type OpenedFile = { uri: string; release: () => void };

/** What a screen asks of the files of private chats. A chat is named as it stands on the screen. */
export type FileClient<Chat> = {
  /** Answers once the message is stored; the file follows by itself. */
  send: (input: {
    chat: Chat;
    message: string;
    body: string | null;
    file: FileToSend;
  }) => Promise<void>;
  /** Nothing is handed over before all of it was checked. `small`: the still of a video. */
  openFile: (input: {
    chat: Chat;
    message: string;
    part: 'whole' | 'small';
    onShare: (share: number) => void;
    signal: AbortSignal;
  }) => Promise<
    | ({ state: 'ready' } & OpenedFile)
    | { state: 'gone' | 'damaged' | 'no_connection' | 'cancelled' }
  >;
};

/** How opening a stored file went, or how far it is; null while nobody has asked for it. */
export type FileOpening =
  | { state: 'opening'; share: number }
  /** The server does not give it, whatever the reason. It is asked for nowhere else. */
  | { state: 'gone' }
  /** What came is not what was sent. */
  | { state: 'damaged' }
  | { state: 'no_connection' }
  | null;

/**
 * Endings of files that a device can run, or that carry a script which runs as they are opened. The
 * service never sees a file of a private chat, so the device that saves one asks first.
 */
const RUNS: ReadonlySet<string> = new Set(
  (
    'exe msi msix appx com scr pif cpl bat cmd ps1 psm1 vbs vbe wsf wsh hta lnk reg inf dll sys jar jnlp ' +
    'app dmg pkg mpkg command workflow scpt terminal sh bash zsh csh ksh run deb rpm appimage snap ' +
    'flatpak desktop apk aab xapk ipa js mjs cjs jse py pyw rb pl php lua ' +
    'docm dotm xlsm xltm xlam pptm potm ppam ppsm iso img vhd html htm xhtml shtml mht mhtml svg svgz ' +
    'url webloc'
  ).split(' '),
);

// What is drawn as nothing or turns the direction of text (the rule of the names in discussions).
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** The name of a file as it may be shown: in the order its letters have, on one line, with no path. */
export function shownFileName(name: string): string {
  const last = name.split(/[/\\]/u).at(-1) ?? '';
  return last
    .replace(/[^\S\uFEFF]+/gu, ' ')
    .replace(HIDDEN, '')
    .trim();
}

/** Whether a file is a program or a script, by the end of its name. */
export function asksBeforeSaving(name: string): boolean {
  // Some systems leave out spaces and dots at the end of a name, and run what is before them.
  const plain = shownFileName(name).replace(/[. ]+$/u, '');
  const dot = plain.lastIndexOf('.');
  return (
    dot !== -1 &&
    RUNS.has(
      plain
        .slice(dot + 1)
        .trim()
        .toLowerCase(),
    )
  );
}
