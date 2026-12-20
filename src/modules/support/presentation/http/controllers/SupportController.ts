import type { NextFunction, Response } from 'express';
import { httpCreated, httpOk } from '../../../../../shared/http/HttpResponse.js';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type {
  SupportCategory,
  SupportPriority,
  SupportStatus,
} from '../../../domain/entities/SupportTicket.js';
import type { createCreateSupportTicket } from '../../../application/use-cases/CreateSupportTicket.js';
import type {
  createGetCustomerTickets,
  createGetGuestTicketByNumber,
  createGetTicketDetail,
} from '../../../application/use-cases/GetSupportTickets.js';
import type { createAddTicketMessage } from '../../../application/use-cases/AddTicketMessage.js';
import type {
  createAssignSupportTicket,
  createEscalateSupportTicket,
  createGetAdminSupportDashboard,
  createGetCustomerCommunicationHistory,
  createListAdminSupportTickets,
  createResolveSupportTicket,
  createUpdateTicketPriority,
  createUpdateTicketStatus,
} from '../../../application/use-cases/AdminSupportActions.js';

export interface SupportControllerDeps {
  createSupportTicket: ReturnType<typeof createCreateSupportTicket>;
  getCustomerTickets: ReturnType<typeof createGetCustomerTickets>;
  getTicketDetail: ReturnType<typeof createGetTicketDetail>;
  getGuestTicketByNumber: ReturnType<typeof createGetGuestTicketByNumber>;
  addTicketMessage: ReturnType<typeof createAddTicketMessage>;
  listAdminSupportTickets: ReturnType<typeof createListAdminSupportTickets>;
  getAdminSupportDashboard: ReturnType<typeof createGetAdminSupportDashboard>;
  assignSupportTicket: ReturnType<typeof createAssignSupportTicket>;
  updateTicketStatus: ReturnType<typeof createUpdateTicketStatus>;
  updateTicketPriority: ReturnType<typeof createUpdateTicketPriority>;
  escalateSupportTicket: ReturnType<typeof createEscalateSupportTicket>;
  resolveSupportTicket: ReturnType<typeof createResolveSupportTicket>;
  getCustomerCommunicationHistory: ReturnType<typeof createGetCustomerCommunicationHistory>;
}

