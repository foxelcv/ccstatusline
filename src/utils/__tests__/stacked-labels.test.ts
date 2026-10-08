import chalk from 'chalk';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import type { RenderContext } from '../../types/RenderContext';
import {
    DEFAULT_SETTINGS,
    type Settings
} from '../../types/Settings';
import type { WidgetItem } from '../../types/Widget';
import {
    getVisibleText,
    getVisibleWidth
} from '../ansi';
import { updateColorMap } from '../colors';
import {
    calculateMaxWidthsFromPreRendered,
    preRenderAllWidgets
} from '../renderer';
import {
    getStackedLabel,
    renderStackedLine
} from '../stacked-labels';

function createSettings(overrides: Partial<Settings> = {}): Settings {
    return {
        ...DEFAULT_SETTINGS,
        flexMode: 'full',
        stackedLabels: true,
        ...overrides,
        powerline: { ...DEFAULT_SETTINGS.powerline, ...(overrides.powerline ?? {}) }
    };
}

function renderRows(widgets: WidgetItem[], overrides: Partial<Settings> = {}): [string, string] {
    const settings = createSettings(overrides);
    const context: RenderContext = {
        isPreview: false,
        terminalWidth: 200,
        data: {
            model: { id: 'claude-opus-5-5', display_name: 'Opus 5.5' },
            cost: { total_cost_usd: 3.71 }
        }
    };
    const preRendered = preRenderAllWidgets([widgets], settings, context);
    const maxWidths = calculateMaxWidthsFromPreRendered(preRendered, settings);
    return renderStackedLine(widgets, settings, context, preRendered[0] ?? [], maxWidths);
}

// Column boundaries of a rendered row: the visible text split at the separator.
function columns(row: string): string[] {
    return getVisibleText(row).split('|');
}

describe('stacked labels', () => {
    let savedLevel: typeof chalk.level;
    beforeEach(() => {
        savedLevel = chalk.level;
        chalk.level = 1;
        updateColorMap();
    });
    afterEach(() => {
        chalk.level = savedLevel;
        updateColorMap();
    });

    it('uses the label override, else the default prefix without its colon', () => {
        expect(getStackedLabel({ id: '1', type: 'model' })).toBe('Model');
        expect(getStackedLabel({ id: '2', type: 'session-cost', metadata: { label: '本会话' } })).toBe('本会话');
        expect(getStackedLabel({ id: '3', type: 'custom-text', customText: 'x' })).toBe('');
    });

    it('puts each label above its value in a column of equal width', () => {
        const widgets: WidgetItem[] = [
            { id: 'm', type: 'model', color: 'cyan' },
            { id: 's', type: 'separator' },
            { id: 'c', type: 'session-cost', color: 'green', metadata: { label: '本会话' } }
        ];
        const [labels, values] = renderRows(widgets);

        expect(getVisibleText(labels)).toContain('Model');
        expect(getVisibleText(labels)).toContain('本会话');
        expect(getVisibleText(values)).toContain('Opus 5.5');
        expect(getVisibleText(values)).toContain('$3.71');
        // The labels moved to their own row, so the values carry none inline.
        expect(getVisibleText(values)).not.toContain('Model:');
        expect(columns(labels).map(getVisibleWidth)).toEqual(columns(values).map(getVisibleWidth));
    });

    it('drops a widget with no value from both rows', () => {
        const widgets: WidgetItem[] = [
            { id: 'm', type: 'model' },
            { id: 's1', type: 'separator' },
            { id: 'e', type: 'custom-text', customText: '', metadata: { label: '空项' } },
            { id: 's2', type: 'separator' },
            { id: 'c', type: 'session-cost' }
        ];
        const [labels, values] = renderRows(widgets);

        expect(getVisibleText(labels)).not.toContain('空项');
        expect(columns(labels)).toHaveLength(2);
        expect(columns(values)).toHaveLength(2);
    });

    it('paints labels in the label color and leaves both rows plain without color', () => {
        const widgets: WidgetItem[] = [{ id: 'm', type: 'model', color: 'cyan', metadata: { label: '模型' } }];

        const [labels] = renderRows(widgets, { stackedLabelColor: 'magenta', colorLevel: 1 });
        expect(labels).toContain('\x1b[35m');

        // Production sets chalk to the configured level before rendering.
        chalk.level = 0;
        updateColorMap();
        const [plainLabels, plainValues] = renderRows(widgets, { colorLevel: 0 });
        expect(plainLabels).not.toContain('\x1b[');
        expect(plainValues).not.toContain('\x1b[');
    });
});
