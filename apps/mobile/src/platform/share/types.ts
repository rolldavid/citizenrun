export type ShareRequest =
  /** An office card: its share image (CARD-share-image) plus its page link. */
  | { kind: 'office'; officeId: string; url: string; title: string; locale: string }
  /** A post, a profile, a person: the page link only. */
  | { kind: 'link'; url: string; title: string };

/** What prepare() made; held by the module until release(). Opaque to callers. */
export type PreparedShare = {
  readonly id: string;
  readonly request: ShareRequest;
  /** True when the image is ready to share as a file (an office request whose image downloaded). */
  readonly hasImage: boolean;
};

export type ShareOutcome =
  'shared' | 'copied' | 'downloaded' | 'cancelled' | 'unsupported' | 'failed';

/** A file behind an address the API issued for this one use. */
export type IssuedFile = { url: string; fileName: string; mimeType: string };

/** A file of a private chat, opened on this device and nowhere else. */
export type OpenedFile = {
  /** A blob: address in a browser, a file of the app's cache on a phone. */
  uri: string;
  fileName: string;
  mimeType: string;
  /** Called once, when nothing reads the address any more. On a phone the file has left it by then. */
  release: () => void;
};

export interface ShareModule {
  // PM-share
  /** Phones: always true. Web: whether navigator.share and navigator.canShare exist; a file share also needs
   *  canShare({ files }) for the prepared image, which shareImage checks. */
  readonly nativeSheetSupported: boolean;
  /** Web: navigator.clipboard.writeText exists. Phones: false (the system sheet has Copy). */
  readonly copySupported: boolean;
  /** Call when the share menu opens (before the user's tap). A link request fetches nothing. An office request
   *  downloads (phones) or fetches (web) the office image; a failure leaves hasImage false. */
  prepare(request: ShareRequest): Promise<PreparedShare>;
  /** The link alone. */
  shareLink(prepared: PreparedShare): Promise<ShareOutcome>;
  /** Web: copies the link. Phones: 'unsupported'. */
  copyLink(prepared: PreparedShare): Promise<ShareOutcome>;
  /** Puts words on the clipboard, inside the press that asked for it. False where they could not be put there. */
  copyText(text: string): Promise<boolean>;
  /** Deletes the cache file or forgets the blob. Safe to call twice. */
  release(prepared: PreparedShare): void;

  // PM-share-image
  /** Web: true. Phones: false. */
  readonly downloadSupported: boolean;
  /** The image with the link: the system sheet on phones; navigator.share({ files, url, title }) on the web. */
  shareImage(prepared: PreparedShare): Promise<ShareOutcome>;
  /** Web: downloads the image. Phones: 'unsupported'. */
  downloadImage(prepared: PreparedShare): Promise<ShareOutcome>;

  // PM-share-file
  /** Hands a file to the person: the browser's own download, or on phones the system sheet, which keeps
   *  it where they choose. The app opens nothing of it and keeps no copy. The address is a secret:
   *  never logged or kept. */
  saveFile(file: IssuedFile): Promise<'saved' | 'failed'>;
  /** The same for a file that this device has opened itself. */
  saveOpened(file: OpenedFile): Promise<'saved' | 'failed'>;
}