export const createSupportController = (deps: SupportControllerDeps) => ({
  // Public / Guest Contact Support
  submitContactSupport: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const result = await deps.createSupportTicket({
        userId: req.user?.id ?? null,
        contactName: req.body.contactName,
        contactEmail: req.body.contactEmail,
        contactPhone: req.body.contactPhone,
        category: req.body.category,
        priority: req.body.priority,
        sourceChannel: 'web',
        subject: req.body.subject,
        description: req.body.description,
        orderId: req.body.orderId,
        paymentId: req.body.paymentId,
        returnId: req.body.returnId,
        attachments: req.body.attachments,
      });

      return httpCreated(res, result, 'Support request submitted successfully');
    } catch (err) {
      return next(err);
    }
  },

  trackGuestTicket: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const ticketNumber = String(req.params.ticketNumber || '');
      const token = String(req.query.token || '');
      const detail = await deps.getGuestTicketByNumber(ticketNumber, token);
      return httpOk(res, detail);
    } catch (err) {
      return next(err);
    }
  },

  replyGuestTicket: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const ticketNumber = String(req.params.ticketNumber || '');
      const token = String(req.body.token || req.query.token || '');
      const detail = await deps.getGuestTicketByNumber(ticketNumber, token);

      const message = await deps.addTicketMessage({
        ticketId: detail.ticket.id,
        senderId: null,
        senderRole: 'guest',
        senderName: detail.ticket.contactName,
        body: req.body.body,
        isInternal: false,
        channel: 'web',
        attachments: req.body.attachments,
      });

      return httpCreated(res, message, 'Reply added');
    } catch (err) {
      return next(err);
    }
  },

  // Authenticated Customer Endpoints
  createTicket: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const result = await deps.createSupportTicket({
        userId: req.user!.id,
        contactName: req.body.contactName || 'Customer',
        contactEmail: req.body.contactEmail || '',
        contactPhone: req.body.contactPhone,
        category: req.body.category,
        priority: req.body.priority,
        sourceChannel: 'web',
        subject: req.body.subject,
        description: req.body.description,
        orderId: req.body.orderId,
        paymentId: req.body.paymentId,
        returnId: req.body.returnId,
        disputeId: req.body.disputeId,
        attachments: req.body.attachments,
      });

      return httpCreated(res, result, 'Support ticket created');
    } catch (err) {
      return next(err);
    }
  },

  getMyTickets: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const result = await deps.getCustomerTickets(req.user!.id, {
        status: req.query.status as SupportStatus | undefined,
        category: req.query.category as SupportCategory | undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return httpOk(res, result);
    } catch (err) {
      return next(err);
    }
  },

  getTicketDetail: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const detail = await deps.getTicketDetail({
        ticketId: String(req.params.ticketId),
        requesterId: req.user!.id,
        requesterRole: req.user!.role,
      });
      return httpOk(res, detail);
    } catch (err) {
      return next(err);
    }
  },

  addMessage: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const isAdmin = req.user!.role === 'admin';
      const message = await deps.addTicketMessage({
        ticketId: String(req.params.ticketId),
        senderId: req.user!.id,
        senderRole: isAdmin ? 'admin' : 'customer',
        body: req.body.body,
        isInternal: Boolean(req.body.isInternal),
        channel: req.body.channel || 'web',
        attachments: req.body.attachments,
      });
      return httpCreated(res, message, 'Message sent');
    } catch (err) {
      return next(err);
    }
  },

  // Admin Support Dashboard Endpoints
  getAdminDashboard: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const metrics = await deps.getAdminSupportDashboard(req.user!.id);
      return httpOk(res, metrics);
    } catch (err) {
      return next(err);
    }
  },

  listAdminTickets: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const result = await deps.listAdminSupportTickets({
        status: req.query.status as SupportStatus | undefined,
        priority: req.query.priority as SupportPriority | undefined,
        category: req.query.category as SupportCategory | undefined,
        assignedAdminId: req.query.assignedAdminId
          ? String(req.query.assignedAdminId)
          : undefined,
        unassignedOnly: req.query.unassignedOnly === 'true',
        escalatedOnly: req.query.escalatedOnly === 'true',
        search: req.query.search ? String(req.query.search) : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return httpOk(res, result);
    } catch (err) {
      return next(err);
    }
  },

  assignTicket: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const ticket = await deps.assignSupportTicket({
        ticketId: String(req.params.ticketId),
        assignedAdminId: req.body.assignedAdminId ?? null,
        actorId: req.user!.id,
      });
      return httpOk(res, ticket, 'Ticket assignment updated');
    } catch (err) {
      return next(err);
    }
  },

  updateStatus: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const ticket = await deps.updateTicketStatus({
        ticketId: String(req.params.ticketId),
        status: req.body.status,
        actorId: req.user!.id,
        note: req.body.note,
      });
      return httpOk(res, ticket, 'Ticket status updated');
    } catch (err) {
      return next(err);
    }
  },

  updatePriority: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const ticket = await deps.updateTicketPriority({
        ticketId: String(req.params.ticketId),
        priority: req.body.priority,
        actorId: req.user!.id,
        note: req.body.note,
      });
      return httpOk(res, ticket, 'Ticket priority updated');
    } catch (err) {
      return next(err);
    }
  },

  escalateTicket: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const ticket = await deps.escalateSupportTicket({
        ticketId: String(req.params.ticketId),
        actorId: req.user!.id,
        reason: req.body.reason,
      });
      return httpOk(res, ticket, 'Ticket escalated');
    } catch (err) {
      return next(err);
    }
  },

  resolveTicket: async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const ticket = await deps.resolveSupportTicket({
        ticketId: String(req.params.ticketId),
        actorId: req.user!.id,
        resolutionSummary: req.body.resolutionSummary,
      });
      return httpOk(res, ticket, 'Ticket resolved');
    } catch (err) {
      return next(err);
    }
  },

  getCustomerCommunicationHistory: async (
    req: RequestWithUser,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const history = await deps.getCustomerCommunicationHistory(String(req.params.userId));
      return httpOk(res, history);
    } catch (err) {
      return next(err);
    }
  },
});

export type SupportController = ReturnType<typeof createSupportController>;
