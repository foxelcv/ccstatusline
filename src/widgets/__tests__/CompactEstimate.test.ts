import chalk from 'chalk';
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
import { updateColorMap } from '../../utils/colors';
import { CompactEstimateWidget } from '../CompactEstimate';

const item = (extra: Partial<WidgetItem> = {}): WidgetItem => ({ id: 'est', type: 'compact-estimate', ...extra });

function context(modelId: string, contextTokens: number, warm: boolean | null): RenderContext {
    return {
        data: {
            model: { id: modelId },
            context_window: {
                context_window_size: 1000000,
                current_usage: { input_tokens: contextTokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
            },
            ...(warm === null ? {} : { prompt_cache: { caching_observed: true, warm, ttl: '1h' } })
        }
    };
}

describe('CompactEstimateWidget', () => {
    const widget = new CompactEstimateWidget();

    it('shows the cache-read estimate with the rewrite cost as the worst case while warm', () => {
        // 175,793 x $0.20/M + 8,000 x $20/M = $0.20; rewrite at $5/M = $1.04
        expect(widget.render(item(), context('claude-opus-5-5', 175793, true), DEFAULT_SETTINGS)).toBe('Compact est: ≈$0.20 (≤$1.04)');
    });

    it('shows only the rewrite estimate when the cache is cold', () => {
        expect(widget.render(item({ rawValue: true }), context('claude-opus-5-5', 175793, false), DEFAULT_SETTINGS)).toBe('≈$1.04');
    });

    it('treats models whose compaction rewrites the cache as the rewrite case even when warm', () => {
        // Haiku 5.5 above 100k: 315,124 x $1/M + 8,000 x $2.5/M = $0.34
        expect(widget.render(item({ rawValue: true }), context('claude-haiku-5-5', 315124, true), DEFAULT_SETTINGS)).toBe('≈$0.34');
    });

    it('uses price overrides from settings', () => {
        const settings = { ...DEFAULT_SETTINGS, modelPricing: { 'claude-opus-5-5': { input: 1, write5m: 10, write1h: 10, read: 1, output: 0 } } };
        expect(widget.render(item({ rawValue: true }), context('claude-opus-5-5', 100000, false), settings)).toBe('≈$1.00');
    });

    it('reports n/a, or hides, when the model has no price or there is no context size', () => {
        expect(widget.render(item({ rawValue: true }), context('gpt-6', 100000, true), DEFAULT_SETTINGS)).toBe('n/a');
        expect(widget.render(item({ metadata: { hide: 'empty' } }), context('gpt-6', 100000, true), DEFAULT_SETTINGS)).toBeNull();
        expect(widget.render(item({ rawValue: true }), { data: { model: { id: 'claude-opus-5-5' } } }, DEFAULT_SETTINGS)).toBe('n/a');
    });

    it('honours a configured summary size', () => {
        // 100,000 x $0.20/M + 0 output = $0.02
        expect(widget.render(item({ rawValue: true, metadata: { outputTokens: '0' } }), context('claude-opus-5-5', 100000, true), DEFAULT_SETTINGS)).toBe('≈$0.02 (≤$0.50)');
    });

    describe('with the cold alert enabled', () => {
        const originalLevel = chalk.level;
        beforeEach(() => {
            chalk.level = 1;
            updateColorMap();
        });
        afterEach(() => {
            chalk.level = originalLevel;
            updateColorMap();
        });

        it('renders the cold-cache estimate as a white-on-red block', () => {
            const settings = { ...DEFAULT_SETTINGS, colorLevel: 1 as const };
            const alerting = item({ rawValue: true, metadata: { coldAlert: 'true' } });
            expect(widget.preservesRenderedColors(alerting)).toBe(true);
            expect(widget.render(alerting, context('claude-opus-5-5', 175793, false), settings)).toBe('\x1b[1m\x1b[41m\x1b[97m≈$1.04\x1b[39m\x1b[49m\x1b[22m');
        });
    });
});
