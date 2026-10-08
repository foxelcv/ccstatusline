import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import type { RenderContext } from '../../types';
import { DEFAULT_SETTINGS } from '../../types/Settings';
import type { WidgetItem } from '../../types/Widget';
import { CacheMissesWidget } from '../CacheMisses';

const item = (extra: Partial<WidgetItem> = {}): WidgetItem => ({ id: 'cache-misses', type: 'cache-misses', ...extra });

// Shape of a real session where /model switched Haiku -> Sonnet: Claude Code
// reported the miss at the request start, the transcript row lands ~10s later.
const MISS_AT = 1791470126;
const iso = (offsetSeconds: number): string => new Date((MISS_AT + offsetSeconds) * 1000).toISOString();
// Rows default to a rewrite-shaped request (what a real miss looks like).
const row = (offsetSeconds: number, model: string, extra: Record<string, unknown> = {}, usage = { cache_read_input_tokens: 0, cache_creation_input_tokens: 201983 }): string => JSON.stringify({
    type: 'assistant',
    timestamp: iso(offsetSeconds),
    message: { id: `msg-${model}-${offsetSeconds}`, model, usage },
    ...extra
});
const readHeavy = { cache_read_input_tokens: 201983, cache_creation_input_tokens: 7698 };

describe('CacheMisses widget', () => {
    let tmpDir: string;
    let counter = 0;

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccstatusline-cache-misses-'));
    });

    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const context = (promptCache: Record<string, unknown> | undefined, lines?: string[]): RenderContext => {
        const data: Record<string, unknown> = {};
        if (promptCache) {
            data.prompt_cache = promptCache;
        }
        if (lines) {
            const file = path.join(tmpDir, `t-${++counter}.jsonl`);
            fs.writeFileSync(file, lines.join('\n'), 'utf8');
            data.transcript_path = file;
        }
        return { data };
    };
    const missed = (cause: unknown, misses = 1) => ({ caching_observed: true, misses, last_miss_at: MISS_AT, last_miss_cause: cause });

    it('renders a labeled or raw preview', () => {
        const widget = new CacheMissesWidget();
        expect(widget.render(item(), { isPreview: true }, DEFAULT_SETTINGS)).toBe('Miss: 1 (model)');
        expect(widget.render(item({ rawValue: true }), { isPreview: true }, DEFAULT_SETTINGS)).toBe('1 (model)');
    });

    it('renders n/a without prompt_cache, or hides when empty is hidden', () => {
        const widget = new CacheMissesWidget();
        expect(widget.render(item(), context(undefined), DEFAULT_SETTINGS)).toBe('Miss: n/a');
        expect(widget.render(item({ metadata: { hide: 'empty' } }), context(undefined), DEFAULT_SETTINGS)).toBeNull();
        expect(widget.render(item(), context({ caching_observed: false, misses: 3 }), DEFAULT_SETTINGS)).toBe('Miss: n/a');
    });

    it('renders zero misses, or hides them when zero is hidden', () => {
        const widget = new CacheMissesWidget();
        const clean = context({ caching_observed: true, misses: 0, last_miss_cause: null });
        expect(widget.render(item(), clean, DEFAULT_SETTINGS)).toBe('Miss: 0');
        expect(widget.render(item({ metadata: { hide: 'zero' } }), clean, DEFAULT_SETTINGS)).toBeNull();
    });

    it('shows the cause Claude Code reported', () => {
        const widget = new CacheMissesWidget();
        expect(widget.render(item(), context(missed({ causes: ['tools_changed'], tools_added: 2 }, 2)), DEFAULT_SETTINGS)).toBe('Miss: 2 (tools)');
        expect(widget.render(item(), context(missed({ causes: ['ttl_expired_1h'] })), DEFAULT_SETTINGS)).toBe('Miss: 1 (ttl 1h)');
        expect(widget.render(item(), context(missed({ causes: ['system_prompt_changed', 'tools_changed'] })), DEFAULT_SETTINGS)).toBe('Miss: 1 (system+tools)');
        expect(widget.render(item(), context(missed({ causes: ['brand_new_cause'] })), DEFAULT_SETTINGS)).toBe('Miss: 1 (brand_new_cause)');
    });

    it('names a model switch when Claude Code reports no cause and the transcript shows one', () => {
        const widget = new CacheMissesWidget();
        const lines = [
            row(-133, 'claude-haiku-5-5'),
            row(-119, 'claude-haiku-5-5'),
            row(10, 'claude-sonnet-5-5'),
            row(30, 'claude-sonnet-5-5')
        ];
        expect(widget.render(item(), context(missed(null), lines), DEFAULT_SETTINGS)).toBe('Miss: 1 (model)');
    });

    it('ignores subagent and API-error rows when looking for a model switch', () => {
        const widget = new CacheMissesWidget();
        const lines = [
            row(-120, 'claude-haiku-5-5'),
            row(-60, 'claude-opus-5-5', { isSidechain: true }),
            row(-30, 'claude-sonnet-5-5', { isApiErrorMessage: true }),
            row(10, 'claude-haiku-5-5')
        ];
        expect(widget.render(item(), context(missed(null), lines), DEFAULT_SETTINGS)).toBe('Miss: 1');
    });

    it('does not blame a model switch on a later, cache-reading turn when the missed request left no row', () => {
        const widget = new CacheMissesWidget();
        // The request that missed produced no assistant row (e.g. it errored);
        // the next row is an ordinary read-heavy turn and must not be taken as the miss.
        const lines = [
            row(-60, 'claude-haiku-5-5', {}, readHeavy),
            row(40, 'claude-sonnet-5-5', {}, readHeavy)
        ];
        expect(widget.render(item(), context(missed(null), lines), DEFAULT_SETTINGS)).toBe('Miss: 1');
    });

    it('leaves the cause out when it cannot be identified', () => {
        const widget = new CacheMissesWidget();
        const sameModel = [row(-60, 'claude-haiku-5-5'), row(10, 'claude-haiku-5-5')];
        expect(widget.render(item(), context(missed(null), sameModel), DEFAULT_SETTINGS)).toBe('Miss: 1');
        expect(widget.render(item(), context(missed(null)), DEFAULT_SETTINGS)).toBe('Miss: 1');
    });

    it('declares its hideable states', () => {
        const widget = new CacheMissesWidget();
        expect(widget.getHideableStates().map(state => state.key)).toEqual(['empty', 'zero']);
        expect(widget.getDisplayName()).toBe('Cache Misses');
        expect(widget.getCategory()).toBe('Cache');
    });
});
