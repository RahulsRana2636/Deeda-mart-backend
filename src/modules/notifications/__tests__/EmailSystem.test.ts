import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEventBus } from '../../../infrastructure/messaging/EventBus.js';
import { calculateNextRetryAt, type EmailJob } from '../domain/entities/EmailJob.js';
import type { EmailLogRepository } from '../application/ports/EmailLogRepository.js';
import type { EmailTransportPort } from '../application/ports/EmailTransportPort.js';
import { createSendNotificationEmail } from '../application/use-cases/SendNotificationEmail.js';
import { createEmailRetryWorker } from '../application/services/EmailRetryWorker.js';
import { createResendHttpTransport } from '../infrastructure/mail/ResendHttpTransport.js';
import { renderEmailByTemplate } from '../infrastructure/templates/templateRegistry.js';

describe('Email Notification System — Core Infrastructure', () => {
  it('EventBus isolates failing handlers and never throws back to publisher', async () => {
    const bus = createEventBus();
    let secondHandlerRan = false;

    bus.subscribe('test.event', async () => {
      throw new Error('SMTP connection refused');
    });
    bus.subscribe('test.event', async () => {
      secondHandlerRan = true;
    });

    await bus.publish({
      eventName: 'test.event',
      occurredOn: new Date(),
      payload: { ok: true },
    });

    assert.equal(secondHandlerRan, true);
  });

  it('ResendHttpTransport runs in dry-run mode when disabled or API key is missing', async () => {
    const transport = createResendHttpTransport({
      enabled: false,
      apiKey: '',
      fromName: 'Deeda-Mart',
      fromAddress: 'no-reply@colorverse.online',
    });

    const verified = await transport.verifyConnection();
    assert.equal(verified, false);

    const res = await transport.sendMail({
      to: 'buyer@example.com',
      subject: 'Test',
      html: '<p>Hello</p>',
      text: 'Hello',
    });
    assert.equal(res.dryRun, true);
    assert.ok(res.messageId?.startsWith('dry-run-'));
  });

  it('ResendHttpTransport sends HTML, text, and base64 PDF attachments over HTTPS', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ id: 're_msg_123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const transport = createResendHttpTransport(
      {
        enabled: true,
        apiKey: 're_test_key',
        fromName: 'Deeda-Mart',
        fromAddress: 'no-reply@colorverse.online',
      },
      mockFetch,
    );

    assert.equal(await transport.verifyConnection(), true);

    const pdfBytes = Buffer.from('%PDF-1.4 sample');
    const res = await transport.sendMail({
      to: 'buyer@example.com',
      subject: 'Invoice #INV-1',
      html: '<p>Attached invoice</p>',
      text: 'Attached invoice',
      attachments: [
        {
          filename: 'INV-1.pdf',
          content: pdfBytes,
          contentType: 'application/pdf',
        },
      ],
    });

    assert.equal(res.dryRun, false);
    assert.equal(res.messageId, 're_msg_123');
    assert.equal(capturedUrl, 'https://api.resend.com/emails');
    assert.equal(capturedInit?.method, 'POST');
    assert.equal(
      (capturedInit?.headers as Record<string, string>)?.Authorization,
      'Bearer re_test_key',
    );

    const payload = JSON.parse(String(capturedInit?.body));
    assert.equal(payload.from, '"Deeda-Mart" <no-reply@colorverse.online>');
    assert.equal(payload.to, 'buyer@example.com');
    assert.equal(payload.subject, 'Invoice #INV-1');
    assert.deepEqual(payload.attachments, [
      {
        filename: 'INV-1.pdf',
        content: pdfBytes.toString('base64'),
        content_type: 'application/pdf',
      },
    ]);
  });

  it('ResendHttpTransport throws descriptive error on non-2xx API responses', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: 'Invalid API key' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });

    const transport = createResendHttpTransport(
      {
        enabled: true,
        apiKey: 're_bad_key',
        fromName: 'Deeda-Mart',
        fromAddress: 'no-reply@colorverse.online',
      },
      mockFetch,
    );

    await assert.rejects(
      () =>
        transport.sendMail({
          to: 'buyer@example.com',
          subject: 'Test',
          html: '<p>Hello</p>',
          text: 'Hello',
        }),
      /Resend API error \(403\): Invalid API key/,
    );
  });

  it('SendNotificationEmail deduplicates by idempotencyKey and handles SMTP errors without throwing', async () => {
    const storedLogs = new Map<string, EmailJob>();
    let seq = 1;

    const repo: EmailLogRepository = {
      findById: async (id) => storedLogs.get(id) || null,
      findByIdempotencyKey: async (key) =>
        Array.from(storedLogs.values()).find((j) => j.idempotencyKey === key) || null,
      create: async (params) => {
        const id = `log-${seq++}`;
        const job: EmailJob = {
          id,
          eventName: params.eventName,
          recipientEmail: params.recipientEmail,
          recipientRole: params.recipientRole,
          templateName: params.templateName,
          subject: params.subject,
          payload: params.payload,
          status: 'pending',
          attempts: 0,
          maxAttempts: params.maxAttempts ?? 5,
          nextRetryAt: new Date().toISOString(),
          provider: 'resend',
          providerMessageId: null,
          lastError: null,
          idempotencyKey: params.idempotencyKey || null,
          correlationId: params.correlationId || null,
          sentAt: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        storedLogs.set(id, job);
        return job;
      },
      markSent: async (id, attempts, providerMessageId) => {
        const job = storedLogs.get(id);
        if (job) {
          job.status = 'sent';
          job.attempts = attempts;
          job.providerMessageId = providerMessageId;
        }
      },
      markFailed: async (id, attempts, errorMessage, nextRetryAt, deadLetter) => {
        const job = storedLogs.get(id);
        if (job) {
          job.status = deadLetter ? 'dead_letter' : 'failed';
          job.attempts = attempts;
          job.lastError = errorMessage;
          job.nextRetryAt = nextRetryAt;
        }
      },
      claimDueRetries: async () => [],
      resetForManualRetry: async () => null,
      findPaginated: async () => ({ logs: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    };

    let shouldFail = false;
    let sendCount = 0;
    const transport: EmailTransportPort = {
      verifyConnection: async () => true,
      sendMail: async () => {
        sendCount += 1;
        if (shouldFail) {
          throw new Error('535 Authentication failed');
        }
        return { messageId: `msg-${sendCount}` };
      },
    };

    const sendEmail = createSendNotificationEmail({
      emailLogRepository: repo,
      emailTransport: transport,
    });

    const first = await sendEmail({
      eventName: 'order.placed',
      recipientEmail: 'customer@example.com',
      recipientRole: 'customer',
      templateName: 'orders/order-confirmation',
      subject: 'Order Confirmed',
      html: '<p>Hi</p>',
      text: 'Hi',
      payload: {},
      idempotencyKey: 'order-conf:123',
    });
    assert.equal(first.status, 'sent');
    assert.equal(sendCount, 1);

    const duplicate = await sendEmail({
      eventName: 'order.placed',
      recipientEmail: 'customer@example.com',
      recipientRole: 'customer',
      templateName: 'orders/order-confirmation',
      subject: 'Order Confirmed',
      html: '<p>Hi</p>',
      text: 'Hi',
      payload: {},
      idempotencyKey: 'order-conf:123',
    });
    assert.equal(duplicate.status, 'skipped_duplicate');
    assert.equal(sendCount, 1);

    shouldFail = true;
    const failed = await sendEmail({
      eventName: 'order.placed',
      recipientEmail: 'customer@example.com',
      recipientRole: 'customer',
      templateName: 'orders/order-confirmation',
      subject: 'Order Confirmed',
      html: '<p>Hi</p>',
      text: 'Hi',
      payload: {},
      idempotencyKey: 'order-conf:456',
      maxAttempts: 3,
    });
    assert.equal(failed.status, 'failed');
    assert.equal(storedLogs.get(failed.emailLogId!)?.attempts, 1);
  });

  it('EmailRetryWorker retries failed jobs and transitions exhausted jobs to dead_letter', async () => {
    const jobs: EmailJob[] = [
      {
        id: 'retry-ok',
        eventName: 'auth.user_registered',
        recipientEmail: 'user@example.com',
        recipientRole: 'customer',
        templateName: 'auth/welcome',
        subject: 'Welcome',
        payload: { name: 'Asha', role: 'user', dashboardUrl: 'http://localhost:3000' },
        status: 'failed',
        attempts: 1,
        maxAttempts: 5,
        nextRetryAt: new Date(Date.now() - 1000).toISOString(),
        provider: 'resend',
        providerMessageId: null,
        lastError: 'timeout',
        idempotencyKey: 'w1',
        correlationId: 'u1',
        sentAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: 'retry-dead',
        eventName: 'auth.user_registered',
        recipientEmail: 'bad@example.com',
        recipientRole: 'customer',
        templateName: 'auth/welcome',
        subject: 'Welcome',
        payload: { name: 'Ravi', role: 'user', dashboardUrl: 'http://localhost:3000' },
        status: 'failed',
        attempts: 4,
        maxAttempts: 5,
        nextRetryAt: new Date(Date.now() - 1000).toISOString(),
        provider: 'resend',
        providerMessageId: null,
        lastError: 'timeout',
        idempotencyKey: 'w2',
        correlationId: 'u2',
        sentAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ];

    const repo: EmailLogRepository = {
      findById: async () => null,
      findByIdempotencyKey: async () => null,
      create: async () => null,
      markSent: async (id, attempts, msgId) => {
        const j = jobs.find((x) => x.id === id)!;
        j.status = 'sent';
        j.attempts = attempts;
        j.providerMessageId = msgId;
      },
      markFailed: async (id, attempts, err, nextRetryAt, deadLetter) => {
        const j = jobs.find((x) => x.id === id)!;
        j.status = deadLetter ? 'dead_letter' : 'failed';
        j.attempts = attempts;
        j.lastError = err;
        j.nextRetryAt = nextRetryAt;
      },
      claimDueRetries: async () => jobs,
      resetForManualRetry: async () => null,
      findPaginated: async () => ({ logs: [], total: 0, page: 1, limit: 20, totalPages: 1 }),
    };

    const transport: EmailTransportPort = {
      verifyConnection: async () => true,
      sendMail: async ({ to }) => {
        if (to === 'bad@example.com') {
          throw new Error('550 Mailbox unavailable');
        }
        return { messageId: 'recovered-1' };
      },
    };

    const worker = createEmailRetryWorker({
      emailLogRepository: repo,
      emailTransport: transport,
    });

    const processed = await worker.runOnce();
    assert.equal(processed, 2);
    assert.equal(jobs[0].status, 'sent');
    assert.equal(jobs[0].attempts, 2);
    assert.equal(jobs[1].status, 'dead_letter');
    assert.equal(jobs[1].attempts, 5);
  });

  it('calculateNextRetryAt schedules exponential backoff', () => {
    const base = new Date('2026-11-30T12:00:00.000Z');
    assert.equal(calculateNextRetryAt(1, base), '2026-11-30T12:01:00.000Z');
    assert.equal(calculateNextRetryAt(2, base), '2026-11-30T12:05:00.000Z');
    assert.equal(calculateNextRetryAt(3, base), '2026-11-30T12:15:00.000Z');
    assert.equal(calculateNextRetryAt(4, base), '2026-11-30T13:00:00.000Z');
  });

  it('All registered email templates render valid HTML/text and escape XSS payloads', () => {
    const samples: Array<[string, Record<string, unknown>]> = [
      ['auth/welcome', { name: '<script>alert(1)</script>', role: 'user', dashboardUrl: 'https://deedamart.com' }],
      ['auth/verify-email', { name: 'Asha', verificationUrl: 'https://deedamart.com/verify?t=abc' }],
      ['auth/reset-password', { name: 'Asha', resetUrl: 'https://deedamart.com/reset?t=abc' }],
      ['orders/order-confirmation', { customerName: 'Asha', orderNumber: 'ORD-1', orderId: 'o1', paymentMethod: 'cod', paymentStatus: 'unpaid', grandTotal: 500, currency: 'INR', shippingAddressText: 'Mumbai', items: [{ productName: 'Rice', quantity: 1, lineTotal: 500 }], orderUrl: 'https://deedamart.com/orders/o1' }],
      ['orders/order-accepted', { customerName: 'Asha', orderNumber: 'ORD-1', sellerOrderNumber: 'ORD-1-S01', shopName: 'Fresh Mart', currency: 'INR', items: [], orderUrl: 'https://deedamart.com/orders/o1' }],
      ['orders/order-rejected', { customerName: 'Asha', orderNumber: 'ORD-1', sellerOrderNumber: 'ORD-1-S01', shopName: 'Fresh Mart', currency: 'INR', items: [], orderUrl: 'https://deedamart.com/orders/o1', reason: 'Out of stock' }],
      ['orders/order-shipped', { customerName: 'Asha', orderNumber: 'ORD-1', sellerOrderNumber: 'ORD-1-S01', shopName: 'Fresh Mart', currency: 'INR', items: [], orderUrl: 'https://deedamart.com/orders/o1' }],
      ['orders/out-for-delivery', { customerName: 'Asha', orderNumber: 'ORD-1', sellerOrderNumber: 'ORD-1-S01', shopName: 'Fresh Mart', currency: 'INR', items: [], orderUrl: 'https://deedamart.com/orders/o1' }],
      ['orders/order-delivered', { customerName: 'Asha', orderNumber: 'ORD-1', sellerOrderNumber: 'ORD-1-S01', shopName: 'Fresh Mart', currency: 'INR', items: [], orderUrl: 'https://deedamart.com/orders/o1' }],
      ['orders/order-cancelled', { customerName: 'Asha', orderNumber: 'ORD-1', grandTotal: 500, currency: 'INR', orderUrl: 'https://deedamart.com/orders/o1' }],
      ['orders/review-reminder', { customerName: 'Asha', orderNumber: 'ORD-1', items: [{ productName: 'Rice', reviewUrl: 'https://deedamart.com/p/1' }], orderUrl: 'https://deedamart.com/orders/o1' }],
      ['payments/payment-success', { customerName: 'Asha', orderNumber: 'ORD-1', gatewayPaymentId: 'pay_1', amount: 500, currency: 'INR', orderUrl: 'https://deedamart.com/orders/o1' }],
      ['payments/payment-failed', { customerName: 'Asha', orderNumber: 'ORD-1', amount: 500, currency: 'INR', reason: 'Declined', checkoutUrl: 'https://deedamart.com/payment/failure' }],
      ['payments/refund-initiated', { recipientName: 'Asha', orderNumber: 'ORD-1', amount: 500, currency: 'INR', reason: 'Timeout', orderUrl: 'https://deedamart.com/orders/o1' }],
      ['payments/refund-confirmation', { recipientName: 'Asha', orderNumber: 'ORD-1', amount: 500, currency: 'INR', reason: 'Refunded', orderUrl: 'https://deedamart.com/orders/o1' }],
      ['shops/new-order', { sellerName: 'Vikram', shopName: 'Fresh Mart', sellerOrderNumber: 'ORD-1-S01', parentOrderNumber: 'ORD-1', customerName: 'Asha', paymentMethod: 'cod', paymentStatus: 'unpaid', totalAmount: 500, currency: 'INR', items: [], sellerDashboardUrl: 'https://deedamart.com/shopkeeper/orders' }],
      ['shops/order-cancelled', { sellerName: 'Vikram', shopName: 'Fresh Mart', sellerOrderNumber: 'ORD-1-S01', parentOrderNumber: 'ORD-1', totalAmount: 500, currency: 'INR', sellerDashboardUrl: 'https://deedamart.com/shopkeeper/orders' }],
      ['shops/low-stock', { sellerName: 'Vikram', productName: 'Rice', productId: 'p1', quantity: 2, threshold: 5, inventoryUrl: 'https://deedamart.com/shopkeeper/products/edit/p1' }],
      ['shops/settlement-completed', { sellerName: 'Vikram', shopName: 'Fresh Mart', amount: 5000, currency: 'INR', settledAt: '2026-11-30', dashboardUrl: 'https://deedamart.com/shopkeeper' }],
      ['shops/account-verification', { sellerName: 'Vikram', shopName: 'Fresh Mart', status: 'approved', dashboardUrl: 'https://deedamart.com/shopkeeper' }],
      ['returns/return-requested', { recipientName: 'Asha', orderNumber: 'ORD-1', shopName: 'Fresh Mart', reason: 'Damaged', items: [], currency: 'INR', actionUrl: 'https://deedamart.com/orders/o1' }],
      ['returns/return-status', { customerName: 'Asha', orderNumber: 'ORD-1', decision: 'approved', refundAmount: 500, currency: 'INR', orderUrl: 'https://deedamart.com/orders/o1' }],
      ['admin/shop-registration', { shopId: 's1', shopName: 'Fresh Mart', ownerName: 'Vikram', ownerEmail: 'v@example.com', adminUrl: 'https://deedamart.com/admin/shops' }],
      ['admin/webhook-failure', { eventId: 'evt_1', eventType: 'payment.captured', errorMessage: 'Mismatch', adminUrl: 'https://deedamart.com/admin' }],
      ['admin/refund-exception', { orderId: 'o1', reason: 'Gateway error', adminUrl: 'https://deedamart.com/admin' }],
      ['admin/shop-verification', { shopId: 's1', shopName: 'Fresh Mart', ownerName: 'Vikram', ownerEmail: 'v@example.com', adminUrl: 'https://deedamart.com/admin/shops' }],
      ['admin/disputed-order', { disputeId: 'd1', orderNumber: 'ORD-1', orderId: 'o1', reason: 'Chargeback', adminUrl: 'https://deedamart.com/admin' }],
      ['admin/platform-alert', { alertId: 'a1', severity: 'critical', title: 'Alert', message: 'Check system', adminUrl: 'https://deedamart.com/admin' }],
    ];

    for (const [templateName, payload] of samples) {
      const rendered = renderEmailByTemplate(templateName, payload);
      assert.ok(rendered.subject.length > 0, `${templateName} subject missing`);
      assert.ok(rendered.html.includes('Deeda-Mart'), `${templateName} html missing brand`);
      assert.ok(rendered.text.length > 0, `${templateName} text missing`);
    }

    const xssCheck = renderEmailByTemplate('auth/welcome', samples[0][1]);
    assert.equal(xssCheck.html.includes('<script>alert(1)</script>'), false);
    assert.ok(xssCheck.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  });
});
