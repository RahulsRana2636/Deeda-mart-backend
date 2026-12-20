import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../../../shared/errors/DomainErrors.js';
import { hashGuestTrackingToken } from '../../domain/entities/SupportTicket.js';
import type { CustomerTicketFilters, SupportTicketDetailDTO } from '../dto/SupportDTO.js';
import type { SupportTicketRepository } from '../ports/SupportTicketRepository.js';

export const createGetCustomerTickets =
  (repository: SupportTicketRepository) =>
  async (userId: string, filters: CustomerTicketFilters) => {
    return repository.listByUser(userId, filters);
  };

export const createGetTicketDetail =
  (repository: SupportTicketRepository) =>
  async (params: {
    ticketId: string;
    requesterId: string;
    requesterRole: string;
  }): Promise<SupportTicketDetailDTO> => {
    const ticket = await repository.findById(params.ticketId);
    if (!ticket) {
      throw new NotFoundError('Support ticket not found');
    }

    const isAdmin = params.requesterRole === 'admin';
    if (!isAdmin && ticket.userId !== params.requesterId) {
      throw new ForbiddenError('You do not have permission to view this support ticket');
    }

    const [messages, attachments, history, deliveries] = await Promise.all([
      repository.listMessages(ticket.id, isAdmin),
      repository.listAttachments(ticket.id),
      repository.listHistory(ticket.id),
      isAdmin ? repository.listDeliveriesByTicket(ticket.id) : Promise.resolve(undefined),
    ]);

    return {
      ticket,
      messages,
      attachments,
      history,
      deliveries,
    };
  };

export const createGetGuestTicketByNumber =
  (repository: SupportTicketRepository) =>
  async (ticketNumber: string, rawToken: string): Promise<SupportTicketDetailDTO> => {
    if (!rawToken || !rawToken.trim()) {
      throw new UnauthorizedError('Tracking token is required');
    }

    const ticket = await repository.findByTicketNumber(ticketNumber.trim().toUpperCase());
    if (!ticket || !ticket.guestAccessTokenHash) {
      throw new NotFoundError('Support ticket not found');
    }

    const providedHash = hashGuestTrackingToken(rawToken);
    if (providedHash !== ticket.guestAccessTokenHash) {
      throw new UnauthorizedError('Invalid tracking token');
    }

    const [messages, attachments, history] = await Promise.all([
      repository.listMessages(ticket.id, false),
      repository.listAttachments(ticket.id),
      repository.listHistory(ticket.id),
    ]);

    return {
      ticket,
      messages,
      attachments,
      history,
    };
  };
