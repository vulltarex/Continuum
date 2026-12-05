#!/usr/bin/env node
/**
 * CarbonClear V4 Local Stack Launcher (Issue #2 · Dev 1).
 * Spawns 3 isolated A2A supplier peers (B/C/D), core API (:4000), and Vite web UI (:5173).
 */
import { spawn } from 'node:child_process';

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
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: process.env,
  });
  child.on('exit', (code) => {
    console.log(`[dev-runner] ${proc.name} exited with code ${code ?? 0}`);
  });
  children.push(child);
}
