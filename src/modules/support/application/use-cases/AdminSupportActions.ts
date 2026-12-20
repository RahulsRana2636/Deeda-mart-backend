import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import {
  NotFoundError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';
import {
  calculateResolutionTimeMinutes,
  canTransitionSupportStatus,
  computeSlaDueAt,
  SUPPORT_PRIORITIES,
  SUPPORT_STATUSES,
  type SupportPriority,
  type SupportStatus,
} from '../../domain/entities/SupportTicket.js';
import { SUPPORT_EVENTS } from '../../domain/events/SupportEvents.js';
import type {
  AdminTicketFilters,
  CustomerCommunicationHistoryDTO,
} from '../dto/SupportDTO.js';
import type { SupportTicketRepository } from '../ports/SupportTicketRepository.js';

export const createListAdminSupportTickets =
  (repository: SupportTicketRepository) =>
  async (filters: AdminTicketFilters) => {
    return repository.listForAdmin(filters);
  };

export const createGetAdminSupportDashboard =
  (repository: SupportTicketRepository) =>
  async (adminUserId: string) => {
    return repository.getDashboardMetrics(adminUserId);
  };

export const createAssignSupportTicket =
  (deps: { repository: SupportTicketRepository; eventBus?: IEventBus }) =>
  async (params: {
    ticketId: string;
    assignedAdminId: string | null;
    actorId: string;
  }) => {
    const ticket = await deps.repository.findById(params.ticketId);
    if (!ticket) throw new NotFoundError('Support ticket not found');

    const nowIso = new Date().toISOString();
    const nextStatus: SupportStatus =
      ticket.status === 'open' && params.assignedAdminId ? 'in_progress' : ticket.status;

    const updated = await deps.repository.updateTicket(ticket.id, {
      assignedAdminId: params.assignedAdminId,
      assignedAt: params.assignedAdminId ? nowIso : null,
      status: nextStatus,
    });

    await deps.repository.addHistory({
      ticketId: ticket.id,
      actorId: params.actorId,
      actorRole: 'admin',
      action: 'assigned',
      fromValue: ticket.assignedAdminId ? 'assigned' : 'unassigned',
      toValue: params.assignedAdminId ? 'assigned' : 'unassigned',
      note: params.assignedAdminId
        ? 'Assigned to support agent'
        : 'Ticket unassigned',
    });

    if (params.assignedAdminId && deps.eventBus) {
      await deps.eventBus.publish({
        eventName: SUPPORT_EVENTS.TICKET_ASSIGNED,
        occurredOn: new Date(),
        payload: {
          ticketId: ticket.id,
          ticketNumber: ticket.ticketNumber,
          assignedAdminId: params.assignedAdminId,
          assignedByUserId: params.actorId,
          subject: ticket.subject,
          priority: ticket.priority,
        },
      });
    }

    return updated;
  };

export const createUpdateTicketStatus =
  (deps: { repository: SupportTicketRepository; eventBus?: IEventBus }) =>
  async (params: {
    ticketId: string;
    status: SupportStatus;
    actorId: string;
    note?: string;
  }) => {
    if (!SUPPORT_STATUSES.includes(params.status)) {
      throw new ValidationError(`Invalid status: ${params.status}`);
    }

    const ticket = await deps.repository.findById(params.ticketId);
    if (!ticket) throw new NotFoundError('Support ticket not found');

    if (!canTransitionSupportStatus(ticket.status, params.status)) {
      throw new ValidationError(
        `Cannot transition ticket from "${ticket.status}" to "${params.status}"`,
      );
    }

    const nowIso = new Date().toISOString();
    const patch: Parameters<SupportTicketRepository['updateTicket']>[1] = {
      status: params.status,
    };

    if (params.status === 'closed') {
      patch.closedAt = nowIso;
    } else if (params.status === 'resolved') {
      patch.resolvedAt = nowIso;
      patch.resolutionTimeMinutes = calculateResolutionTimeMinutes(ticket.createdAt, nowIso);
    }

    const updated = await deps.repository.updateTicket(ticket.id, patch);

    await deps.repository.addHistory({
      ticketId: ticket.id,
      actorId: params.actorId,
      actorRole: 'admin',
      action: params.status === 'closed' ? 'closed' : 'status_changed',
      fromValue: ticket.status,
      toValue: params.status,
      note: params.note ?? null,
    });

    if (deps.eventBus) {
      await deps.eventBus.publish({
        eventName: SUPPORT_EVENTS.TICKET_STATUS_UPDATED,
        occurredOn: new Date(),
        payload: {
          ticketId: ticket.id,
          ticketNumber: ticket.ticketNumber,
          userId: ticket.userId,
          contactEmail: ticket.contactEmail,
          contactName: ticket.contactName,
          previousStatus: ticket.status,
          newStatus: params.status,
          subject: ticket.subject,
        },
      });
    }

    return updated;
  };

export const createUpdateTicketPriority =
  (repository: SupportTicketRepository) =>
  async (params: {
    ticketId: string;
    priority: SupportPriority;
    actorId: string;
    note?: string;
  }) => {
    if (!SUPPORT_PRIORITIES.includes(params.priority)) {
      throw new ValidationError(`Invalid priority: ${params.priority}`);
    }

    const ticket = await repository.findById(params.ticketId);
    if (!ticket) throw new NotFoundError('Support ticket not found');

    const slaDueAt = computeSlaDueAt(params.priority, new Date(ticket.createdAt));
    const updated = await repository.updateTicket(ticket.id, {
      priority: params.priority,
      slaDueAt,
    });

    await repository.addHistory({
      ticketId: ticket.id,
      actorId: params.actorId,
      actorRole: 'admin',
      action: 'priority_changed',
      fromValue: ticket.priority,
      toValue: params.priority,
      note: params.note ?? null,
    });

    return updated;
  };

export const createEscalateSupportTicket =
  (deps: { repository: SupportTicketRepository; eventBus?: IEventBus }) =>
  async (params: {
    ticketId: string;
    actorId: string;
    reason: string;
  }) => {
    const reason = params.reason?.trim();
    if (!reason) throw new ValidationError('Escalation reason is required');

    const ticket = await deps.repository.findById(params.ticketId);
    if (!ticket) throw new NotFoundError('Support ticket not found');

    const nowIso = new Date().toISOString();
    const bumpedPriority: SupportPriority =
      ticket.priority === 'urgent' ? 'urgent' : 'high';

    const updated = await deps.repository.updateTicket(ticket.id, {
      status: 'escalated',
      priority: bumpedPriority,
      escalatedAt: nowIso,
      escalatedBy: params.actorId,
      escalationReason: reason,
    });

    await deps.repository.addHistory({
      ticketId: ticket.id,
      actorId: params.actorId,
      actorRole: 'admin',
      action: 'escalated',
      fromValue: ticket.status,
      toValue: 'escalated',
      note: reason,
    });

    if (deps.eventBus) {
      await deps.eventBus.publish({
        eventName: SUPPORT_EVENTS.TICKET_ESCALATED,
        occurredOn: new Date(),
        payload: {
          ticketId: ticket.id,
          ticketNumber: ticket.ticketNumber,
          userId: ticket.userId,
          contactEmail: ticket.contactEmail,
          contactName: ticket.contactName,
          escalatedBy: params.actorId,
          reason,
          priority: bumpedPriority,
          subject: ticket.subject,
        },
      });
    }

    return updated;
  };

export const createResolveSupportTicket =
  (deps: {
    repository: SupportTicketRepository;
    eventBus?: IEventBus;
    onTicketResolved?: (ticketId: string, resolutionSummary: string) => Promise<void>;
  }) =>
  async (params: {
    ticketId: string;
    actorId: string;
    resolutionSummary: string;
  }) => {
    const resolutionSummary = params.resolutionSummary?.trim();
    if (!resolutionSummary) {
      throw new ValidationError('Resolution summary is required');
    }

    const ticket = await deps.repository.findById(params.ticketId);
    if (!ticket) throw new NotFoundError('Support ticket not found');

    const now = new Date();
    const nowIso = now.toISOString();
    const resolutionTimeMinutes = calculateResolutionTimeMinutes(ticket.createdAt, now);

    const updated = await deps.repository.updateTicket(ticket.id, {
      status: 'resolved',
      resolvedAt: nowIso,
      resolutionSummary,
      resolutionTimeMinutes,
      firstResponseAt: ticket.firstResponseAt ?? nowIso,
    });

    await deps.repository.addHistory({
      ticketId: ticket.id,
      actorId: params.actorId,
      actorRole: 'admin',
      action: 'resolved',
      fromValue: ticket.status,
      toValue: 'resolved',
      note: resolutionSummary,
    });

    if (deps.eventBus) {
      await deps.eventBus.publish({
        eventName: SUPPORT_EVENTS.TICKET_RESOLVED,
        occurredOn: now,
        payload: {
          ticketId: ticket.id,
          ticketNumber: ticket.ticketNumber,
          userId: ticket.userId,
          contactEmail: ticket.contactEmail,
          contactName: ticket.contactName,
          contactPhone: ticket.contactPhone,
          subject: ticket.subject,
          resolutionSummary,
          resolutionTimeMinutes,
        },
      });
    }

    if (deps.onTicketResolved) {
      await deps.onTicketResolved(ticket.id, resolutionSummary);
    }

    return updated;
  };

export const createGetCustomerCommunicationHistory =
  (repository: SupportTicketRepository) =>
  async (userId: string): Promise<CustomerCommunicationHistoryDTO> => {
    const [tickets, deliveries] = await Promise.all([
      repository.listTicketsByUserId(userId, 50),
      repository.listDeliveriesByUser(userId, 100),
    ]);

    const openTickets = tickets.filter(
      (t) => t.status !== 'resolved' && t.status !== 'closed',
    ).length;

    return {
      userId,
      tickets,
      deliveries,
      totalTickets: tickets.length,
      openTickets,
    };
  };
