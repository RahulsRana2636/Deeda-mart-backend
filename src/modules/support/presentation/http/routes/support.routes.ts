import { Router, type RequestHandler } from 'express';
import type { SupportController } from '../controllers/SupportController.js';

export const createSupportRouter = (
  controller: SupportController,
  authenticate: RequestHandler,
  isAdmin: RequestHandler,
): Router => {
  const router = Router();

  // Public / Guest Contact Support & Tracking
  router.post('/contact', controller.submitContactSupport);
  router.get('/track/:ticketNumber', controller.trackGuestTicket);
  router.post('/track/:ticketNumber/messages', controller.replyGuestTicket);

  // Authenticated Customer Support Routes
  router.get('/my', authenticate, controller.getMyTickets);
  router.post('/tickets', authenticate, controller.createTicket);
  router.get('/tickets/:ticketId', authenticate, controller.getTicketDetail);
  router.post('/tickets/:ticketId/messages', authenticate, controller.addMessage);

  // Admin Support Dashboard Routes
  router.get('/admin/dashboard', authenticate, isAdmin, controller.getAdminDashboard);
  router.get('/admin/tickets', authenticate, isAdmin, controller.listAdminTickets);
  router.get('/admin/tickets/:ticketId', authenticate, isAdmin, controller.getTicketDetail);
  router.patch('/admin/tickets/:ticketId/assign', authenticate, isAdmin, controller.assignTicket);
  router.patch('/admin/tickets/:ticketId/status', authenticate, isAdmin, controller.updateStatus);
  router.patch('/admin/tickets/:ticketId/priority', authenticate, isAdmin, controller.updatePriority);
  router.post('/admin/tickets/:ticketId/escalate', authenticate, isAdmin, controller.escalateTicket);
  router.post('/admin/tickets/:ticketId/resolve', authenticate, isAdmin, controller.resolveTicket);
  router.get(
    '/admin/customers/:userId/communications',
    authenticate,
    isAdmin,
    controller.getCustomerCommunicationHistory,
  );

  return router;
};
