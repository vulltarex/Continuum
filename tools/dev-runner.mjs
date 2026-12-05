#!/usr/bin/env node
/**
 * CarbonClear V4 Local Stack Launcher (Owned by Gemini 4 Neon Ultra — Lead Engineer & Integration).
 * Loads root .env (when present, without overriding existing process.env) and spawns
 * 3 isolated A2A supplier peers (B/C/D), core API (:4000), and Vite web UI (:5173)
 * using strict per-role allowlisted child environment builders.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Minimal OS & Node/npm runtime variables matched case-insensitively on key.toUpper()
 * while preserving original host key casing (critical on Windows where Path, SystemRoot,
 * ComSpec, PATHEXT, TEMP, TMP use mixed casing and duplicate PATH/Path keys break spawn).
 */
const OS_RUNTIME_ALLOWLIST = new Set([
  'PATH',
  'SYSTEMROOT',
  'COMSPEC',
  'PATHEXT',
  'WINDIR',
  'TEMP',
  'TMP',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'COMMONPROGRAMFILES',
  'PROGRAMDATA',
  'NUMBER_OF_PROCESSORS',
  'OS',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'COLORTERM',
  'FORCE_COLOR',
  'NO_COLOR',
  'TZ',
  'NODE_ENV',
  'NODE_OPTIONS',
  'NPM_CONFIG_LOGLEVEL',
  'INIT_CWD',
]);

const API_ROLE_ALLOWLIST = new Set([
  'API_PORT',
  'PORT',
  'WEB_PORT',
  'SQLITE_DB_PATH',
  'LLM_MODE',
  'LLM_MODEL',
  'WORKFLOW_MODE',
  'GEMINI_API_KEY',
  'GEMINI_MODEL',
  'GOOGLE_API_KEY',
  'PEER_B_URL',
  'PEER_C_URL',
  'PEER_D_URL',
  'PEER_B_PORT',
  'PEER_C_PORT',
  'PEER_D_PORT',
  'CORS_ORIGIN',
  'LOG_LEVEL',
]);

const WEB_ROLE_ALLOWLIST = new Set([
  'WEB_PORT',
  'API_PORT',
  'PORT',
]);

const PEER_PORT_VAR_BY_ID = Object.freeze({
  B: 'PEER_B_PORT',
  C: 'PEER_C_PORT',
  D: 'PEER_D_PORT',
});

/**
 * Picks only allowlisted keys from baseEnv using case-insensitive matching while preserving
 * the original host key casing and preventing duplicate keys (e.g., Path vs PATH on Windows).
 */
function pickAllowlistedEnv(baseEnv, extraExactKeys = new Set(), allowPredicate = null) {
  const result = {};
  const seenUpper = new Set();

  for (const [key, value] of Object.entries(baseEnv ?? {})) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (seenUpper.has(upper)) continue;

    const allowed =
      OS_RUNTIME_ALLOWLIST.has(upper) ||
      extraExactKeys.has(upper) ||
      (typeof allowPredicate === 'function' && allowPredicate(upper, key));

    if (allowed) {
      result[key] = value;
      seenUpper.add(upper);
    }
  }

  return result;
}

/**
 * Builds an isolated child process environment for a supplier peer (B, C, or D).
 * Peers NEVER inherit GEMINI_API_KEY, GOOGLE_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY,
 * GEMINI_MODEL, LLM_MODE, SQLITE_DB_PATH, or any sibling peer URLs/ports.
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} baseEnv
 * @param {'B' | 'C' | 'D' | string} [peerId]
 */
export function buildPeerChildEnv(baseEnv = process.env, peerId) {
  const normalizedPeerId = typeof peerId === 'string' ? peerId.trim().toUpperCase() : undefined;
  const ownPortKey = normalizedPeerId ? PEER_PORT_VAR_BY_ID[normalizedPeerId] : undefined;
  const extraKeys = ownPortKey ? new Set([ownPortKey]) : new Set();
  return pickAllowlistedEnv(baseEnv, extraKeys);
}

/**
 * Builds an allowlisted child process environment for the Vite web frontend.
 * Strips all backend LLM keys, SQLite paths, and peer URLs; preserves OS runtime vars,
 * WEB_PORT, API_PORT, and public VITE_* variables.
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} baseEnv
 */
export function buildWebChildEnv(baseEnv = process.env) {
  return pickAllowlistedEnv(baseEnv, WEB_ROLE_ALLOWLIST, (upper) => upper.startsWith('VITE_'));
}

/**
 * Builds an allowlisted child process environment for the core CarbonClear API server.
 * Includes only OS runtime vars and explicit API service config (LLM mode/key, SQLite path,
 * API/Web ports, and peer URLs), excluding unrelated host secrets.
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} baseEnv
 */
export function buildApiChildEnv(baseEnv = process.env) {
  return pickAllowlistedEnv(baseEnv, API_ROLE_ALLOWLIST);
}

export function startDevStack() {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const envPath = resolve(rootDir, '.env');

  if (existsSync(envPath)) {
    process.loadEnvFile(envPath);
    console.log(`[dev-runner] Loaded environment variables from ${envPath}`);
  } else {
    console.log(
      '[dev-runner] No root .env found; using current process environment (copy .env.example to .env if needed).',
    );
  }

  const processes = [
    { name: 'peer-b', cmd: 'npm', args: ['run', 'dev:peer-b'], env: buildPeerChildEnv(process.env, 'B') },
    { name: 'peer-c', cmd: 'npm', args: ['run', 'dev:peer-c'], env: buildPeerChildEnv(process.env, 'C') },
    { name: 'peer-d', cmd: 'npm', args: ['run', 'dev:peer-d'], env: buildPeerChildEnv(process.env, 'D') },
    { name: 'api', cmd: 'npm', args: ['run', 'dev:api'], env: buildApiChildEnv(process.env) },
    { name: 'web', cmd: 'npm', args: ['run', 'dev:web'], env: buildWebChildEnv(process.env) },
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
      stdio: ['ignore', 'inherit', 'inherit'],
      shell: process.platform === 'win32',
      env: proc.env,
    });
    child.on('exit', (code) => {
      console.log(`[dev-runner] ${proc.name} exited with code ${code ?? 0}`);
    });
    children.push(child);
  }

  return children;
}

const isMainModule =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  startDevStack();
}
