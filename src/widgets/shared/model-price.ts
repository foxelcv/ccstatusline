import type { ModelPrice } from '../../types/ModelPricing';
import type { RenderContext } from '../../types/RenderContext';
import type { Settings } from '../../types/Settings';
import { resolveModelPrice } from '../../utils/model-pricing';

/** The price entry for the session's current model, with settings overrides applied. */
export function resolveSessionModelPrice(context: RenderContext, settings: Settings): ModelPrice | null {
    const model = context.data?.model;
    return resolveModelPrice(typeof model === 'string' ? model : model?.id, settings.modelPricing);
}
