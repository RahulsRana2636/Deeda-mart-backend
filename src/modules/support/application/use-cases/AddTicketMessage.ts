import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';
import type { SupportMessage, SupportStatus } from '../../domain/entities/SupportTicket.js';
import { SUPPORT_EVENTS } from '../../domain/events/SupportEvents.js';
import type { AddTicketMessageInput } from '../dto/SupportDTO.js';
import type { SupportTicketRepository } from '../ports/SupportTicketRepository.js';

export interface AddTicketMessageDeps {
  repository: SupportTicketRepository;
  eventBus?: IEventBus;
  onPublicReply?: (params: {
    ticketId: string;
    message: SupportMessage;
    recipientEmail: string;
    recipientPhone: string | null;
    recipientUserId: string | null;
  }) => Promise<void>;
}

export const createAddTicketMessage =
  (deps: AddTicketMessageDeps) =>
  async (input: AddTicketMessageInput): Promise<SupportMessage> => {
    const body = input.body?.trim();
    if (!body) {
      throw new ValidationError('Message body cannot be empty');
    }

    const ticket = await deps.repository.findById(input.ticketId);
    if (!ticket) {
      throw new NotFoundError('Support ticket not found');
    }

    const isAdmin = input.senderRole === 'admin';
    if (input.senderRole === 'customer' && ticket.userId !== input.senderId) {
      throw new ForbiddenError('You do not have permission to reply to this ticket');
    }

    const isInternal = isAdmin && Boolean(input.isInternal);
    if (!isAdmin && input.isInternal) {
      throw new ForbiddenError('Only admins can post internal notes');
    }

    const message = await deps.repository.addMessage({
      ticketId: ticket.id,
      senderId: input.senderId ?? null,
      senderRole: input.senderRole,
      messageType: isInternal ? 'internal_note' : 'reply',
      channel: input.channel ?? 'web',
      body,
      isInternal,
    });

    if (input.attachments && input.attachments.length > 0) {
      await deps.repository.addAttachments(
        input.attachments.map((att) => ({
          ticketId: ticket.id,
          messageId: message.id,
          mediaAssetId: att.mediaAssetId ?? null,
          fileUrl: att.fileUrl,
          fileName: att.fileName,
          mimeType: att.mimeType ?? null,
          fileSizeBytes: att.fileSizeBytes ?? null,
          uploadedBy: input.senderId ?? null,
        })),
      );
    }

    const nowIso = new Date().toISOString();
    const patch: Parameters<SupportTicketRepository['updateTicket']>[1] = {};

    if (isAdmin && !isInternal) {
      if (!ticket.firstResponseAt) {
        patch.firstResponseAt = nowIso;
      }
      if (ticket.status === 'open' || ticket.status === 'in_progress' || ticket.status === 'awaiting_internal') {
        patch.status = 'awaiting_customer';
      }
    } else if (!isAdmin) {
      const nextStatus: SupportStatus =
        ticket.status === 'resolved' || ticket.status === 'closed'
          ? 'open'
          : 'in_progress';
      if (ticket.status !== nextStatus) {
        patch.status = nextStatus;
        if (ticket.status === 'resolved' || ticket.status === 'closed') {
          await deps.repository.addHistory({
            ticketId: ticket.id,
            actorId: input.senderId ?? null,
            actorRole: input.senderRole,
            action: 'reopened',
            fromValue: ticket.status,
            toValue: nextStatus,
            note: 'Customer replied after resolution',
          });
        }
      }
    }

    if (Object.keys(patch).length > 0) {
      await deps.repository.updateTicket(ticket.id, patch);
    }

    if (!isInternal && deps.eventBus) {
      await deps.eventBus.publish({
        eventName: SUPPORT_EVENTS.TICKET_REPLIED,
        occurredOn: new Date(),
        payload: {
          ticketId: ticket.id,
          ticketNumber: ticket.ticketNumber,
          messageId: message.id,
          senderRole: input.senderRole,
          senderName: input.senderName || (isAdmin ? 'Deeda-Mart Support' : ticket.contactName),
          isInternal,
          recipientUserId: isAdmin ? ticket.userId : ticket.assignedAdminId,
          recipientEmail: ticket.contactEmail,
          recipientName: ticket.contactName,
          recipientPhone: ticket.contactPhone,
          subject: ticket.subject,
          messagePreview: body.slice(0, 240),
        },
      });
    }

    if (!isInternal && isAdmin && deps.onPublicReply) {
      await deps.onPublicReply({
        ticketId: ticket.id,
        message,
        recipientEmail: ticket.contactEmail,
        recipientPhone: ticket.contactPhone,
        recipientUserId: ticket.userId,
      });
    }

    return message;
  };
