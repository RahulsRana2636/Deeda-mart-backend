import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEventBus } from '../../../infrastructure/messaging/EventBus.js';
import { renderEmailByTemplate } from '../../notifications/infrastructure/templates/templateRegistry.js';
import {
  calculateResolutionTimeMinutes,
  canTransitionSupportStatus,
  computeSlaDueAt,
  generateTicketNumber,
  type CommunicationDelivery,
  type SupportAttachment,
  type SupportMessage,
  type SupportStatusHistoryEntry,
  type SupportTicket,
} from '../domain/entities/SupportTicket.js';
import { SUPPORT_EVENTS } from '../domain/events/SupportEvents.js';
import type { SupportTicketRepository } from '../application/ports/SupportTicketRepository.js';
import type { SupportReferenceValidatorPort } from '../application/ports/SupportReferenceValidatorPort.js';
import { createCreateSupportTicket } from '../application/use-cases/CreateSupportTicket.js';
import {
  createGetGuestTicketByNumber,
  createGetTicketDetail,
} from '../application/use-cases/GetSupportTickets.js';
import { createAddTicketMessage } from '../application/use-cases/AddTicketMessage.js';
import {
  createEscalateSupportTicket,
  createResolveSupportTicket,
  createUpdateTicketStatus,
} from '../application/use-cases/AdminSupportActions.js';
import {
  createMockSmsTransport,
  createNoopWhatsAppTransport,
} from '../infrastructure/channels/CommunicationAdapters.js';

const createInMemorySupportRepo = (): SupportTicketRepository => {
  const tickets: SupportTicket[] = [];
  const messages: SupportMessage[] = [];
  const attachments: SupportAttachment[] = [];
  const history: SupportStatusHistoryEntry[] = [];
  const deliveries: CommunicationDelivery[] = [];

  return {
    async createTicket(record) {
      const now = new Date().toISOString();
      const ticket: SupportTicket = {
        id: `ticket-${tickets.length + 1}`,
        ticketNumber: record.ticketNumber,
        userId: record.userId,
        contactName: record.contactName,
        contactEmail: record.contactEmail,
        contactPhone: record.contactPhone,
        guestAccessTokenHash: record.guestAccessTokenHash,
        category: record.category,
        priority: record.priority,
        status: record.status,
        sourceChannel: record.sourceChannel,
        subject: record.subject,
        description: record.description,
        orderId: record.orderId,
        paymentId: record.paymentId,
        returnId: record.returnId,
        disputeId: record.disputeId,
        assignedAdminId: null,
        assignedAt: null,
        escalatedAt: null,
        escalatedBy: null,
        escalationReason: null,
        firstResponseAt: null,
        slaDueAt: record.slaDueAt,
        resolvedAt: null,
        closedAt: null,
        resolutionSummary: null,
        resolutionTimeMinutes: null,
        metadata: record.metadata ?? {},
        createdAt: now,
        updatedAt: now,
      };
      tickets.push(ticket);
      return ticket;
    },
    async findById(id) {
      return tickets.find((t) => t.id === id) ?? null;
    },
    async findByTicketNumber(num) {
      return tickets.find((t) => t.ticketNumber === num) ?? null;
    },
    async listByUser(userId) {
      const data = tickets.filter((t) => t.userId === userId);
      return {
        data,
        pagination: { total: data.length, currentPage: 1, limit: 20, totalPages: 1 },
      };
    },
    async listForAdmin() {
      return {
        data: tickets,
        pagination: { total: tickets.length, currentPage: 1, limit: 20, totalPages: 1 },
      };
    },
    async updateTicket(ticketId, patch) {
      const idx = tickets.findIndex((t) => t.id === ticketId);
      if (idx === -1) throw new Error('Not found');
      tickets[idx] = { ...tickets[idx], ...patch, updatedAt: new Date().toISOString() };
      return tickets[idx];
    },
    async addMessage(record) {
      const msg: SupportMessage = {
        id: `msg-${messages.length + 1}`,
        ticketId: record.ticketId,
        senderId: record.senderId,
        senderRole: record.senderRole,
        messageType: record.messageType,
        channel: record.channel,
        body: record.body,
        isInternal: record.isInternal,
        externalMessageId: record.externalMessageId ?? null,
        metadata: record.metadata ?? {},
        createdAt: new Date().toISOString(),
      };
      messages.push(msg);
      return msg;
    },
    async listMessages(ticketId, includeInternal) {
      return messages.filter(
        (m) => m.ticketId === ticketId && (includeInternal || !m.isInternal),
      );
    },
    async addAttachments(records) {
      const saved = records.map((r, i) => ({
        id: `att-${attachments.length + i + 1}`,
        ...r,
        createdAt: new Date().toISOString(),
      }));
      attachments.push(...saved);
      return saved;
    },
    async listAttachments(ticketId) {
      return attachments.filter((a) => a.ticketId === ticketId);
    },
    async addHistory(record) {
      const entry: SupportStatusHistoryEntry = {
        id: `hist-${history.length + 1}`,
        ticketId: record.ticketId,
        actorId: record.actorId,
        actorRole: record.actorRole,
        action: record.action,
        fromValue: record.fromValue ?? null,
        toValue: record.toValue ?? null,
        note: record.note ?? null,
        createdAt: new Date().toISOString(),
      };
      history.push(entry);
      return entry;
    },
    async listHistory(ticketId) {
      return history.filter((h) => h.ticketId === ticketId);
    },
    async logCommunicationDelivery(record) {
      const d: CommunicationDelivery = {
        id: `del-${deliveries.length + 1}`,
        ticketId: record.ticketId,
        userId: record.userId,
        channel: record.channel,
        recipient: record.recipient,
        templateKey: record.templateKey ?? null,
        status: record.status,
        providerMessageId: record.providerMessageId ?? null,
        errorMessage: record.errorMessage ?? null,
        metadata: record.metadata ?? {},
        createdAt: new Date().toISOString(),
      };
      deliveries.push(d);
      return d;
    },
    async listDeliveriesByTicket(ticketId) {
      return deliveries.filter((d) => d.ticketId === ticketId);
    },
    async listDeliveriesByUser(userId) {
      return deliveries.filter((d) => d.userId === userId);
    },
    async getDashboardMetrics() {
      return {
        openCount: tickets.filter((t) => t.status === 'open').length,
        inProgressCount: tickets.filter((t) => t.status === 'in_progress').length,
        awaitingCustomerCount: tickets.filter((t) => t.status === 'awaiting_customer').length,
        escalatedCount: tickets.filter((t) => t.status === 'escalated').length,
        resolvedCount: tickets.filter((t) => t.status === 'resolved').length,
        assignedToMeCount: 0,
        unassignedCount: 0,
        slaBreachedCount: 0,
        avgFirstResponseMinutes: null,
        avgResolutionMinutes: null,
      };
    },
    async listTicketsByUserId(userId) {
      return tickets.filter((t) => t.userId === userId);
    },
  };
};

