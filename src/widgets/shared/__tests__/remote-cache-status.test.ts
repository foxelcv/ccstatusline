import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
    describe,
    expect,
    it
} from 'vitest';

import {
    activeBackoff,
    cachePaths,
    readCacheFile,
    resolveEndpoint
} from '../remote-cache-status';

describe('resolveEndpoint', () => {
    it('uses the relay origin and auth token from the env', () => {
        expect(resolveEndpoint({ ANTHROPIC_BASE_URL: 'https://relay.example/api', ANTHROPIC_AUTH_TOKEN: 'k' }))
            .toEqual({ origin: 'https://relay.example', token: 'k' });
    });

    it('rejects non-http base urls', () => {
        expect(resolveEndpoint({ ANTHROPIC_BASE_URL: 'file:///x', ANTHROPIC_AUTH_TOKEN: 'k' })).toBeNull();
    });
});

describe('cachePaths', () => {
    it('separates relays, keys and sessions', () => {
        const a = cachePaths({ origin: 'https://a', token: 'k' }, 's1', '/d');
        expect(cachePaths({ origin: 'https://b', token: 'k' }, 's1', '/d').data).not.toBe(a.data);
        expect(cachePaths({ origin: 'https://a', token: 'k2' }, 's1', '/d').fail).not.toBe(a.fail);
        expect(cachePaths({ origin: 'https://a', token: 'k' }, 's2', '/d').data).not.toBe(a.data);
    });
});

describe('activeBackoff', () => {
    it('backs off one minute for transient and ten for unsupported', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccsl-rcs-'));
        const transient = path.join(dir, 't.fail');
        const unsupported = path.join(dir, 'u.fail');
        fs.writeFileSync(transient, 'transient');
        fs.writeFileSync(unsupported, 'unsupported');
        const now = Date.now();
        expect(activeBackoff(transient, now + 30_000)).toBe('transient');
        expect(activeBackoff(transient, now + 90_000)).toBeNull();
        expect(activeBackoff(unsupported, now + 90_000)).toBe('unsupported');
        expect(activeBackoff(unsupported, now + 11 * 60_000)).toBeNull();
        expect(activeBackoff(path.join(dir, 'none.fail'), now)).toBeNull();
    });
});

describe('readCacheFile', () => {
    const write = (value: string): string => {
        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ccsl-rcs-')), 'c.json');
        fs.writeFileSync(file, value);
        return file;
    };

    it('reads a status and a known-missing session', () => {
        const status = { expiresAt: 1700000000, ttlSeconds: 3600, refreshedBy: 'keepalive' };
        expect(readCacheFile(write(JSON.stringify({ fetchedAt: 1, status })))?.status).toEqual(status);
        expect(readCacheFile(write(JSON.stringify({ fetchedAt: 1, status: null })))?.status).toBeNull();
    });

    it('ignores malformed files', () => {
        expect(readCacheFile(write('nope'))).toBeNull();
        expect(readCacheFile(write(JSON.stringify({ fetchedAt: 1, status: { expiresAt: 'x' } })))).toBeNull();
        expect(readCacheFile(path.join(os.tmpdir(), 'ccsl-missing.json'))).toBeNull();
    });
});
