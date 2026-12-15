import crypto from 'node:crypto';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import type { RecipientRole } from '../../domain/entities/EmailJob.js';
import { normalizeUserToRecipientRole } from '../../domain/entities/Notification.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../domain/events/NotificationEvents.js';
import type { PublishPlatformAlertInput } from '../dto/NotificationDTO.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface PublishPlatformAlertDependencies {
  eventBus: IEventBus;
}

export type PublishPlatformAlertUseCase = (
  input: PublishPlatformAlertInput,
) => Promise<{
  alertId: string;
  published: true;
  targetRoles: RecipientRole[];
  sendInApp: boolean;
  sendEmail: boolean;
}>;

const ALLOWED_SEVERITIES = new Set(['info', 'warning', 'critical']);
const ALLOWED_TARGET_ROLES = new Set<RecipientRole>([
  'admin',
  'shopkeeper',
  'customer',
  'wholesaler',
]);

export const createPublishPlatformAlert = ({
  eventBus,
}: PublishPlatformAlertDependencies): PublishPlatformAlertUseCase => {
  return async (input: PublishPlatformAlertInput) => {
    const severity = input.severity || 'info';
    if (!ALLOWED_SEVERITIES.has(severity)) {
      throw new ValidationError('severity must be one of: info, warning, critical');
    }
    if (!input.title || !input.title.trim()) {
      throw new ValidationError('Alert title is required');
    }
    if (!input.message || !input.message.trim()) {
      throw new ValidationError('Alert message is required');
    }

    const rawRoles =
      Array.isArray(input.targetRoles) && input.targetRoles.length > 0
        ? input.targetRoles
        : ['admin'];

    const targetRoles: RecipientRole[] = Array.from(
      new Set(
        rawRoles.map((r) => {
          const normalized = normalizeUserToRecipientRole(String(r));
          if (!ALLOWED_TARGET_ROLES.has(normalized)) {
            throw new ValidationError(`Invalid target role: ${String(r)}`);
          }
          return normalized;
        }),
      ),
    );

    const sendInApp = input.sendInApp !== false;
    const sendEmail = input.sendEmail !== false;
    if (!sendInApp && !sendEmail) {
      throw new ValidationError('Select at least one delivery channel (In-App or Email)');
    }

    const alertId = crypto.randomUUID();
    await eventBus.publish(
      createDomainEvent(NOTIFICATION_EVENTS.PLATFORM_ALERT, {
        alertId,
        severity,
        title: input.title.trim(),
        message: input.message.trim(),
        targetRoles,
        sendInApp,
        sendEmail,
        metadata: input.metadata || {},
      }),
    );

    return { alertId, published: true, targetRoles, sendInApp, sendEmail };
  };
};
