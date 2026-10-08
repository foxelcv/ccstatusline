import { getColorLevelString } from '../../types/ColorLevel';
import type { Settings } from '../../types/Settings';
import type { WidgetItem } from '../../types/Widget';
import { applyColors } from '../../utils/colors';

// A cold cache means the next message rewrites the whole prompt prefix at the
// cache-write price, so it must not blend in with the neighbouring widgets.
// Opt-in per widget (metadata coldAlert: "true"); while on, the widget owns its
// foreground (preservesRenderedColors) and every color below is configurable.
export type CacheAlertLevel = 'normal' | 'urgent' | 'cold';

const ENABLED_METADATA_KEY = 'coldAlert';
const DEFAULT_COLD_COLOR = 'brightWhite';
const DEFAULT_COLD_BACKGROUND = 'bgRed';
const DEFAULT_URGENT_COLOR = 'brightYellow';

export function isCacheAlertEnabled(item: WidgetItem): boolean {
    return item.metadata?.[ENABLED_METADATA_KEY] === 'true';
}

export function styleCacheAlert(text: string, level: CacheAlertLevel, item: WidgetItem, settings: Settings, defaultColor: string): string {
    // Level 0 disables colors entirely; the preserve-colors path must not smuggle codes past it.
    if (settings.colorLevel === 0) {
        return text;
    }
    const colorLevel = getColorLevelString(settings.colorLevel);
    const metadata = item.metadata ?? {};
    switch (level) {
        case 'cold':
            return applyColors(text, metadata.coldColor ?? DEFAULT_COLD_COLOR, metadata.coldBackground ?? DEFAULT_COLD_BACKGROUND, true, colorLevel);
        case 'urgent':
            return applyColors(text, metadata.urgentColor ?? DEFAULT_URGENT_COLOR, undefined, true, colorLevel);
        default:
            return applyColors(text, item.color ?? defaultColor, undefined, false, colorLevel);
    }
}
