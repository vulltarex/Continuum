#!/usr/bin/env node
/**
 * CarbonClear V4 Local Stack Launcher (Owned by Gemini 4 Neon Ultra — Lead Engineer & Integration).
 * Loads root .env (when present, without overriding existing process.env) and spawns
 * 3 isolated A2A supplier peers (B/C/D), core API (:4000), and Vite web UI (:5173).
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = resolve(rootDir, '.env');

if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
  console.log(`[dev-runner] Loaded environment variables from ${envPath}`);
} else {
  console.log('[dev-runner] No root .env found; using current process environment (copy .env.example to .env if needed).');
}

const processes = [
  { name: 'peer-b', cmd: 'npm', args: ['run', 'dev:peer-b'] },
  { name: 'peer-c', cmd: 'npm', args: ['run', 'dev:peer-c'] },
  { name: 'peer-d', cmd: 'npm', args: ['run', 'dev:peer-d'] },
  { name: 'api', cmd: 'npm', args: ['run', 'dev:api'] },
  { name: 'web', cmd: 'npm', args: ['run', 'dev:web'] },
];

const children = [];

function shutdown(signal) {
  console.log(`\n[dev-runner] Received ${signal}, stopping all processes...`);
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM');
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

for (const proc of processes) {
  const child = spawn(proc.cmd, proc.args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env },
  });
  child.on('exit', (code) => {
    console.log(`[dev-runner] ${proc.name} exited with code ${code ?? 0}`);
  });
  children.push(child);
}
