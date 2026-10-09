import chalk from 'chalk';
import {
    describe,
    expect,
    it
} from 'vitest';

import type { RenderContext } from '../../types';
import { DEFAULT_SETTINGS } from '../../types/Settings';
import type { WidgetItem } from '../../types/Widget';
import { updateColorMap } from '../../utils/colors';
import { CacheRecacheWidget } from '../CacheRecache';

const item = (extra: Partial<WidgetItem> = {}): WidgetItem => ({ id: 'cache-recache', type: 'cache-recache', ...extra });
const context = (promptCache?: Record<string, unknown>): RenderContext => ({ data: promptCache ? { prompt_cache: promptCache } : {} });
const warm = context({ caching_observed: true, warm: true, recache_tokens_if_cold: 109044 });
const cold = context({ caching_observed: true, warm: false, recache_tokens_if_cold: 109044 });

describe('CacheRecache widget', () => {
    it('renders a labeled or raw preview', () => {
        const widget = new CacheRecacheWidget();
        expect(widget.render(item(), { isPreview: true }, DEFAULT_SETTINGS)).toBe('Recache: 109.0k');
        expect(widget.render(item({ rawValue: true }), { isPreview: true }, DEFAULT_SETTINGS)).toBe('109.0k');
    });

    it('shows what the next request would re-cache while the cache is warm', () => {
        const widget = new CacheRecacheWidget();
        expect(widget.render(item(), warm, DEFAULT_SETTINGS)).toBe('Recache: 109.0k');
    });

    it('flags the cost with the cold glyph once the cache has gone cold', () => {
        const widget = new CacheRecacheWidget();
        expect(widget.render(item(), cold, DEFAULT_SETTINGS)).toBe('Recache: ❄️ 109.0k');
        expect(widget.render(item({ metadata: { symbolCold: '!' } }), cold, DEFAULT_SETTINGS)).toBe('Recache: ! 109.0k');
    });

    it('turns into a bold white-on-red block when cold with the alert enabled', () => {
        const widget = new CacheRecacheWidget();
        const alerting = item({ metadata: { coldAlert: 'true' } });
        const ansi16 = { ...DEFAULT_SETTINGS, colorLevel: 1 as const };
        const originalLevel = chalk.level;
        chalk.level = 1;
        updateColorMap();
        try {
            expect(widget.preservesRenderedColors(item())).toBe(false);
            expect(widget.preservesRenderedColors(alerting)).toBe(true);
            expect(widget.render(alerting, cold, ansi16)).toBe('\x1b[1m\x1b[41m\x1b[97mRecache: ❄️ 109.0k\x1b[39m\x1b[49m\x1b[22m');
            expect(widget.render(alerting, warm, ansi16)).toBe('\x1b[35mRecache: 109.0k\x1b[39m');
        } finally {
            chalk.level = originalLevel;
            updateColorMap();
        }
    });

    it('can stay hidden until the cache goes cold', () => {
        const widget = new CacheRecacheWidget();
        const onlyCold = item({ metadata: { hide: 'warm' } });
        expect(widget.render(onlyCold, warm, DEFAULT_SETTINGS)).toBeNull();
        expect(widget.render(onlyCold, cold, DEFAULT_SETTINGS)).toBe('Recache: ❄️ 109.0k');
    });

    it('renders n/a without data, including right after a compaction', () => {
        const widget = new CacheRecacheWidget();
        const afterCompact = context({ caching_observed: true, warm: true, recache_tokens_if_cold: null });
        expect(widget.render(item(), context(), DEFAULT_SETTINGS)).toBe('Recache: n/a');
        expect(widget.render(item(), afterCompact, DEFAULT_SETTINGS)).toBe('Recache: n/a');
        expect(widget.render(item({ metadata: { hide: 'empty' } }), afterCompact, DEFAULT_SETTINGS)).toBeNull();
    });

    it('respects the token number format', () => {
        const widget = new CacheRecacheWidget();
        expect(widget.render(item({ numberFormat: { style: 'compact' } }), warm, DEFAULT_SETTINGS)).toBe('Recache: 109k');
    });

    describe('with the cost display', () => {
        const priced = (warmState: boolean, extra: Record<string, unknown> = {}): RenderContext => ({
            data: {
                model: { id: 'claude-opus-5-5' },
                prompt_cache: { caching_observed: true, warm: warmState, ttl: '1h', recache_tokens_if_cold: 503683, ...extra }
            }
        });
        const costItem = (metadata: Record<string, string> = {}) => item({ metadata: { cost: 'true', ...metadata } });

        it('shows the warm price of the next message with the cold price beside it', () => {
            const widget = new CacheRecacheWidget();
            expect(widget.render(costItem(), priced(true), DEFAULT_SETTINGS)).toBe('Recache: ≈$0.10 (❄️ $4.03)');
            expect(widget.render(costItem({ symbolCold: '' }), priced(true), DEFAULT_SETTINGS)).toBe('Recache: ≈$0.10 (cold $4.03)');
        });

        it('shows only the rewrite price once the cache is cold', () => {
            const widget = new CacheRecacheWidget();
            expect(widget.render(costItem(), priced(false), DEFAULT_SETTINGS)).toBe('Recache: ❄️ ≈$4.03');
        });

        it('prices the rewrite at the TTL Claude Code reports', () => {
            const widget = new CacheRecacheWidget();
            expect(widget.render(costItem(), priced(false, { ttl: '5m' }), DEFAULT_SETTINGS)).toBe('Recache: ❄️ ≈$2.52');
        });

        it('falls back to tokens for a model without a price', () => {
            const widget = new CacheRecacheWidget();
            const unknown: RenderContext = { data: { model: { id: 'gpt-6' }, prompt_cache: { caching_observed: true, warm: false, recache_tokens_if_cold: 109044 } } };
            expect(widget.render(costItem(), unknown, DEFAULT_SETTINGS)).toBe('Recache: ❄️ 109.0k');
        });

        it('keeps n/a and the hide rules', () => {
            const widget = new CacheRecacheWidget();
            expect(widget.render(costItem(), priced(true, { recache_tokens_if_cold: null }), DEFAULT_SETTINGS)).toBe('Recache: n/a');
            expect(widget.render(costItem({ hide: 'warm' }), priced(true), DEFAULT_SETTINGS)).toBeNull();
        });

        it('renders a priced preview', () => {
            const widget = new CacheRecacheWidget();
            expect(widget.render(costItem(), { isPreview: true }, DEFAULT_SETTINGS)).toBe('Recache: ≈$0.10 (❄️ $4.03)');
        });
    });

    it('declares its hideable states', () => {
        const widget = new CacheRecacheWidget();
        expect(widget.getHideableStates().map(state => state.key)).toEqual(['empty', 'warm']);
        expect(widget.getCategory()).toBe('Cache');
    });
});
