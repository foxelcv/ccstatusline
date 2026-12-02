import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// Server-side prompt cache expiry from a CPA relay running the cpa-key-billing
// plugin (>= 1.5.7.0). Its keepalive pings refresh the cache without any local
// request, so Claude Code's own prompt_cache cannot see them.
// The status line never waits on the network: render reads a small cache file
// and, when it is stale, starts a detached child that fetches and rewrites it.
// Any other relay is remembered as failing for a while (see the backoffs
// below) and the widget keeps its local countdown.
export const RESOURCE_PATH = '/v0/resource/plugins/cpa-key-billing/cache-status';
const FRESH_MS = 30_000;
const MAX_AGE_MS = 10 * 60_000;
// A relay that answers wrongly (no such route, auth refused, other JSON) is
// skipped for 10 minutes; a timeout, network error or 5xx only for one.
const UNSUPPORTED_BACKOFF_MS = 10 * 60_000;
const TRANSIENT_BACKOFF_MS = 60_000;
const FETCH_TIMEOUT_MS = 10_000;
const LOCK_MS = FETCH_TIMEOUT_MS + 5_000;

export interface RemoteCacheStatus {
    expiresAt: number; // unix seconds
    ttlSeconds: number;
    refreshedBy: string;
}

interface CacheFile {
    fetchedAt: number;
    status: RemoteCacheStatus | null;
}

export interface Endpoint {
    origin: string;
    token: string;
}

function claudeSettingsEnv(): Record<string, unknown> {
    const dir = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
    try {
        const parsed = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf-8')) as { env?: Record<string, unknown> };
        return parsed.env ?? {};
    } catch {
        return {};
    }
}

// The relay and key Claude Code itself uses: its process env first, then the
// env block of ~/.claude/settings.json.
export function resolveEndpoint(env: NodeJS.ProcessEnv = process.env): Endpoint | null {
    let base = env.ANTHROPIC_BASE_URL;
    let token = env.ANTHROPIC_AUTH_TOKEN ?? env.ANTHROPIC_API_KEY;
    if (!base || !token) {
        const settings = claudeSettingsEnv();
        const str = (key: string): string | undefined => (typeof settings[key] === 'string' ? settings[key] : undefined);
        base = base ?? str('ANTHROPIC_BASE_URL');
        token = token ?? str('ANTHROPIC_AUTH_TOKEN') ?? str('ANTHROPIC_API_KEY');
    }
    if (!base || !token) {
        return null;
    }
    try {
        const url = new URL(base);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
            return null;
        }
        return { origin: url.origin, token };
    } catch {
        return null;
    }
}

const hash = (value: string): string => createHash('sha256').update(value).digest('hex').slice(0, 16);

export function cacheDir(): string {
    return path.join(os.tmpdir(), 'ccstatusline-cache-status');
}

export function cachePaths(endpoint: Endpoint, sessionId: string, dir = cacheDir()) {
    // Keyed by relay and key so switching either never reuses another's answer.
    const relay = hash(`${endpoint.origin}\n${endpoint.token}`);
    return {
        data: path.join(dir, `${relay}-${hash(sessionId)}.json`),
        fail: path.join(dir, `${relay}.fail`),
        lock: path.join(dir, `${relay}-${hash(sessionId)}.lock`)
    };
}

function mtimeMs(file: string): number | null {
    try {
        return fs.statSync(file).mtimeMs;
    } catch {
        return null;
    }
}

export type FailureBackoff = 'transient' | 'unsupported' | null;

// Which failure, if any, still holds off the next fetch.
export function activeBackoff(file: string, now = Date.now()): FailureBackoff {
    const failAt = mtimeMs(file);
    if (failAt === null) {
        return null;
    }
    let kind: string;
    try {
        kind = fs.readFileSync(file, 'utf-8').trim();
    } catch {
        return null;
    }
    if (kind === 'transient') {
        return now - failAt < TRANSIENT_BACKOFF_MS ? 'transient' : null;
    }
    return now - failAt < UNSUPPORTED_BACKOFF_MS ? 'unsupported' : null;
}

export function readCacheFile(file: string): CacheFile | null {
    try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as CacheFile;
        if (typeof parsed.fetchedAt !== 'number') {
            return null;
        }
        const status = parsed.status;
        if (status !== null && (typeof status !== 'object' || typeof status.expiresAt !== 'number' || !Number.isFinite(status.expiresAt))) {
            return null;
        }
        return parsed;
    } catch {
        return null;
    }
}

