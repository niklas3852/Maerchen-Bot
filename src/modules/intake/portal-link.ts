import type { AppConfig } from '../../config/env.js';
import { formatMessage, messages } from '../../config/messages.js';

type PortalIntakeConfig = Pick<AppConfig, 'portalIntakeEnabled' | 'portalIntakePilotUserIds' | 'portalPublicUrl'>;

/** A pilot allowlist only affects new portal intake starts; it never locks legacy drafts. */
export function portalIntakeEnabledFor(config: PortalIntakeConfig, authorId: string): boolean {
  return config.portalIntakeEnabled || config.portalIntakePilotUserIds.includes(authorId);
}

/**
 * The rollout only redirects the creation of a fresh DM draft. Existing legacy
 * drafts keep their complete Discord editing flow until they are sent or cancelled.
 */
export function portalIntakeHint(config: PortalIntakeConfig): string {
  if (!config.portalPublicUrl) {
    throw new Error('Portal intake hint requested while the portal is not configured');
  }
  return formatMessage(messages.content.intake.portalEnabledHint, { portalUrl: config.portalPublicUrl });
}
