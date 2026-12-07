import { describe, expect, it } from 'vitest';
import { MEDIA_TEST_IMAGE, mediaTestCommands, parseTestMediaArgs } from './test-media.ts';

const BUILD = [
  'docker',
  'build',
  '-f',
  'docker/worker.Dockerfile',
  '--target',
  'media-test',
  '-t',
  'citizenrun-worker-media-test:local',
  '.',
];

describe('test-media', () => {
  it('parses arguments', () => {
    expect(parseTestMediaArgs([])).toEqual({ build: true });
    expect(parseTestMediaArgs(['--no-build'])).toEqual({ build: false });
    expect(() => parseTestMediaArgs(['--fast'])).toThrow(/--fast/);
    expect(() => parseTestMediaArgs(['--no-build', 'extra'])).toThrow(/extra/);
  });

  it('local commands use the compose network', () => {
    expect(MEDIA_TEST_IMAGE).toBe('citizenrun-worker-media-test:local');
    expect(mediaTestCommands({ build: true }, false)).toEqual([
      BUILD,
      ['docker', 'compose', 'up', '-d', '--wait'],
      [
        'docker',
        'run',
        '--rm',
        '--network',
        'citizenrun_default',
        '-e',
        'TEST_DATABASE_URL=postgres://citizenrun:citizenrun@postgres:5432/postgres',
        '-e',
        'TEST_S3_ENDPOINT=http://seaweedfs:8333',
        'citizenrun-worker-media-test:local',
      ],
    ]);
  });

  it('CI commands use the host network', () => {
    expect(mediaTestCommands({ build: false }, true)).toEqual([
      ['docker', 'run', '--rm', '--network', 'host', 'citizenrun-worker-media-test:local'],
    ]);
    expect(mediaTestCommands({ build: true }, true)).toEqual([
      BUILD,
      ['docker', 'run', '--rm', '--network', 'host', 'citizenrun-worker-media-test:local'],
    ]);
  });
});
