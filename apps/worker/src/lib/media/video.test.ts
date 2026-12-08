import { describe, expect, it } from 'vitest';
import {
  MAX_DURATION_S,
  PROBE_TIMEOUT_MS,
  ProbeSchema,
  TRANSCODE_TIMEOUT_MS,
  checkProbe,
  framesArgs,
  posterArgs,
  probeArgs,
  sniffVideo,
  transcodeArgs,
  videoFamilyOfContentType,
} from './video.ts';
import type { Probe, ProbeStream } from './video.ts';

// D-251's facts and commands, written out here so a changed value fails.

const SDR_FILTER =
  "scale=w='if(gt(iw,ih),-2,min(720,iw))':h='if(gt(iw,ih),min(720,ih),-2)',fps=30,format=yuv420p";
const HDR_FILTER =
  "scale=w='if(gt(iw,ih),-2,min(720,iw))':h='if(gt(iw,ih),min(720,ih),-2)',fps=30,zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p";

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function stream(overrides: Partial<ProbeStream> = {}): ProbeStream {
  return {
    codec_type: 'video',
    codec_name: 'h264',
    width: 1920,
    height: 1080,
    duration: '10.000000',
    color_transfer: 'bt709',
    disposition: { attached_pic: 0 },
    ...overrides,
  };
}

function probe(
  overrides: { format?: Partial<Probe['format']>; streams?: ProbeStream[] } = {},
): Probe {
  return {
    format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '10.010000', ...overrides.format },
    streams: overrides.streams ?? [stream()],
  };
}

