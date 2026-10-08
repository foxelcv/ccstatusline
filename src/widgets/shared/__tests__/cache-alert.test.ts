import chalk from 'chalk';
import {
    afterAll,
    beforeAll,
    describe,
    expect,
    it
} from 'vitest';

import { DEFAULT_SETTINGS } from '../../../types/Settings';
import type { WidgetItem } from '../../../types/Widget';
import { updateColorMap } from '../../../utils/colors';
import {
    isCacheAlertEnabled,
    styleCacheAlert
} from '../cache-alert';

const ansi16 = { ...DEFAULT_SETTINGS, colorLevel: 1 as const };
const item = (extra: Partial<WidgetItem> = {}): WidgetItem => ({ id: 'cache-timer', type: 'cache-timer', ...extra });
const alerting = (metadata: Record<string, string> = {}, extra: Partial<WidgetItem> = {}): WidgetItem => item({ ...extra, metadata: { coldAlert: 'true', ...metadata } });

describe('cache alert styling', () => {
    const originalLevel = chalk.level;
    beforeAll(() => {
        chalk.level = 1;
        updateColorMap();
    });
    afterAll(() => {
        chalk.level = originalLevel;
        updateColorMap();
    });

    it('is opt-in per widget', () => {
        expect(isCacheAlertEnabled(item())).toBe(false);
        expect(isCacheAlertEnabled(alerting())).toBe(true);
    });

    it('turns a cold cache into a bold white-on-red block so it cannot blend in', () => {
        expect(styleCacheAlert('Cache: COLD', 'cold', alerting(), ansi16, 'brightCyan'))
            .toBe('\x1b[1m\x1b[41m\x1b[97mCache: COLD\x1b[39m\x1b[49m\x1b[22m');
    });

    it('pre-warns in bold bright yellow while the cache is about to expire', () => {
        expect(styleCacheAlert('Cache: 0:30', 'urgent', alerting(), ansi16, 'brightCyan'))
            .toBe('\x1b[1m\x1b[93mCache: 0:30\x1b[39m\x1b[22m');
    });

    it('keeps the configured widget color for every other state', () => {
        expect(styleCacheAlert('Cache: 42:00', 'normal', alerting({}, { color: 'green' }), ansi16, 'brightCyan'))
            .toBe('\x1b[32mCache: 42:00\x1b[39m');
        expect(styleCacheAlert('Cache: 42:00', 'normal', alerting(), ansi16, 'brightCyan'))
            .toBe('\x1b[96mCache: 42:00\x1b[39m');
    });

    it('lets each alert color be reconfigured', () => {
        const custom = alerting({ coldColor: 'black', coldBackground: 'bgYellow', urgentColor: 'red' });
        expect(styleCacheAlert('x', 'cold', custom, ansi16, 'brightCyan')).toBe('\x1b[1m\x1b[43m\x1b[30mx\x1b[39m\x1b[49m\x1b[22m');
        expect(styleCacheAlert('x', 'urgent', custom, ansi16, 'brightCyan')).toBe('\x1b[1m\x1b[31mx\x1b[39m\x1b[22m');
    });

    it('emits plain text when colors are disabled', () => {
        expect(styleCacheAlert('Cache: COLD', 'cold', alerting(), { ...DEFAULT_SETTINGS, colorLevel: 0 }, 'brightCyan')).toBe('Cache: COLD');
    });
});
