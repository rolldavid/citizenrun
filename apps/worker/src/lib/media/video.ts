import { z } from 'zod';

// The facts and commands of a post video (D-251, CTL-06, INV-41): what a probe must show before the
// transcode runs, and the exact argument arrays of ffprobe and ffmpeg. Every command reads and
// writes files in the job's scratch folder only (`-protocol_whitelist file`).

export const PROBE_TIMEOUT_MS = 20_000; // D-251
export const TRANSCODE_TIMEOUT_MS = 540_000; // D-251: killed at 540 s inside the 600-second expiry
export const MAX_DURATION_S = 60.5; // D-251
export const MAX_LONG_SIDE = 3840; // D-251
export const MAX_SHORT_SIDE = 2160; // D-251
export const VIDEO_CODECS = ['h264', 'hevc', 'vp9', 'av1', 'vp8', 'mpeg4'] as const; // D-251
export const CONTAINER_NAMES = ['mov', 'mp4', 'matroska', 'webm'] as const; // D-251
export const HDR_TRANSFERS = ['smpte2084', 'arib-std-b67'] as const; // D-251

export type VideoFamily = 'isobmff' | 'ebml';

const FTYP = [0x66, 0x74, 0x79, 0x70]; // 'ftyp' at bytes 4 to 7
const EBML = [0x1a, 0x45, 0xdf, 0xa3]; // the EBML header at bytes 0 to 3

function bytesAt(head: Uint8Array, offset: number, expected: readonly number[]): boolean {
  return expected.every((byte, index) => head[offset + index] === byte);
}

/** isobmff: bytes 4 to 7 are 'ftyp' (MP4, MOV); ebml: bytes 0 to 3 are 1A 45 DF A3 (Matroska, WebM); otherwise null. */
export function sniffVideo(head: Uint8Array): VideoFamily | null {
  if (bytesAt(head, 4, FTYP)) {
    return 'isobmff';
  }
  if (bytesAt(head, 0, EBML)) {
    return 'ebml';
  }
  return null;
}

/** video/mp4 and video/quicktime: isobmff; video/webm: ebml; anything else null. */
export function videoFamilyOfContentType(contentType: string): VideoFamily | null {
  switch (contentType) {
    case 'video/mp4':
    case 'video/quicktime':
      return 'isobmff';
    case 'video/webm':
      return 'ebml';
    default:
      return null;
  }
}

// ffprobe's JSON, the fields read here; every other field is dropped.
const ProbeObject = z.object({
  format: z.object({
    format_name: z.string(),
    duration: z.string().optional(),
  }),
  streams: z.array(
    z.object({
      codec_type: z.string(),
      codec_name: z.string().optional(),
      width: z.number().int().nonnegative().optional(),
      height: z.number().int().nonnegative().optional(),
      duration: z.string().optional(),
      color_transfer: z.string().optional(),
      disposition: z.object({ attached_pic: z.number().int().optional() }).optional(),
    }),
  ),
});

export type Probe = z.infer<typeof ProbeObject>;
export type ProbeStream = Probe['streams'][number];

/** `ffprobe -print_format json -show_format -show_streams`, the fields the checks read. */
export const ProbeSchema: z.ZodType<Probe> = ProbeObject;

export type ProbeVerdict =
  | { ok: true; durationS: number; width: number; height: number; hdr: boolean }
  | { ok: false; reason: 'bad_container' | 'bad_codec' | 'too_long' | 'too_large_dimensions' };

function oneOf(values: readonly string[], value: string | undefined): boolean {
  return value !== undefined && values.some((entry) => entry === value);
}