describe('video facts', () => {
  it('the bounds are D-251s', () => {
    expect([PROBE_TIMEOUT_MS, TRANSCODE_TIMEOUT_MS, MAX_DURATION_S]).toEqual([
      20_000, 540_000, 60.5,
    ]);
  });

  it('magic bytes', () => {
    expect(sniffVideo(bytes('\0\0\0\x18ftypisom'))).toBe('isobmff');
    expect(sniffVideo(bytes('\0\0\0\x14ftypqt  '))).toBe('isobmff');
    expect(sniffVideo(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]))).toBe(
      'ebml',
    );
    expect(sniffVideo(bytes('#EXTM3U\n#EXT-X'))).toBeNull();
    expect(sniffVideo(bytes('GIF89a\x01\0\x01\0\0\0'))).toBeNull();
    expect(sniffVideo(new Uint8Array(12))).toBeNull();
    expect(sniffVideo(new Uint8Array(0))).toBeNull();
    expect(videoFamilyOfContentType('video/mp4')).toBe('isobmff');
    expect(videoFamilyOfContentType('video/quicktime')).toBe('isobmff');
    expect(videoFamilyOfContentType('video/webm')).toBe('ebml');
    expect(videoFamilyOfContentType('video/x-msvideo')).toBeNull();
    expect(videoFamilyOfContentType('image/jpeg')).toBeNull();
  });

  it('the probe rules', () => {
    const ok = { ok: true, durationS: 10.01, width: 1920, height: 1080, hdr: false };
    expect(checkProbe(probe())).toEqual(ok);
    // Duration: the larger of the format's and the stream's.
    expect(
      checkProbe(probe({ format: { duration: '60.5' }, streams: [stream({ duration: '60.4' })] })),
    ).toMatchObject({ ok: true, durationS: 60.5 });
    expect(checkProbe(probe({ format: { duration: '60.51' } }))).toEqual({
      ok: false,
      reason: 'too_long',
    });
    expect(
      checkProbe(probe({ format: { duration: '3' }, streams: [stream({ duration: '60.51' })] })),
    ).toEqual({ ok: false, reason: 'too_long' });
    expect(
      checkProbe(probe({ format: { duration: undefined }, streams: [stream({ duration: '5' })] })),
    ).toMatchObject({ ok: true, durationS: 5 });
    expect(
      checkProbe(
        probe({ format: { duration: undefined }, streams: [stream({ duration: undefined })] }),
      ),
    ).toEqual({ ok: false, reason: 'bad_container' });
    // Dimensions, either way round.
    expect(checkProbe(probe({ streams: [stream({ width: 3840, height: 2160 })] }))).toMatchObject({
      ok: true,
    });
    expect(checkProbe(probe({ streams: [stream({ width: 2160, height: 3840 })] }))).toMatchObject({
      ok: true,
    });
    expect(checkProbe(probe({ streams: [stream({ width: 3841, height: 2160 })] }))).toEqual({
      ok: false,
      reason: 'too_large_dimensions',
    });
    expect(checkProbe(probe({ streams: [stream({ width: 2161, height: 3840 })] }))).toEqual({
      ok: false,
      reason: 'too_large_dimensions',
    });
    // Streams: cover art beside one video stream is fine; two or none are not.
    const cover = stream({
      codec_name: 'mjpeg',
      width: 600,
      height: 600,
      disposition: { attached_pic: 1 },
    });
    const audio: ProbeStream = { codec_type: 'audio', codec_name: 'aac', duration: '10' };
    expect(checkProbe(probe({ streams: [stream(), cover, audio] }))).toMatchObject({ ok: true });
    expect(checkProbe(probe({ streams: [stream({ disposition: undefined })] }))).toMatchObject({
      ok: true,
    });
    expect(checkProbe(probe({ streams: [stream(), stream()] }))).toEqual({
      ok: false,
      reason: 'bad_codec',
    });
    expect(checkProbe(probe({ streams: [audio] }))).toEqual({ ok: false, reason: 'bad_codec' });
    expect(checkProbe(probe({ streams: [cover, audio] }))).toEqual({
      ok: false,
      reason: 'bad_codec',
    });
    expect(checkProbe(probe({ streams: [stream({ codec_name: 'prores' })] }))).toEqual({
      ok: false,
      reason: 'bad_codec',
    });
    for (const codec of ['h264', 'hevc', 'vp9', 'av1', 'vp8', 'mpeg4']) {
      expect(checkProbe(probe({ streams: [stream({ codec_name: codec })] })), codec).toMatchObject({
        ok: true,
      });
    }
    // Containers.
    expect(checkProbe(probe({ format: { format_name: 'avi' } }))).toEqual({
      ok: false,
      reason: 'bad_container',
    });
    expect(checkProbe(probe({ format: { format_name: 'hls' } }))).toEqual({
      ok: false,
      reason: 'bad_container',
    });
    expect(checkProbe(probe({ format: { format_name: 'matroska,webm' } }))).toMatchObject({
      ok: true,
    });
    // HDR transfers.
    expect(
      checkProbe(probe({ streams: [stream({ color_transfer: 'arib-std-b67' })] })),
    ).toMatchObject({ hdr: true });
    expect(checkProbe(probe({ streams: [stream({ color_transfer: 'smpte2084' })] }))).toMatchObject(
      { hdr: true },
    );
    expect(checkProbe(probe({ streams: [stream({ color_transfer: 'bt709' })] }))).toMatchObject({
      hdr: false,
    });
    expect(checkProbe(probe({ streams: [stream({ color_transfer: undefined })] }))).toMatchObject({
      hdr: false,
    });
  });

  it('the probe schema reads ffprobe JSON and drops other fields', () => {
    const parsed = ProbeSchema.parse({
      format: { format_name: 'mov,mp4', duration: '3.0', tags: { location: '+00.0000+000.0000/' } },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 640,
          height: 360,
          tags: { rotate: '90' },
        },
      ],
    });
    expect(parsed).toEqual({
      format: { format_name: 'mov,mp4', duration: '3.0' },
      streams: [{ codec_type: 'video', codec_name: 'h264', width: 640, height: 360 }],
    });
    expect(ProbeSchema.safeParse({ streams: [] }).success).toBe(false);
    expect(
      ProbeSchema.safeParse({ format: { format_name: 'mp4' }, streams: [{ width: 1 }] }).success,
    ).toBe(false);
  });

  it("the transcode command is D-251's", () => {
    const expected = (filter: string): string[] => [
      '-nostdin',
      '-y',
      '-threads',
      '2',
      '-protocol_whitelist',
      'file',
      '-i',
      'in',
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
      filter,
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
      '720.mp4',
    ];
    expect(transcodeArgs('in', '720.mp4', false)).toEqual(expected(SDR_FILTER));
    expect(transcodeArgs('in', '720.mp4', true)).toEqual(expected(HDR_FILTER));
    expect(transcodeArgs('in', '720.mp4', true)).not.toContain('-noautorotate');
  });

  it('the probe, poster and frame commands', () => {
    expect(probeArgs('in')).toEqual([
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      'in',
    ]);
    expect(probeArgs('in')).not.toContain('-nostdin');
    expect(posterArgs('720.mp4', 'poster_src.jpg', true)).toEqual([
      '-nostdin',
      '-y',
      '-protocol_whitelist',
      'file',
      '-ss',
      '0.5',
      '-i',
      '720.mp4',
      '-frames:v',
      '1',
      'poster_src.jpg',
    ]);
    expect(posterArgs('720.mp4', 'poster_src.jpg', false)).toEqual([
      '-nostdin',
      '-y',
      '-protocol_whitelist',
      'file',
      '-i',
      '720.mp4',
      '-frames:v',
      '1',
      'poster_src.jpg',
    ]);
    expect(framesArgs('720.mp4', 'frame_%03d.jpg')).toEqual([
      '-nostdin',
      '-y',
      '-protocol_whitelist',
      'file',
      '-i',
      '720.mp4',
      '-vf',
      'fps=1/2',
      'frame_%03d.jpg',
    ]);
  });
});