// Runs in the detached child. Kept dependency-free: Node's global fetch only.
const FETCH_SCRIPT = `
const fs = require('fs');
const e = process.env;
// Windows refuses a rename onto a file another status line is reading, so
// retry briefly; a write that still fails is dropped, never counted as a
// relay failure.
const write = (file, text) => {
  const tmp = file + '.' + process.pid;
  try { fs.writeFileSync(tmp, text); } catch { return; }
  for (let i = 0; i < 5; i++) {
    try { fs.renameSync(tmp, file); return; } catch { const until = Date.now() + 40; while (Date.now() < until) {} }
  }
  try { fs.unlinkSync(tmp); } catch {}
};
const fail = (kind) => write(e.CCSL_FAIL, kind);
(async () => {
  let res, text;
  try {
    res = await fetch(e.CCSL_URL, { headers: { Authorization: 'Bearer ' + e.CCSL_TOKEN, Accept: 'application/json' }, signal: AbortSignal.timeout(${FETCH_TIMEOUT_MS}) });
    text = await res.text();
  } catch { res = null; }
  if (!res) {
    fail('transient');
  } else {
    let body = null; try { body = JSON.parse(text); } catch {}
    if (res.status === 200 && body && typeof body.session_id === 'string' && typeof body.ttl_seconds === 'number') {
      const at = body.expires_at ? Date.parse(body.expires_at) : NaN;
      const status = Number.isFinite(at) ? { expiresAt: at / 1000, ttlSeconds: body.ttl_seconds, refreshedBy: String(body.refreshed_by || '') } : null;
      write(e.CCSL_OUT, JSON.stringify({ fetchedAt: Date.now(), status }));
    } else if ((res.status === 404 && /Session not found/.test(text)) || (res.status === 400 && body)) {
      write(e.CCSL_OUT, JSON.stringify({ fetchedAt: Date.now(), status: null }));
    } else { fail(res.status >= 500 || res.status === 429 ? 'transient' : 'unsupported'); }
  }
  try { fs.unlinkSync(e.CCSL_LOCK); } catch {}
})();
`;

function startRefresh(endpoint: Endpoint, sessionId: string, paths: ReturnType<typeof cachePaths>): void {
    const lockAt = mtimeMs(paths.lock);
    if (lockAt !== null && Date.now() - lockAt < LOCK_MS) {
        return;
    }
    try {
        fs.mkdirSync(path.dirname(paths.lock), { recursive: true });
        fs.writeFileSync(paths.lock, String(process.pid));
        const url = `${endpoint.origin}${RESOURCE_PATH}?session_id=${encodeURIComponent(sessionId)}`;
        const child = spawn(process.execPath, ['-e', FETCH_SCRIPT], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            // The key travels in the child's env, never on its command line.
            env: { ...process.env, CCSL_URL: url, CCSL_TOKEN: endpoint.token, CCSL_OUT: paths.data, CCSL_FAIL: paths.fail, CCSL_LOCK: paths.lock }
        });
        child.on('error', () => undefined);
        child.unref();
    } catch {
        // A failed spawn only means no remote data this round.
    }
}

/**
 * The relay's view of this session's cache, or null when unknown. Never blocks:
 * a stale or missing answer schedules a background refresh and returns what is
 * cached (the expiry is absolute, so a few seconds of staleness is harmless).
 */
export function getRemoteCacheStatus(sessionId: string | undefined, now = Date.now()): RemoteCacheStatus | null {
    // CCSTATUSLINE_REMOTE_CACHE=off disables it; test runs stay offline unless
    // they opt in explicitly.
    const toggle = process.env.CCSTATUSLINE_REMOTE_CACHE;
    if (!sessionId || toggle === 'off' || (process.env.NODE_ENV === 'test' && toggle !== 'on')) {
        return null;
    }
    const endpoint = resolveEndpoint();
    if (!endpoint) {
        return null;
    }
    const paths = cachePaths(endpoint, sessionId);
    // An unsupported relay shows nothing; a transient failure only delays the
    // next fetch and keeps showing the last good answer.
    const backoff = activeBackoff(paths.fail, now);
    if (backoff === 'unsupported') {
        return null;
    }
    const cached = readCacheFile(paths.data);
    if (backoff === null && (!cached || now - cached.fetchedAt >= FRESH_MS)) {
        startRefresh(endpoint, sessionId, paths);
    }
    if (!cached || now - cached.fetchedAt >= MAX_AGE_MS) {
        return null;
    }
    return cached.status;
}
