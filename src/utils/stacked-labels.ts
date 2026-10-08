import type {
    RenderContext,
    WidgetItem
} from '../types';
import { getColorLevelString } from '../types/ColorLevel';
import type { Settings } from '../types/Settings';
import { getLabel } from '../widgets/shared/raw-or-labeled';

import { getVisibleWidth } from './ansi';
import { applyColors } from './colors';
import {
    renderStatusLine,
    type PreRenderedWidget
} from './renderer';
import { getWidget } from './widgets';

const DEFAULT_LABEL_COLOR = 'brightBlack';

/** The label shown above a widget: its label override, else its default prefix without the colon. */
export function getStackedLabel(item: WidgetItem): string {
    const defaultPrefix = getWidget(item.type)?.getLabelPrefix?.(item) ?? '';
    return getLabel(item, defaultPrefix).replace(/[:：]?\s*$/, '');
}

function padTo(text: string, width: number): string {
    return text + ' '.repeat(Math.max(0, width - getVisibleWidth(text)));
}

/**
 * Renders one configured line as [labels, values]. Both rows go through the
 * normal renderer with the same widgets, separators and visibility, and every
 * cell is padded to max(label, value) width, so the columns line up.
 */
export function renderStackedLine(
    widgets: WidgetItem[],
    settings: Settings,
    context: RenderContext,
    preRenderedWidgets: PreRenderedWidget[],
    preCalculatedMaxWidths: number[]
): [string, string] {
    const labelColor = settings.stackedLabelColor ?? DEFAULT_LABEL_COLOR;
    const colorLevel = getColorLevelString(settings.colorLevel);
    const labelItems: WidgetItem[] = [];
    const labelWidgets: PreRenderedWidget[] = [];
    const valueWidgets: PreRenderedWidget[] = [];

    widgets.forEach((widget, index) => {
        const value = preRenderedWidgets[index] ?? { content: '', plainLength: 0, widget };
        const labelItem: WidgetItem = { ...widget, color: labelColor, backgroundColor: undefined, bold: false, dim: false };
        labelItems.push(labelItem);
        // Separators and widgets without a value stay empty in both rows so the
        // renderer drops the same cells from each.
        if (!value.content) {
            labelWidgets.push({ ...value, widget: labelItem });
            valueWidgets.push(value);
            return;
        }
        const label = getStackedLabel(widget);
        const width = Math.max(value.plainLength, getVisibleWidth(label));
        // Colors are emitted here as well because widgets that preserve their own
        // colors get no foreground from the renderer. Level 0 means plain text.
        const styledLabel = settings.colorLevel === 0 ? label : applyColors(label, labelColor, undefined, false, colorLevel);
        // A blank label still occupies the cell, keeping the separators of both rows in step.
        labelWidgets.push({ content: padTo(styledLabel, width), plainLength: width, widget: labelItem });
        valueWidgets.push({ ...value, content: padTo(value.content, width), plainLength: width });
    });

    return [
        renderStatusLine(labelItems, settings, context, labelWidgets, preCalculatedMaxWidths),
        renderStatusLine(widgets, settings, context, valueWidgets, preCalculatedMaxWidths)
    ];
}
