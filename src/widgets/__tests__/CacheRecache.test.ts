import {
    describe,
    expect,
    it
} from 'vitest';

import type { RenderContext } from '../../types';
import { DEFAULT_SETTINGS } from '../../types/Settings';
import type { WidgetItem } from '../../types/Widget';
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

    it('declares its hideable states', () => {
        const widget = new CacheRecacheWidget();
        expect(widget.getHideableStates().map(state => state.key)).toEqual(['empty', 'warm']);
        expect(widget.getCategory()).toBe('Cache');
    });
});
