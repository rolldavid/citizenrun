import { X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeCert } from './test-certs.ts';
import type { TestCert } from './test-certs.ts';
import { nodeTransport } from './transport.ts';
import {
  INTERMEDIATES_DIR,
  addDefaultIntermediates,
  loadIntermediates,
  withIntermediates,
} from './trust.ts';

describe('the committed intermediates', () => {
  it('are each listed in the README with their SHA-256 fingerprint, and nothing else is', async () => {
    const readme = await readFile(join(INTERMEDIATES_DIR, 'README.md'), 'utf8');
    // The table's rows as cells: file, subject, issuer, fingerprint, ...
    const rows = readme
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map((line) =>
        line
          .split('|')
          .slice(1, -1)
          .map((cell) => cell.trim().replace(/^`|`$/g, '')),
      )
      .filter((cells) => cells[0]?.endsWith('.crt') === true);
    const files = (await readdir(INTERMEDIATES_DIR)).filter((name) => name.endsWith('.crt'));
    expect(files.length).toBeGreaterThan(0);
    expect(rows.map((cells) => cells[0]).sort()).toEqual([...files].sort());
    for (const file of files) {
      const cert = new X509Certificate(await readFile(join(INTERMEDIATES_DIR, file)));
      const row = rows.find((cells) => cells[0] === file);
      expect(row?.[3], file).toBe(cert.fingerprint256);
    }
  });

  it('are CA certificates issued by a root in Node’s bundled store, and none is a root', () => {
    const roots = getCACertificates('bundled').map((pem) => new X509Certificate(pem));
    for (const pem of loadIntermediates()) {
      const cert = new X509Certificate(pem);
      expect(cert.ca).toBe(true);
      expect(cert.subject).not.toBe(cert.issuer);
      const issuer = roots.find((root) => cert.checkIssued(root) && cert.verify(root.publicKey));
      expect(issuer, cert.subject).toBeDefined();
    }
  });
});

describe('loadIntermediates', () => {
  let dir = '';

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'intermediates-'));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('refuses a root, which would add a trust anchor', async () => {
    await writeFile(join(dir, 'a.crt'), makeCert('Fixture Root', { ca: true }).cert);
    expect(() => loadIntermediates(dir)).toThrow(/self-signed/);
    await rm(join(dir, 'a.crt'));
  });

  it('refuses a certificate that is not a CA', async () => {
    const root = makeCert('Fixture Root', { ca: true });
    await writeFile(join(dir, 'b.crt'), makeCert('Fixture Leaf', { ca: false, issuer: root }).cert);
    expect(() => loadIntermediates(dir)).toThrow(/not a CA/);
    await rm(join(dir, 'b.crt'));
  });

  it('keeps the base list and adds each intermediate once', () => {
    const root = makeCert('Fixture Root', { ca: true });
    const inter = makeCert('Fixture Intermediate', { ca: true, issuer: root });
    expect(withIntermediates([root.cert], [inter.cert, inter.cert, root.cert])).toEqual([
      root.cert,
      inter.cert,
    ]);
  });
});

describe('TLS through the transport', () => {
  const original = getCACertificates('default');
  let root: TestCert;
  let otherRoot: TestCert;
  let intermediate: TestCert;
  let leaf: TestCert;
  let selfSigned: TestCert;
  const closers: (() => Promise<void>)[] = [];

  beforeAll(() => {
    root = makeCert('Fixture Root CA', { ca: true });
    otherRoot = makeCert('Fixture Other Root CA', { ca: true });
    intermediate = makeCert('Fixture Intermediate CA', { ca: true, issuer: root });
    leaf = makeCert('Fixture Server', { ca: false, issuer: intermediate });
    selfSigned = makeCert('Fixture Self-Signed Server', { ca: false });
  });

  afterEach(async () => {
    setDefaultCACertificates(original);
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  /** A loopback server that presents `cert` alone, with no chain; each test gets its own. */
  async function serve(cert: TestCert): Promise<string> {
    const server = createServer({ key: cert.key, cert: cert.cert }, (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain', connection: 'close' });
      res.end('ok');
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    closers.push(
      () =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => {
            resolve();
          });
        }),
    );
    return `https://127.0.0.1:${String((server.address() as AddressInfo).port)}/`;
  }

  async function get(url: string): Promise<number> {
    const response = await nodeTransport.send({
      url,
      method: 'GET',
      headers: {},
      signal: AbortSignal.timeout(10_000),
    });
    const chunks: Uint8Array[] = [];
    for await (const chunk of response.body ?? []) {
      chunks.push(chunk);
    }
    expect(Buffer.concat(chunks).toString('utf8')).toBe('ok');
    return response.status;
  }

  it('a server that leaves out its intermediate is refused when only the root is known', async () => {
    setDefaultCACertificates([root.cert]);
    await expect(get(await serve(leaf))).rejects.toMatchObject({
      cause: { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' },
    });
  });

  it('the same chain verifies once the intermediate is supplied', async () => {
    setDefaultCACertificates([root.cert]);
    addDefaultIntermediates([intermediate.cert]);
    expect(await get(await serve(leaf))).toBe(200);
  });

  it('an intermediate is never a trust anchor: without its root the chain is refused', async () => {
    setDefaultCACertificates([otherRoot.cert]);
    addDefaultIntermediates([intermediate.cert]);
    await expect(get(await serve(leaf))).rejects.toMatchObject({
      cause: { code: 'UNABLE_TO_GET_ISSUER_CERT' },
    });
  });

  it('a self-signed server is still refused', async () => {
    setDefaultCACertificates([root.cert]);
    addDefaultIntermediates([intermediate.cert]);
    await expect(get(await serve(selfSigned))).rejects.toMatchObject({
      cause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' },
    });
  });

  it('the default roots stay the trust anchors: the fixture chain is refused under them', async () => {
    addDefaultIntermediates([intermediate.cert]);
    await expect(get(await serve(leaf))).rejects.toMatchObject({
      cause: { code: 'UNABLE_TO_GET_ISSUER_CERT' },
    });
  });
});
