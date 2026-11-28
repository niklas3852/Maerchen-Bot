import type { AppConfig } from '../../config/env.js';
import { formatMessage, messages } from '../../config/messages.js';

type PortalIntakeConfig = Pick<AppConfig, 'portalIntakeEnabled' | 'portalPublicUrl'>;

/**
 * The flag only redirects the creation of a fresh DM draft. Existing legacy
 * drafts keep their complete Discord editing flow until they are sent or cancelled.
 */
export function portalIntakeHint(config: PortalIntakeConfig): string {
  if (!config.portalIntakeEnabled || !config.portalPublicUrl) {
    throw new Error('Portal intake hint requested while the portal is not configured');
  }
  return formatMessage(messages.content.intake.portalEnabledHint, { portalUrl: config.portalPublicUrl });
}
