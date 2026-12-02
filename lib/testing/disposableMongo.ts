/**
 * TEST SUPPORT (imported only by *.integration.test.ts files; never by application code).
 *
 * Starts a DISPOSABLE mongod of its own: a random free port, 127.0.0.1 only, a temporary data directory that is deleted afterwards. A
 * safety gate refuses to continue unless the connection really is that throwaway instance, so a test can never touch a configured
 * database. Needs a mongod binary: MONGOD_PATH, a standard install location, or `mongod` on PATH. Without one `startDisposableMongo`
 * returns null and the suite is SKIPPED, loudly, unless PHOTO_PERSISTENCE_REQUIRE_MONGO=1 (use that in CI).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type mongoose from 'mongoose';

export const REQUIRE_MONGO = process.env.PHOTO_PERSISTENCE_REQUIRE_MONGO === '1';

export function findMongod(): string | null {
  const candidates: string[] = [];
  if (process.env.MONGOD_PATH) candidates.push(process.env.MONGOD_PATH);
  for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
    if (!root) continue;
    const base = path.join(root, 'MongoDB', 'Server');
    if (existsSync(base)) for (const version of readdirSync(base).sort().reverse()) candidates.push(path.join(base, version, 'bin', 'mongod.exe'));
  }
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (dir) candidates.push(path.join(dir, 'mongod'), path.join(dir, 'mongod.exe'));
  }
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/** True when the integration suite will actually run (a binary exists, or the run is required to fail without one). */
export const MONGO_AVAILABLE = findMongod() !== null || REQUIRE_MONGO;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

export interface DisposableMongo {
  readonly port: number;
  readonly databaseName: string;
  stop(): Promise<void>;
}

export async function startDisposableMongo(mongooseInstance: typeof mongoose, databaseName: string): Promise<DisposableMongo> {
  const binary = findMongod();
  if (!binary) throw new Error('PHOTO_PERSISTENCE_REQUIRE_MONGO=1 but no mongod binary was found (set MONGOD_PATH).');
  const port = await freePort();
  const dataDir = mkdtempSync(path.join(tmpdir(), 'disposable-mongo-'));
  const child: ChildProcess = spawn(binary, ['--dbpath', dataDir, '--port', String(port), '--bind_ip', '127.0.0.1'], { stdio: 'ignore', windowsHide: true });
  const uri = `mongodb://127.0.0.1:${port}/${databaseName}`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      await mongooseInstance.connect(uri, { serverSelectionTimeoutMS: 1000 });
      lastError = undefined;
      break;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  const cleanup = async () => {
    await mongooseInstance.disconnect().catch(() => undefined);
    if (!child.killed) child.kill();
    await new Promise((resolve) => setTimeout(resolve, 1500)); // let Windows release the data files
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  };
  if (lastError) {
    await cleanup();
    throw lastError;
  }
  const { host, port: connectedPort, name } = mongooseInstance.connection;
  if (host !== '127.0.0.1' || connectedPort !== port || name !== databaseName) {
    await cleanup();
    throw new Error('Refusing to run: not connected to the disposable test instance.');
  }
  return { port, databaseName, stop: cleanup };
}
