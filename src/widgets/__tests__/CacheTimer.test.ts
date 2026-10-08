import chalk from 'chalk';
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
import { updateColorMap } from '../../utils/colors';
import { CacheTimerWidget } from '../CacheTimer';

const item = (extra: Partial<WidgetItem> = {}): WidgetItem => ({ id: 'cache-timer', type: 'cache-timer', ...extra });
const hidden: Partial<WidgetItem> = { metadata: { hide: 'empty' } };

const isoAgo = (seconds: number): string => new Date(Date.now() - seconds * 1000).toISOString();
const assistant = (seconds: number): string => JSON.stringify({ type: 'assistant', timestamp: isoAgo(seconds) });
const pendingUser = JSON.stringify({ type: 'user' });
const sidechain = (type: string, seconds: number): string => JSON.stringify({ type, timestamp: isoAgo(seconds), isSidechain: true });
const apiError = (seconds: number): string => JSON.stringify({ type: 'assistant', timestamp: isoAgo(seconds), isApiErrorMessage: true });
const assistantUsage = (seconds: number, usage: object): string => JSON.stringify({ type: 'assistant', timestamp: isoAgo(seconds), message: { usage } });
const noCacheUsage = { cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

describe('CacheTimer widget', () => {
    let tmpDir: string;
    let fileCounter = 0;

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccstatusline-cache-timer-'));
    });

    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const transcriptContext = (lines: string[]): RenderContext => {
        const file = path.join(tmpDir, `transcript-${++fileCounter}.jsonl`);
        fs.writeFileSync(file, lines.join('\n'), 'utf8');
        return { data: { transcript_path: file } };
    };

    it('renders the preview as a labeled or raw sample', () => {
        const widget = new CacheTimerWidget();
        expect(widget.render(item(), { isPreview: true }, DEFAULT_SETTINGS)).toBe('Cache: 🟢 4:52');
        expect(widget.render(item({ rawValue: true }), { isPreview: true }, DEFAULT_SETTINGS)).toBe('🟢 4:52');
    });

    it('renders n/a when no transcript is available by default', () => {
        const widget = new CacheTimerWidget();
        expect(widget.render(item(), {}, DEFAULT_SETTINGS)).toBe('Cache: n/a');
        expect(widget.render(item({ rawValue: true }), {}, DEFAULT_SETTINGS)).toBe('n/a');
    });

    it('hides the widget when there is no data and hide-when-empty is enabled', () => {
        const widget = new CacheTimerWidget();
        expect(widget.render(item(hidden), {}, DEFAULT_SETTINGS)).toBeNull();
        expect(widget.render(item(hidden), transcriptContext([]), DEFAULT_SETTINGS)).toBeNull();
    });

    it('renders n/a for an empty transcript by default', () => {
        const widget = new CacheTimerWidget();
        expect(widget.render(item(), transcriptContext([]), DEFAULT_SETTINGS)).toBe('Cache: n/a');
    });

    it('shows HOT while a turn is in flight, regardless of hide-when-empty', () => {
        const widget = new CacheTimerWidget();
        const context = transcriptContext([assistant(60), pendingUser]);
        expect(widget.render(item(), context, DEFAULT_SETTINGS)).toBe('Cache: 🔥 HOT');
        expect(widget.render(item(hidden), context, DEFAULT_SETTINGS)).toBe('Cache: 🔥 HOT');
    });

    const buckets = [
        { label: 'fresh', elapsed: 10, icon: '🟢' },
        { label: 'draining', elapsed: 180, icon: '🟡' },
        { label: 'almost cold', elapsed: 260, icon: '🔴' }
    ];
    for (const { label, elapsed, icon } of buckets) {
        it(`renders the ${label} countdown with the ${icon} icon`, () => {
            const widget = new CacheTimerWidget();
            const out = widget.render(item(), transcriptContext([assistant(elapsed)]), DEFAULT_SETTINGS);
            expect(out).toMatch(new RegExp(`^Cache: ${icon} \\d+:\\d{2}$`));
        });
    }

    it('renders COLD once the TTL has elapsed', () => {
        const widget = new CacheTimerWidget();
        expect(widget.render(item(), transcriptContext([assistant(400)]), DEFAULT_SETTINGS)).toBe('Cache: ❄️ COLD');
    });

    it('renders a raw countdown without the label', () => {
        const widget = new CacheTimerWidget();
        const out = widget.render(item({ rawValue: true }), transcriptContext([assistant(10)]), DEFAULT_SETTINGS);
        expect(out).toMatch(/^🟢 \d+:\d{2}$/);
    });

    it('ignores sidechain rows when deriving the cache state', () => {
        const widget = new CacheTimerWidget();
        // A trailing sidechain user row must not report HOT...
        expect(widget.render(item(), transcriptContext([assistant(400), sidechain('user', 5)]), DEFAULT_SETTINGS)).toBe('Cache: ❄️ COLD');
        // ...and a trailing sidechain assistant row must not restart the countdown.
        expect(widget.render(item(), transcriptContext([assistant(400), sidechain('assistant', 5)]), DEFAULT_SETTINGS)).toBe('Cache: ❄️ COLD');
    });

    it('ignores synthetic API-error rows when deriving the cache state', () => {
        const widget = new CacheTimerWidget();
        // A failed request refreshes nothing, so the prior event still drives the countdown...
        expect(widget.render(item(), transcriptContext([assistant(400), apiError(5)]), DEFAULT_SETTINGS)).toBe('Cache: ❄️ COLD');
        // ...and with no prior main-chain row there is no cache event to report.
        expect(widget.render(item(), transcriptContext([apiError(5)]), DEFAULT_SETTINGS)).toBe('Cache: n/a');
    });

    it('skips assistant rows whose request had no cache activity', () => {
        const widget = new CacheTimerWidget();
        // The prior row that actually touched the cache still drives the countdown...
        const cached = assistantUsage(400, { cache_read_input_tokens: 100, cache_creation_input_tokens: 0 });
        expect(widget.render(item(), transcriptContext([cached, assistantUsage(10, noCacheUsage)]), DEFAULT_SETTINGS)).toBe('Cache: ❄️ COLD');
        // ...and when caching never happened at all there is nothing to count down.
        expect(widget.render(item(), transcriptContext([assistantUsage(10, noCacheUsage)]), DEFAULT_SETTINGS)).toBe('Cache: n/a');
    });

    it('does not report HOT for a finished turn whose response had no cache activity', () => {
        const widget = new CacheTimerWidget();
        // The user row that started the turn precedes the zero-cache response,
        // as in a real transcript; the finished turn must not read as in-flight.
        expect(widget.render(item(), transcriptContext([pendingUser, assistantUsage(10, noCacheUsage)]), DEFAULT_SETTINGS)).toBe('Cache: n/a');
        // An older cache event still drives the countdown instead.
        const cached = assistantUsage(400, { cache_read_input_tokens: 100, cache_creation_input_tokens: 0 });
        expect(widget.render(item(), transcriptContext([cached, pendingUser, assistantUsage(10, noCacheUsage)]), DEFAULT_SETTINGS)).toBe('Cache: ❄️ COLD');
    });

    it('does not report HOT for a turn that ended in an API error', () => {
        const widget = new CacheTimerWidget();
        expect(widget.render(item(), transcriptContext([pendingUser, apiError(5)]), DEFAULT_SETTINGS)).toBe('Cache: n/a');
        expect(widget.render(item(), transcriptContext([assistant(400), pendingUser, apiError(5)]), DEFAULT_SETTINGS)).toBe('Cache: ❄️ COLD');
    });

    it('starts the countdown from rows with cache reads or cache writes', () => {
        const widget = new CacheTimerWidget();
        expect(widget.render(item(), transcriptContext([assistantUsage(10, { cache_read_input_tokens: 1234 })]), DEFAULT_SETTINGS)).toMatch(/^Cache: 🟢 \d+:\d{2}$/);
        expect(widget.render(item(), transcriptContext([assistantUsage(10, { cache_creation_input_tokens: 55 })]), DEFAULT_SETTINGS)).toMatch(/^Cache: 🟢 \d+:\d{2}$/);
    });

    it('finds the trailing record even when it exceeds the initial 32 KiB tail read', () => {
        const widget = new CacheTimerWidget();
        // A pending user row bigger than the initial tail (e.g. a pasted prompt
        // or large tool result) must still report HOT...
        const bigUser = JSON.stringify({ type: 'user', content: 'x'.repeat(64 * 1024) });
        expect(widget.render(item(), transcriptContext([assistant(400), bigUser]), DEFAULT_SETTINGS)).toBe('Cache: 🔥 HOT');
        // ...and an oversized trailing assistant row must still drive the countdown.
        const bigAssistant = JSON.stringify({ type: 'assistant', timestamp: isoAgo(10), content: 'x'.repeat(64 * 1024) });
        expect(widget.render(item(), transcriptContext([bigAssistant]), DEFAULT_SETTINGS)).toMatch(/^Cache: 🟢 \d+:\d{2}$/);
    });

    it('finds a valid trailing record larger than 1 MiB', () => {
        const widget = new CacheTimerWidget();
        const huge = JSON.stringify({ type: 'assistant', timestamp: isoAgo(10), message: { usage: { cache_read_input_tokens: 42 } }, content: 'x'.repeat(2 * 1024 * 1024) });
        expect(widget.render(item(), transcriptContext([huge]), DEFAULT_SETTINGS)).toMatch(/^Cache: 🟢 \d+:\d{2}$/);
    });

    it('renders n/a after scanning a file with no parseable records', () => {
        const widget = new CacheTimerWidget();
        expect(widget.render(item(), transcriptContext(['x'.repeat(2 * 1024 * 1024)]), DEFAULT_SETTINGS)).toBe('Cache: n/a');
    });

    it('treats a malformed assistant timestamp as no data instead of rendering NaN', () => {
        const widget = new CacheTimerWidget();
        const context = transcriptContext([JSON.stringify({ type: 'assistant', timestamp: 'not-a-date' })]);
        expect(widget.render(item(), context, DEFAULT_SETTINGS)).toBe('Cache: n/a');
        expect(widget.render(item(hidden), context, DEFAULT_SETTINGS)).toBeNull();
    });

    it('declares the empty hideable state and leaves h to the shared checklist', () => {
        const widget = new CacheTimerWidget();
        expect(widget.getCustomKeybinds()).toEqual([
            { key: 't', label: '(t)tl', action: 'toggle-ttl' },
            { key: 'g', label: '(g)lyph', action: 'edit-symbol-override' }
        ]);
        expect(widget.getHideableStates().map(state => state.key)).toEqual(['empty']);
        expect(widget.handleEditorAction('unknown', item())).toBeNull();
    });

    it('leaves the editor unannotated at default settings', () => {
        const widget = new CacheTimerWidget();
        expect(widget.getEditorDisplay(item()).displayText).toBe('Cache Timer');
        expect(widget.getEditorDisplay(item()).modifierText).toBeUndefined();
        expect(widget.getEditorDisplay(item(hidden)).modifierText).toBeUndefined();
    });

    it('renders custom state glyphs from metadata overrides', () => {
        const widget = new CacheTimerWidget();
        expect(widget.render(item({ metadata: { symbolCold: 'X' } }), transcriptContext([assistant(400)]), DEFAULT_SETTINGS)).toBe('Cache: X COLD');
        expect(widget.render(item({ metadata: { symbolFresh: '*' } }), transcriptContext([assistant(10)]), DEFAULT_SETTINGS)).toMatch(/^Cache: \* \d+:\d{2}$/);
        expect(widget.render(item({ metadata: { symbolHot: '>' } }), transcriptContext([assistant(60), pendingUser]), DEFAULT_SETTINGS)).toBe('Cache: > HOT');
    });

    it('drops the glyph and its space when an override is blanked', () => {
        const widget = new CacheTimerWidget();
        expect(widget.render(item({ metadata: { symbolFresh: '' } }), transcriptContext([assistant(10)]), DEFAULT_SETTINGS)).toMatch(/^Cache: \d+:\d{2}$/);
    });

    it('reflects a custom fresh glyph in the preview', () => {
        const widget = new CacheTimerWidget();
        expect(widget.render(item({ metadata: { symbolFresh: '#' } }), { isPreview: true }, DEFAULT_SETTINGS)).toBe('Cache: # 4:52');
    });

    it('extends the countdown window when the TTL is set to 1 hour', () => {
        const widget = new CacheTimerWidget();
        // 600s in is COLD at the default 5-minute TTL...
        expect(widget.render(item(), transcriptContext([assistant(600)]), DEFAULT_SETTINGS)).toBe('Cache: ❄️ COLD');
        // ...but still fresh under a 1-hour TTL.
        expect(widget.render(item({ metadata: { ttlSeconds: '3600' } }), transcriptContext([assistant(600)]), DEFAULT_SETTINGS)).toMatch(/^Cache: 🟢 \d+:\d{2}$/);
    });

    it('falls back to the default TTL for a malformed value', () => {
        const widget = new CacheTimerWidget();
        expect(widget.render(item({ metadata: { ttlSeconds: 'abc' } }), transcriptContext([assistant(600)]), DEFAULT_SETTINGS)).toBe('Cache: ❄️ COLD');
    });

    it('cycles the TTL between 5m and 1h via the keybind', () => {
        const widget = new CacheTimerWidget();
        const toOneHour = widget.handleEditorAction('toggle-ttl', item());
        expect(toOneHour?.metadata?.ttlSeconds).toBe('3600');
        const backToDefault = widget.handleEditorAction('toggle-ttl', toOneHour ?? item());
        expect(backToDefault?.metadata?.ttlSeconds).toBeUndefined();
    });

    it('annotates the editor with a non-default TTL', () => {
        const widget = new CacheTimerWidget();
        expect(widget.getEditorDisplay(item({ metadata: { ttlSeconds: '3600' } })).modifierText).toBe('(ttl 1h)');
        expect(widget.getEditorDisplay(item({ metadata: { ttlSeconds: '3600', hide: 'empty' } })).modifierText).toBe('(ttl 1h)');
    });

    describe('with Claude Code reported prompt_cache', () => {
        const inSeconds = (seconds: number): number => Date.now() / 1000 + seconds;
        const reported = (promptCache: Record<string, unknown>, lines?: string[]): RenderContext => {
            const base = lines ? transcriptContext(lines) : { data: {} };
            return { data: { ...base.data, prompt_cache: promptCache } };
        };

        it('counts down from the reported expiry even before a transcript exists', () => {
            const widget = new CacheTimerWidget();
            const context = reported({ warm: true, caching_observed: true, ttl: '1h', expires_at: inSeconds(2400) });
            expect(widget.render(item(), context, DEFAULT_SETTINGS)).toMatch(/^Cache: 🟢 (39|40):\d{2}$/);
        });

        it('scales the state glyph to the reported TTL instead of the 5-minute default', () => {
            const widget = new CacheTimerWidget();
            const oneHour = (expiresIn: number) => reported({ warm: true, caching_observed: true, ttl: '1h', expires_at: inSeconds(expiresIn) });
            expect(widget.render(item(), oneHour(1200), DEFAULT_SETTINGS)).toMatch(/^Cache: 🟡 \d+:\d{2}$/);
            expect(widget.render(item(), oneHour(300), DEFAULT_SETTINGS)).toMatch(/^Cache: 🔴 \d+:\d{2}$/);
        });

        it('lets the reported TTL win over a configured TTL', () => {
            const widget = new CacheTimerWidget();
            const context = reported({ warm: true, caching_observed: true, ttl: '1h', expires_at: inSeconds(1200) });
            expect(widget.render(item({ metadata: { ttlSeconds: '300' } }), context, DEFAULT_SETTINGS)).toMatch(/^Cache: 🟡 \d+:\d{2}$/);
        });

        it('reports COLD when Claude Code says the cache is not warm, even without an expiry', () => {
            const widget = new CacheTimerWidget();
            const context = reported({ warm: false, caching_observed: true, ttl: '1h', expires_at: null }, [assistant(10)]);
            expect(widget.render(item(), context, DEFAULT_SETTINGS)).toBe('Cache: ❄️ COLD');
        });

        it('uses the reported TTL for the transcript fallback when no expiry is reported', () => {
            const widget = new CacheTimerWidget();
            const context = reported({ caching_observed: true, ttl: '1h' }, [assistant(600)]);
            expect(widget.render(item(), context, DEFAULT_SETTINGS)).toMatch(/^Cache: 🟢 \d+:\d{2}$/);
        });

        it('treats caching_observed=false as no signal and keeps the transcript logic', () => {
            const widget = new CacheTimerWidget();
            const context = reported({ caching_observed: false, expires_at: inSeconds(1000) }, [assistant(400)]);
            expect(widget.render(item(), context, DEFAULT_SETTINGS)).toBe('Cache: ❄️ COLD');
        });

        it('honours configurable fresh and urgent thresholds', () => {
            const widget = new CacheTimerWidget();
            const context = reported({ warm: true, caching_observed: true, ttl: '1h', expires_at: inSeconds(2400) });
            // ~67% left: fresh by default, draining once "fresh" requires 80%.
            expect(widget.render(item({ metadata: { freshPercent: '80' } }), context, DEFAULT_SETTINGS)).toMatch(/^Cache: 🟡 \d+:\d{2}$/);
            // ~33% left: draining by default, urgent once "urgent" starts at 40%.
            const third = reported({ warm: true, caching_observed: true, ttl: '1h', expires_at: inSeconds(1200) });
            expect(widget.render(item({ metadata: { urgentPercent: '40' } }), third, DEFAULT_SETTINGS)).toMatch(/^Cache: 🔴 \d+:\d{2}$/);
        });

        it('honours a configurable safety margin', () => {
            const widget = new CacheTimerWidget();
            // 298s into a 5-minute TTL: inside the default 5s margin, outside a 0s margin.
            expect(widget.render(item(), transcriptContext([assistant(298)]), DEFAULT_SETTINGS)).toBe('Cache: ❄️ COLD');
            expect(widget.render(item({ metadata: { safetyMarginSeconds: '0' } }), transcriptContext([assistant(298)]), DEFAULT_SETTINGS)).toMatch(/^Cache: 🔴 0:0\d$/);
        });

        describe('with a segment bar', () => {
            const barred = item({ rawValue: true, metadata: { bar: '10' } });
            const at = (expiresIn: number) => reported({ warm: true, caching_observed: true, ttl: '1h', expires_at: inSeconds(expiresIn) });

            it('fills the bar with the share of the window still left', () => {
                const widget = new CacheTimerWidget();
                expect(widget.render(barred, at(2400), DEFAULT_SETTINGS)).toMatch(/^▰{7}▱{3} 🟢 (39|40):\d{2}$/);
                // A sliver left still shows one segment, so the bar empties only at COLD.
                expect(widget.render(barred, at(60), DEFAULT_SETTINGS)).toMatch(/^▰▱{9} 🔴 0:5\d$/);
            });

            it('shows an empty bar when cold and a full one while a turn is in flight', () => {
                const widget = new CacheTimerWidget();
                const cold = reported({ warm: false, caching_observed: true, ttl: '1h', expires_at: null });
                expect(widget.render(barred, cold, DEFAULT_SETTINGS)).toBe('▱▱▱▱▱▱▱▱▱▱ ❄️ COLD');
                expect(widget.render(barred, transcriptContext([assistant(30), pendingUser]), DEFAULT_SETTINGS)).toBe('▰▰▰▰▰▰▰▰▰▰ 🔥 HOT');
            });

            it('draws no bar without the setting or when there is no data', () => {
                const widget = new CacheTimerWidget();
                expect(widget.render(item({ rawValue: true }), at(2400), DEFAULT_SETTINGS)).toMatch(/^🟢 \d+:\d{2}$/);
                expect(widget.render(barred, {}, DEFAULT_SETTINGS)).toBe('n/a');
            });
        });

        describe('with the cold alert enabled', () => {
            const ansi16 = { ...DEFAULT_SETTINGS, colorLevel: 1 as const };
            const alerting = item({ metadata: { coldAlert: 'true' } });
            const originalLevel = chalk.level;
            beforeEach(() => {
                chalk.level = 1;
                updateColorMap();
            });
            afterEach(() => {
                chalk.level = originalLevel;
                updateColorMap();
            });

            it('owns its colors only when the alert is enabled', () => {
                const widget = new CacheTimerWidget();
                expect(widget.preservesRenderedColors(item())).toBe(false);
                expect(widget.preservesRenderedColors(alerting)).toBe(true);
            });

            it('renders a cold cache as a bold white-on-red block', () => {
                const widget = new CacheTimerWidget();
                const context = reported({ warm: false, caching_observed: true, ttl: '1h', expires_at: null });
                expect(widget.render(alerting, context, ansi16)).toBe('\x1b[1m\x1b[41m\x1b[97mCache: ❄️ COLD\x1b[39m\x1b[49m\x1b[22m');
            });

            it('pre-warns in the urgent band and keeps the widget color otherwise', () => {
                const widget = new CacheTimerWidget();
                const at = (expiresIn: number) => reported({ warm: true, caching_observed: true, ttl: '1h', expires_at: inSeconds(expiresIn) });
                expect(widget.render(alerting, at(300), ansi16)).toMatch(/^\x1b\[1m\x1b\[93mCache: 🔴 \d+:\d{2}\x1b\[39m\x1b\[22m$/);
                expect(widget.render(alerting, at(2400), ansi16)).toMatch(/^\x1b\[96mCache: 🟢 \d+:\d{2}\x1b\[39m$/);
            });

            it('also alerts when the transcript fallback runs out', () => {
                const widget = new CacheTimerWidget();
                expect(widget.render(alerting, transcriptContext([assistant(400)]), ansi16)).toBe('\x1b[1m\x1b[41m\x1b[97mCache: ❄️ COLD\x1b[39m\x1b[49m\x1b[22m');
            });
        });
    });
});
