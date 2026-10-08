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
import { resolveNumberFormat } from '../utils/number-format';

import { CACHE_EMPTY_HIDEABLE_STATE } from './shared/cache-scope';
import { isHidden } from './shared/hideable';
import { getObservedPromptCache } from './shared/prompt-cache';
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

// What the next request re-caches if the cache has gone cold by then
// (prompt_cache.recache_tokens_if_cold). While warm it is the price of letting
// the cache lapse; once cold it is the price of typing the next message.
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
        if (context.isPreview) {
            return formatRawOrLabeledValue(item, this.getLabelPrefix(), formatTokens(109044, format));
        }

        const cache = getObservedPromptCache(context);
        const tokens = cache?.recache_tokens_if_cold;
        if (!cache || typeof tokens !== 'number') {
            return isHidden(item, CACHE_EMPTY_HIDEABLE_STATE.key) ? null : formatRawOrLabeledValue(item, this.getLabelPrefix(), 'n/a');
        }

        const amount = formatTokens(tokens, format);
        if (cache.warm === false) {
            const glyph = getSlotSymbol(item, COLD_SLOT);
            return formatRawOrLabeledValue(item, this.getLabelPrefix(), glyph.length > 0 ? `${glyph} ${amount}` : amount);
        }

        return isHidden(item, WARM_HIDEABLE_STATE.key) ? null : formatRawOrLabeledValue(item, this.getLabelPrefix(), amount);
    }

    getCustomKeybinds(): CustomKeybind[] {
        return [getSymbolKeybind()];
    }

    renderEditor(props: WidgetEditorProps) {
        return renderSymbolSlotsEditor(props, [COLD_SLOT]);
    }

    supportsRawValue(): boolean { return true; }
    supportsColors(_item: WidgetItem): boolean { return true; }
    supportsNumberFormat(): boolean { return true; }
}