/** A duration ffprobe writes as text, in seconds; null when absent or not a finite number. */
function seconds(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** The video streams: `codec_type` video and not an attached picture (cover art). */
export function videoStreams(probe: Probe): ProbeStream[] {
  return probe.streams.filter(
    (stream) => stream.codec_type === 'video' && (stream.disposition?.attached_pic ?? 0) === 0,
  );
}

/** The larger of the format's and the stream's duration in seconds; null when both are missing. */
export function durationOf(probe: Probe, stream: ProbeStream): number | null {
  const format = seconds(probe.format.duration);
  const own = seconds(stream.duration);
  if (format === null) {
    return own;
  }
  return own === null ? format : Math.max(format, own);
}

/** The probe's rules of D-251, in order: container, one video stream, codec, duration, dimensions. */
export function checkProbe(probe: Probe): ProbeVerdict {
  const formats = probe.format.format_name.split(',').map((name) => name.trim());
  if (!formats.some((name) => oneOf(CONTAINER_NAMES, name))) {
    return { ok: false, reason: 'bad_container' };
  }
  const streams = videoStreams(probe);
  const [stream] = streams;
  if (stream === undefined || streams.length !== 1) {
    return { ok: false, reason: 'bad_codec' };
  }
  if (!oneOf(VIDEO_CODECS, stream.codec_name)) {
    return { ok: false, reason: 'bad_codec' };
  }
  const durationS = durationOf(probe, stream);
  if (durationS === null) {
    return { ok: false, reason: 'bad_container' };
  }
  if (durationS > MAX_DURATION_S) {
    return { ok: false, reason: 'too_long' };
  }
  const { width, height } = stream;
  // A video stream that states no size cannot be decoded as a picture.
  if (width === undefined || height === undefined || width === 0 || height === 0) {
    return { ok: false, reason: 'bad_codec' };
  }
  if (Math.max(width, height) > MAX_LONG_SIDE || Math.min(width, height) > MAX_SHORT_SIDE) {
    return { ok: false, reason: 'too_large_dimensions' };
  }
  return { ok: true, durationS, width, height, hdr: oneOf(HDR_TRANSFERS, stream.color_transfer) };
}

/** ffprobe has no -nostdin: standard input is closed by the spawn helper instead (CTL-06). */
export function probeArgs(input: string): string[] {
  return [
    '-v',
    'error',
    '-protocol_whitelist',
    'file',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    input,
  ];
}

// The quotes are ffmpeg's filter quoting, not a shell's: they keep the commas inside the
// expressions from the filter parser.
const SCALE_720 = "scale=w='if(gt(iw,ih),-2,min(720,iw))':h='if(gt(iw,ih),min(720,ih),-2)'";
const SDR_FILTER = `${SCALE_720},fps=30,format=yuv420p`;
const HDR_FILTER =
  `${SCALE_720},fps=30,zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,` +
  'tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';

/** D-251's transcode, with `-protocol_whitelist file` before `-i` and the HDR tone-map chain when `hdr`. */
export function transcodeArgs(input: string, output: string, hdr: boolean): string[] {
  return [
    '-nostdin',
    '-y',
    '-threads',
    '2',
    '-protocol_whitelist',
    'file',
    '-i',
    input,
    '-t',
    '60',
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-sn',
    '-dn',
    '-map_metadata',
    '-1',
    '-map_chapters',
    '-1',
    '-vf',
    hdr ? HDR_FILTER : SDR_FILTER,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-maxrate',
    '3M',
    '-bufsize',
    '6M',
    '-profile:v',
    'high',
    '-level:v',
    '4.0',
    '-g',
    '60',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-colorspace',
    'bt709',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ac',
    '2',
    '-ar',
    '48000',
    '-movflags',
    '+faststart',
    output,
  ];
}

/** The poster at 0.5 s (D-251); without `seek`, the first frame. */
export function posterArgs(input: string, output: string, seek: boolean): string[] {
  return [
    '-nostdin',
    '-y',
    '-protocol_whitelist',
    'file',
    ...(seek ? ['-ss', '0.5'] : []),
    '-i',
    input,
    '-frames:v',
    '1',
    output,
  ];
}

/** One frame every 2 seconds from 0 s (D-279, TC-20). */
export function framesArgs(input: string, pattern: string): string[] {
  return ['-nostdin', '-y', '-protocol_whitelist', 'file', '-i', input, '-vf', 'fps=1/2', pattern];
}
