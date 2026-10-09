import type { RenderContext } from '../types/RenderContext';
import type { Settings } from '../types/Settings';
import type {
    CustomKeybind,
    HideableState,
    Widget,
    WidgetEditorDisplay,
    WidgetEditorProps,
    WidgetItem
} from '../types/Widget';
import { formatTokens } from '../utils/format-tokens';
import { estimateNextRequestCost } from '../utils/model-pricing';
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
import { resolveSessionModelPrice } from './shared/model-price';
import {
    getObservedPromptCache,
    parseTtlSeconds
} from './shared/prompt-cache';
import { formatRawOrLabeledValue } from './shared/raw-or-labeled';
import {
    getSlotSymbol,
    getSymbolKeybind,
    renderSymbolSlotsEditor,
    type SymbolSlot
} from './shared/symbol-override';

const LABEL = 'Recache: ';

const WARM_HIDEABLE_STATE: HideableState = { key: 'warm', label: 'while the cache is warm' };
const COLD_SLOT: SymbolSlot = { id: 'symbolCold', label: 'Cold', defaultSymbol: '❄️' };
const COST_METADATA_KEY = 'cost';

function isCostEnabled(item: WidgetItem): boolean {
    return item.metadata?.[COST_METADATA_KEY] === 'true';
}

// What the next request re-caches if the cache has gone cold by then
// (prompt_cache.recache_tokens_if_cold). While warm it is the price of letting
// the cache lapse; once cold it is the price of typing the next message.
// With metadata cost="true" and a known model price it is shown in dollars:
// warm as "≈$read (❄️ $rewrite)", cold as "❄️ ≈$rewrite". That is the
// first request of the next turn only; its output and tool calls are extra.
export class CacheRecacheWidget implements Widget {
    getDefaultColor(): string { return 'magenta'; }
    getDescription(): string { return 'Shows the tokens the next request re-caches if the prompt cache has gone cold'; }
    getDisplayName(): string { return 'Cache Recache Cost'; }
    getCategory(): string { return 'Cache'; }
    getLabelPrefix(): string { return LABEL; }
    getEditorDisplay(_item: WidgetItem): WidgetEditorDisplay {
        return { displayText: this.getDisplayName() };
    }

    getHideableStates(): HideableState[] {
        return [CACHE_EMPTY_HIDEABLE_STATE, WARM_HIDEABLE_STATE];
    }

    render(item: WidgetItem, context: RenderContext, settings: Settings): string | null {
        const format = resolveNumberFormat('token', item, settings);
        const costFormat = resolveNumberFormat('cost', item, settings);
        const glyph = getSlotSymbol(item, COLD_SLOT);
        const warmCost = (warm: number, cold: number): string => `≈${formatCost(warm, costFormat)} (${glyph.length > 0 ? glyph : 'cold'} ${formatCost(cold, costFormat)})`;
        if (context.isPreview) {
            const preview = isCostEnabled(item) ? warmCost(0.1, 4.03) : formatTokens(109044, format);
            return formatRawOrLabeledValue(item, this.getLabelPrefix(), preview);
        }

        const cache = getObservedPromptCache(context);
        const tokens = cache?.recache_tokens_if_cold;
        if (!cache || typeof tokens !== 'number') {
            return isHidden(item, CACHE_EMPTY_HIDEABLE_STATE.key) ? null : formatRawOrLabeledValue(item, this.getLabelPrefix(), 'n/a');
        }

        const output = (value: string, alert: CacheAlertLevel): string => {
            const text = formatRawOrLabeledValue(item, this.getLabelPrefix(), value);
            return isCacheAlertEnabled(item) ? styleCacheAlert(text, alert, item, settings, this.getDefaultColor()) : text;
        };
        const price = isCostEnabled(item) ? resolveSessionModelPrice(context, settings) : null;
        const estimate = price ? estimateNextRequestCost(price, tokens, parseTtlSeconds(cache.ttl)) : null;
        if (cache.warm === false) {
            const amount = estimate ? `≈${formatCost(estimate.cold, costFormat)}` : formatTokens(tokens, format);
            return output(glyph.length > 0 ? `${glyph} ${amount}` : amount, 'cold');
        }

        if (isHidden(item, WARM_HIDEABLE_STATE.key)) {
            return null;
        }
        return output(estimate ? warmCost(estimate.warm, estimate.cold) : formatTokens(tokens, format), 'normal');
    }

    getCustomKeybinds(): CustomKeybind[] {
        return [getSymbolKeybind()];
    }

    renderEditor(props: WidgetEditorProps) {
        return renderSymbolSlotsEditor(props, [COLD_SLOT]);
    }

    // With the cold alert on, render() emits the foreground for both states.
    preservesRenderedColors(item: WidgetItem): boolean {
        return isCacheAlertEnabled(item);
    }

    supportsRawValue(): boolean { return true; }
    supportsColors(_item: WidgetItem): boolean { return true; }
    supportsNumberFormat(): boolean { return true; }
}
