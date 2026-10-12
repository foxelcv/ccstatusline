import {
    describe,
    expect,
    it
} from 'vitest';

import type {
    RenderContext,
    WidgetItem
} from '../../types';
import { DEFAULT_SETTINGS } from '../../types/Settings';
import {
    SessionClockWidget,
    getActiveIdleGapMinutes
} from '../SessionClock';

function render(item: WidgetItem, context: RenderContext = {}): string | null {
    const widget = new SessionClockWidget();
    return widget.render(item, context, DEFAULT_SETTINGS);
}

describe('SessionClockWidget', () => {
    it('uses cost.total_duration_ms when available', () => {
        expect(render(
            { id: 'session-clock', type: 'session-clock' },
            { data: { cost: { total_duration_ms: 2 * 60 * 60 * 1000 + 15 * 60 * 1000 } } }
        )).toBe('Session: 2hr 15m');
    });

    it('supports raw value with cost.total_duration_ms', () => {
        expect(render(
            { id: 'session-clock', type: 'session-clock', rawValue: true },
            { data: { cost: { total_duration_ms: 30 * 1000 } } }
        )).toBe('<1m');
    });

    it('falls back to sessionDuration when status JSON duration is missing', () => {
        expect(render(
            { id: 'session-clock', type: 'session-clock' },
            { sessionDuration: '3hr 20m' }
        )).toBe('Session: 3hr 20m');
    });

    it('prefers the transcript active time over the wall clock in active mode', () => {
        const context: RenderContext = {
            data: { cost: { total_duration_ms: 265 * 60 * 60 * 1000 } },
            sessionDuration: '9hr 24m'
        };
        const active: WidgetItem = { id: 'session-clock', type: 'session-clock', metadata: { mode: 'active' } };

        expect(render(active, context)).toBe('Session: 9hr 24m');
        expect(render({ id: 'session-clock', type: 'session-clock' }, context)).toBe('Session: 265hr');
    });

    it('reads the idle gap for active mode from metadata, defaulting to 30 minutes', () => {
        expect(getActiveIdleGapMinutes({ id: 'c', type: 'session-clock' })).toBeNull();
        expect(getActiveIdleGapMinutes({ id: 'c', type: 'session-clock', metadata: { mode: 'active' } })).toBe(30);
        expect(getActiveIdleGapMinutes({ id: 'c', type: 'session-clock', metadata: { mode: 'active', idleMinutes: '10' } })).toBe(10);
        expect(getActiveIdleGapMinutes({ id: 'c', type: 'session-clock', metadata: { mode: 'active', idleMinutes: 'x' } })).toBe(30);
    });

    it('declares the zero hideable state', () => {
        expect(new SessionClockWidget().getHideableStates().map(state => state.key)).toEqual(['zero']);
    });

    it('hides sub-minute durations only when the zero hide state is enabled', () => {
        const context: RenderContext = { data: { cost: { total_duration_ms: 30 * 1000 } } };

        expect(render({ id: 'session-clock', type: 'session-clock' }, context)).toBe('Session: <1m');
        expect(render({
            id: 'session-clock',
            type: 'session-clock',
            metadata: { hide: 'zero' }
        }, context)).toBeNull();
        expect(render({
            id: 'session-clock',
            type: 'session-clock',
            metadata: { hide: 'zero' }
        }, { data: { cost: { total_duration_ms: 90 * 1000 } } })).toBe('Session: 1m');
    });

    it('hides the 0m fallback duration when the zero hide state is enabled', () => {
        expect(render({
            id: 'session-clock',
            type: 'session-clock',
            metadata: { hide: 'zero' }
        }, {})).toBeNull();
    });

    it('hides transcript-derived sub-minute durations when the zero hide state is enabled', () => {
        const context: RenderContext = { sessionDuration: '<1m' };

        expect(render({ id: 'session-clock', type: 'session-clock' }, context)).toBe('Session: <1m');
        expect(render({
            id: 'session-clock',
            type: 'session-clock',
            metadata: { hide: 'zero' }
        }, context)).toBeNull();
    });
});
