import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import { ValidationError } from '../../../../shared/errors/DomainErrors.js';
import {
  computeSlaDueAt,
  generateGuestTrackingToken,
  generateTicketNumber,
  inferDefaultPriorityForCategory,
  SUPPORT_CATEGORIES,
  SUPPORT_PRIORITIES,
  type SupportTicket,
} from '../../domain/entities/SupportTicket.js';
import { SUPPORT_EVENTS } from '../../domain/events/SupportEvents.js';
import type { CreateSupportTicketInput } from '../dto/SupportDTO.js';
import type { SupportReferenceValidatorPort } from '../ports/SupportReferenceValidatorPort.js';
import type { SupportTicketRepository } from '../ports/SupportTicketRepository.js';

export interface CreateSupportTicketDeps {
  repository: SupportTicketRepository;
  referenceValidator: SupportReferenceValidatorPort;
  eventBus?: IEventBus;
  onTicketCreated?: (ticket: SupportTicket, guestRawToken?: string) => Promise<void>;
}

export interface CreateSupportTicketResult {
  ticket: SupportTicket;
  guestTrackingToken?: string;
}

export const createCreateSupportTicket =
  (deps: CreateSupportTicketDeps) =>
  async (input: CreateSupportTicketInput): Promise<CreateSupportTicketResult> => {
    const contactName = input.contactName?.trim();
    const contactEmail = input.contactEmail?.trim().toLowerCase();
    const subject = input.subject?.trim();
    const description = input.description?.trim();

    if (!contactName) throw new ValidationError('Contact name is required');
    if (!contactEmail || !contactEmail.includes('@')) {
      throw new ValidationError('Valid contact email is required');
    }
    if (!subject || subject.length < 3) {
      throw new ValidationError('Subject must be at least 3 characters');
    }
    if (!description || description.length < 10) {
      throw new ValidationError('Description must be at least 10 characters');
    }
    if (!SUPPORT_CATEGORIES.includes(input.category)) {
      throw new ValidationError(`Invalid support category: ${input.category}`);
    }
    if (input.priority && !SUPPORT_PRIORITIES.includes(input.priority)) {
      throw new ValidationError(`Invalid support priority: ${input.priority}`);
    }

    const refs = await deps.referenceValidator.validateReferences({
      userId: input.userId ?? null,
      orderId: input.orderId,
      paymentId: input.paymentId,
      returnId: input.returnId,
      disputeId: input.disputeId,
    });

    const priority = inferDefaultPriorityForCategory(input.category, input.priority);
    const now = new Date();
    const slaDueAt = computeSlaDueAt(priority, now);
    const ticketNumber = generateTicketNumber(now);
    const isGuest = !input.userId;
    const guestToken = isGuest ? generateGuestTrackingToken() : null;

    const ticket = await deps.repository.createTicket({
      ticketNumber,
      userId: input.userId ?? null,
      contactName,
      contactEmail,
      contactPhone: input.contactPhone?.trim() || null,
      guestAccessTokenHash: guestToken?.tokenHash ?? null,
      category: input.category,
      priority,
      status: 'open',
      sourceChannel: input.sourceChannel ?? 'web',
      subject,
      description,
      orderId: refs.orderId,
      paymentId: refs.paymentId,
      returnId: refs.returnId,
      disputeId: refs.disputeId,
      slaDueAt,
    });

    const initialMessage = await deps.repository.addMessage({
      ticketId: ticket.id,
      senderId: input.userId ?? null,
      senderRole: isGuest ? 'guest' : 'customer',
      messageType: 'reply',
      channel: input.sourceChannel === 'email' ? 'email' : 'web',
      body: description,
      isInternal: false,
    });

    if (input.attachments && input.attachments.length > 0) {
      await deps.repository.addAttachments(
        input.attachments.map((att) => ({
          ticketId: ticket.id,
          messageId: initialMessage.id,
          mediaAssetId: att.mediaAssetId ?? null,
          fileUrl: att.fileUrl,
          fileName: att.fileName,
          mimeType: att.mimeType ?? null,
          fileSizeBytes: att.fileSizeBytes ?? null,
          uploadedBy: input.userId ?? null,
        })),
      );
    }

    await deps.repository.addHistory({
      ticketId: ticket.id,
      actorId: input.userId ?? null,
      actorRole: isGuest ? 'guest' : 'customer',
      action: 'created',
      toValue: 'open',
      note: `Ticket created under category "${input.category}" with priority "${priority}"`,
    });

    if (deps.eventBus) {
      await deps.eventBus.publish({
        eventName: SUPPORT_EVENTS.TICKET_CREATED,
        occurredOn: now,
        payload: {
          ticketId: ticket.id,
          ticketNumber: ticket.ticketNumber,
          userId: ticket.userId,
          contactName: ticket.contactName,
          contactEmail: ticket.contactEmail,
          contactPhone: ticket.contactPhone,
          category: ticket.category,
          priority: ticket.priority,
          subject: ticket.subject,
          slaDueAt: ticket.slaDueAt,
          guestRawToken: guestToken?.rawToken,
        },
      });
    }

    if (deps.onTicketCreated) {
      await deps.onTicketCreated(ticket, guestToken?.rawToken);
    }

    return {
      ticket,
      guestTrackingToken: guestToken?.rawToken,
    };
  };
