import type { RenderContext } from '../types/RenderContext';
import type { Settings } from '../types/Settings';
import type {
    HideableState,
    Widget,
    WidgetEditorDisplay,
    WidgetItem
} from '../types/Widget';
import { getContextWindowMetrics } from '../utils/context-window';
import {
    estimateCompactCost,
    resolveModelPrice
} from '../utils/model-pricing';
import {
    formatCost,
    resolveNumberFormat
} from '../utils/number-format';

import {
    isCacheAlertEnabled,
    styleCacheAlert,
    type CacheAlertLevel
} from './shared/cache-alert';
import { CACHE_EMPTY_HIDEABLE_STATE } from './shared/cache-scope';
import { isHidden } from './shared/hideable';
import { getObservedPromptCache } from './shared/prompt-cache';
import { formatRawOrLabeledValue } from './shared/raw-or-labeled';

const LABEL = 'Compact est: ';
// Summary length of a compaction; measured 3.6k-12.3k output tokens.
const OUTPUT_TOKENS_METADATA_KEY = 'outputTokens';
const DEFAULT_OUTPUT_TOKENS = 8000;

function getOutputTokens(item: WidgetItem): number {
    const parsed = Number(item.metadata?.[OUTPUT_TOKENS_METADATA_KEY]);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_OUTPUT_TOKENS;
}

// What running /compact now would cost. The request carries the whole
// conversation, so the price hinges on whether it reads that from cache:
// while the cache is warm the read estimate is shown with the rewrite cost as
// the worst case (a rewind, for one, leaves the cache unusable and cannot be
// seen from here); when the cache is cold, or the model's compaction is known
// to miss it, only the rewrite estimate is shown.
export class CompactEstimateWidget implements Widget {
    getDefaultColor(): string { return 'brightMagenta'; }
    getDescription(): string { return 'Estimates what compacting now would cost (cache read vs. rewrite)'; }
    getDisplayName(): string { return 'Compact Estimate'; }
    getCategory(): string { return 'Cache'; }
    getLabelPrefix(): string { return LABEL; }
    getEditorDisplay(_item: WidgetItem): WidgetEditorDisplay {
        return { displayText: this.getDisplayName() };
    }

    getHideableStates(): HideableState[] {
        return [CACHE_EMPTY_HIDEABLE_STATE];
    }

    render(item: WidgetItem, context: RenderContext, settings: Settings): string | null {
        const costFormat = resolveNumberFormat('cost', item, settings);
        const output = (value: string, alert: CacheAlertLevel = 'normal'): string => {
            const text = formatRawOrLabeledValue(item, this.getLabelPrefix(), value);
            return isCacheAlertEnabled(item) ? styleCacheAlert(text, alert, item, settings, this.getDefaultColor()) : text;
        };

        if (context.isPreview) {
            return output(`≈${formatCost(0.2, costFormat)} (≤${formatCost(1.04, costFormat)})`);
        }

        const model = context.data?.model;
        const price = resolveModelPrice(typeof model === 'string' ? model : model?.id, settings.modelPricing);
        const contextTokens = getContextWindowMetrics(context.data).contextLengthTokens ?? context.tokenMetrics?.contextLength ?? null;
        if (!price || contextTokens === null) {
            return isHidden(item, CACHE_EMPTY_HIDEABLE_STATE.key) ? null : output('n/a');
        }

        const estimate = estimateCompactCost(price, contextTokens, getOutputTokens(item));
        const cold = getObservedPromptCache(context)?.warm === false;
        if (cold || price.compactRewrites === true) {
            return output(`≈${formatCost(estimate.rewrite, costFormat)}`, cold ? 'cold' : 'normal');
        }
        return output(`≈${formatCost(estimate.read, costFormat)} (≤${formatCost(estimate.rewrite, costFormat)})`);
    }

    // With the cold alert on, render() emits the foreground for every state.
    preservesRenderedColors(item: WidgetItem): boolean {
        return isCacheAlertEnabled(item);
    }

    supportsRawValue(): boolean { return true; }
    supportsColors(_item: WidgetItem): boolean { return true; }
    supportsNumberFormat(): boolean { return true; }
}