const noopValidator: SupportReferenceValidatorPort = {
  async validateReferences(input) {
    return {
      orderId: input.orderId ?? null,
      paymentId: input.paymentId ?? null,
      returnId: input.returnId ?? null,
      disputeId: input.disputeId ?? null,
    };
  },
};

describe('Phase 16 — Customer Support & Communication System', () => {
  it('generates valid ticket numbers, SLA deadlines, and status transitions', () => {
    const num = generateTicketNumber(new Date('2026-12-19T10:00:00Z'));
    assert.match(num, /^SUP-20261219-[A-F0-9]{4}$/);

    const sla = computeSlaDueAt('urgent', new Date('2026-12-19T10:00:00Z'));
    assert.equal(sla, '2026-12-19T14:00:00.000Z');

    assert.equal(canTransitionSupportStatus('open', 'in_progress'), true);
    assert.equal(canTransitionSupportStatus('closed', 'resolved'), false);
    assert.equal(
      calculateResolutionTimeMinutes('2026-12-19T10:00:00Z', '2026-12-19T10:45:00Z'),
      45,
    );
  });

  it('creates guest ticket with tracking token and hides internal admin notes from guest & customer', async () => {
    const repo = createInMemorySupportRepo();
    const bus = createEventBus();
    const publishedEvents: string[] = [];
    bus.subscribe(SUPPORT_EVENTS.TICKET_CREATED, async () => {
      publishedEvents.push(SUPPORT_EVENTS.TICKET_CREATED);
    });

    const createTicket = createCreateSupportTicket({
      repository: repo,
      referenceValidator: noopValidator,
      eventBus: bus,
    });

    const { ticket, guestTrackingToken } = await createTicket({
      contactName: 'Guest Buyer',
      contactEmail: 'guest@example.com',
      category: 'payment_issue',
      subject: 'Payment deducted twice',
      description: 'My card was charged twice for order ORD-1001.',
      paymentId: 'pay-123',
    });

    assert.equal(ticket.priority, 'high');
    assert.ok(guestTrackingToken);
    assert.equal(publishedEvents.length, 1);

    const addMessage = createAddTicketMessage({ repository: repo, eventBus: bus });
    await addMessage({
      ticketId: ticket.id,
      senderId: 'admin-1',
      senderRole: 'admin',
      body: 'Internal check: verified duplicate charge on Razorpay.',
      isInternal: true,
    });
    await addMessage({
      ticketId: ticket.id,
      senderId: 'admin-1',
      senderRole: 'admin',
      body: 'We have initiated a refund for the duplicate charge.',
      isInternal: false,
    });

    const getGuestTicket = createGetGuestTicketByNumber(repo);
    const guestDetail = await getGuestTicket(ticket.ticketNumber, guestTrackingToken!);
    assert.equal(guestDetail.messages.length, 2); // initial + public admin reply
    assert.equal(guestDetail.messages.some((m) => m.isInternal), false);

    const getDetail = createGetTicketDetail(repo);
    const adminDetail = await getDetail({
      ticketId: ticket.id,
      requesterId: 'admin-1',
      requesterRole: 'admin',
    });
    assert.equal(adminDetail.messages.length, 3);
  });

  it('supports escalation, resolution summary, and status history tracking', async () => {
    const repo = createInMemorySupportRepo();
    const createTicket = createCreateSupportTicket({
      repository: repo,
      referenceValidator: noopValidator,
    });
    const { ticket } = await createTicket({
      userId: 'user-1',
      contactName: 'Asha',
      contactEmail: 'asha@example.com',
      category: 'refund_issue',
      subject: 'Refund delayed',
      description: 'Waiting for my refund for 7 days.',
    });

    const escalate = createEscalateSupportTicket({ repository: repo });
    const escalated = await escalate({
      ticketId: ticket.id,
      actorId: 'admin-1',
      reason: 'Beyond 5-day SLA',
    });
    assert.equal(escalated.status, 'escalated');
    assert.equal(escalated.priority, 'high');

    const resolve = createResolveSupportTicket({ repository: repo });
    const resolved = await resolve({
      ticketId: ticket.id,
      actorId: 'admin-1',
      resolutionSummary: 'Refund UTR issued to customer bank.',
    });
    assert.equal(resolved.status, 'resolved');
    assert.equal(typeof resolved.resolutionTimeMinutes, 'number');

    const history = await repo.listHistory(ticket.id);
    assert.deepEqual(
      history.map((h) => h.action),
      ['created', 'escalated', 'resolved'],
    );

    const updateStatus = createUpdateTicketStatus({ repository: repo });
    const closed = await updateStatus({
      ticketId: ticket.id,
      status: 'closed',
      actorId: 'admin-1',
    });
    assert.equal(closed.status, 'closed');
  });

  it('renders all 4 Phase 16 support email templates and handles disabled SMS/WhatsApp adapters', async () => {
    const createdEmail = renderEmailByTemplate('support/ticket-created', {
      customerName: 'Asha',
      ticketNumber: 'SUP-20261219-ABCD',
      subject: 'Order damaged',
      category: 'order_issue',
      priority: 'normal',
      trackingUrl: 'https://deedamart.com/support/track',
    });
    assert.ok(createdEmail.subject.includes('SUP-20261219-ABCD'));

    const replyEmail = renderEmailByTemplate('support/ticket-reply', {
      recipientName: 'Asha',
      ticketNumber: 'SUP-20261219-ABCD',
      subject: 'Order damaged',
      senderName: 'Deeda-Mart Support',
      messagePreview: 'Replacement shipped.',
      ticketUrl: 'https://deedamart.com/support/tickets/1',
    });
    assert.ok(replyEmail.html.includes('Replacement shipped.'));

    const escalatedEmail = renderEmailByTemplate('support/ticket-escalated', {
      ticketNumber: 'SUP-20261219-ABCD',
      subject: 'Order damaged',
      priority: 'high',
      reason: 'VIP SLA',
      adminUrl: 'https://deedamart.com/admin/support/1',
    });
    assert.ok(escalatedEmail.subject.includes('ESCALATED'));

    const resolvedEmail = renderEmailByTemplate('support/ticket-resolved', {
      customerName: 'Asha',
      ticketNumber: 'SUP-20261219-ABCD',
      subject: 'Order damaged',
      resolutionSummary: 'Replacement delivered.',
      ticketUrl: 'https://deedamart.com/support/tickets/1',
    });
    assert.ok(resolvedEmail.html.includes('Replacement delivered.'));

    const disabledSms = createMockSmsTransport(false);
    const smsRes = await disabledSms.sendSms({ to: '+919999999999', body: 'Test' });
    assert.equal(smsRes.skipped, true);

    const enabledMockSms = createMockSmsTransport(true);
    const smsOk = await enabledMockSms.sendSms({ to: '+919999999999', body: 'Test' });
    assert.equal(smsOk.delivered, true);

    const wa = createNoopWhatsAppTransport(false);
    const waRes = await wa.sendMessage({ to: '+919999999999', body: 'Test' });
    assert.equal(waRes.skipped, true);
  });
});
