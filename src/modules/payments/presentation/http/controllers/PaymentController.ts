import type { Request, Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { InitiatePaymentUseCase } from '../../../application/use-cases/InitiatePayment.js';
import type { VerifyPaymentUseCase } from '../../../application/use-cases/VerifyPayment.js';
import type { AbortPaymentUseCase } from '../../../application/use-cases/AbortPayment.js';
import type { TimeoutPaymentUseCase } from '../../../application/use-cases/TimeoutPayment.js';
import type { HandlePaymentWebhookUseCase } from '../../../application/use-cases/HandlePaymentWebhook.js';
import type { ProcessOrderRefundUseCase } from '../../../application/use-cases/ProcessOrderRefund.js';
import type { RefundLifecycleUseCases } from '../../../application/use-cases/RefundLifecycleUseCases.js';
import { UnauthorizedError, ValidationError } from '../../../../../shared/errors/DomainErrors.js';
import { logger } from '../../../../../shared/logger/Logger.js';

export interface PaymentControllerDependencies {
  initiatePayment: InitiatePaymentUseCase;
  verifyPayment?: VerifyPaymentUseCase;
  abortPayment?: AbortPaymentUseCase;
  timeoutPayment?: TimeoutPaymentUseCase;
  handlePaymentWebhook?: HandlePaymentWebhookUseCase;
  processOrderRefund?: ProcessOrderRefundUseCase;
  refundLifecycle?: RefundLifecycleUseCases;
}

export interface PaymentController {
  initiatePayment(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  verifyPayment(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  abortPayment(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  timeoutPayment(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  handleWebhook(req: Request, res: Response, next: NextFunction): Promise<void>;
  processRefund?(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  requestCustomerRefund?(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getMyRefunds?(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getAdminRefunds?(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getRefundById?(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getRefundAuditLogs?(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  retryRefundException?(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  syncGatewayRefundStatus?(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  resolveManualRefund?(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getSellerLedger?(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
}

export const createPaymentController = ({
  initiatePayment,
  verifyPayment,
  abortPayment,
  timeoutPayment,
  handlePaymentWebhook,
  processOrderRefund,
  refundLifecycle,
}: PaymentControllerDependencies): PaymentController => {
  return {
    async initiatePayment(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        const userId = req.user?.id;
        if (!userId) {
          throw new UnauthorizedError('Authentication required to initiate payment');
        }

        const { orderId, paymentMethod } = req.body;
        const idempotencyKey = (req.headers['idempotency-key'] ||
          req.headers['Idempotency-Key'] ||
          req.body.idempotencyKey) as string | undefined;

        const result = await initiatePayment({
          orderId,
          userId,
          paymentMethod,
          idempotencyKey,
        });

        res.status(200).json({
          success: true,
          message: 'Payment initiated successfully',
          data: result,
        });
      } catch (error) {
        next(error);
      }
    },

    async verifyPayment(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!verifyPayment) {
          throw new ValidationError('Verify payment is not enabled');
        }

        const userId = req.user?.id;
        if (!userId) {
          throw new UnauthorizedError('Authentication required to verify payment');
        }

        const { orderId, gatewayOrderId, gatewayPaymentId, signature } = req.body;

        const result = await verifyPayment({
          orderId,
          userId,
          gatewayOrderId,
          gatewayPaymentId,
          signature,
        });

        res.status(200).json({
          success: true,
          message: 'Payment verified and order placed successfully',
          data: result,
        });
      } catch (error) {
        next(error);
      }
    },

    async abortPayment(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!abortPayment) {
          throw new ValidationError('Abort payment is not enabled');
        }

        const userId = req.user?.id;
        if (!userId) {
          throw new UnauthorizedError('Authentication required to abort payment');
        }

        const { orderId, gatewayOrderId } = req.body;

        const result = await abortPayment({
          orderId,
          userId,
          gatewayOrderId,
        });

        res.status(200).json({
          success: true,
          message: result.message,
          data: result,
        });
      } catch (error) {
        next(error);
      }
    },

    async timeoutPayment(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!timeoutPayment) {
          throw new ValidationError('Timeout payment is not enabled');
        }

        const userId = req.user?.id;
        if (!userId) {
          throw new UnauthorizedError('Authentication required to expire payment');
        }

        const { orderId, gatewayOrderId, failureCode, failureMessage } = req.body;

        const result = await timeoutPayment({
          orderId,
          userId,
          gatewayOrderId,
          failureCode,
          failureMessage,
        });

        res.status(200).json({
          success: true,
          message: result.message,
          data: result,
        });
      } catch (error) {
        next(error);
      }
    },

    async handleWebhook(req: Request, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!handlePaymentWebhook) {
          res.status(200).json({ status: 'ignored' });
          return;
        }

        const signatureHeader = (req.headers['x-razorpay-signature'] ||
          req.headers['X-Razorpay-Signature']) as string | undefined;

        const eventIdHeader = (req.headers['x-razorpay-event-id'] ||
          req.headers['X-Razorpay-Event-Id']) as string | undefined;

        const rawBody = (req as any).rawBody;

        if (!rawBody) {
          throw new ValidationError(
            'Raw request body is required for cryptographic webhook signature verification',
          );
        }

        if (!signatureHeader || signatureHeader.trim() === '') {
          throw new ValidationError(
            'Missing X-Razorpay-Signature header on webhook request',
          );
        }

        logger.info('Received Razorpay webhook event', {
          event: req.body?.event,
          eventIdHeader: eventIdHeader || null,
          hasSignatureHeader: true,
          hasRawBody: true,
        });

        const result = await handlePaymentWebhook({
          rawBody,
          signatureHeader: signatureHeader.trim(),
          eventIdHeader: eventIdHeader?.trim(),
        });

        res.status(200).json({
          status: 'ok',
          data: result,
        });
      } catch (error) {
        next(error);
      }
    },

    async processRefund(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!processOrderRefund) {
          throw new ValidationError('Refund processing is not enabled');
        }

        const actorId = req.user?.id;
        const actorRole = req.user?.role || '';
        if (!actorId) {
          throw new UnauthorizedError('Authentication required to process refund');
        }

        const headerKey = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];
        const idempotencyKey =
          typeof headerKey === 'string' && headerKey.trim()
            ? headerKey.trim()
            : req.body?.idempotencyKey;

        const result = await processOrderRefund({
          orderId: req.body.orderId,
          sellerOrderId: req.body.sellerOrderId,
          items: req.body.items,
          restock: req.body.restock !== false,
          refundAmount: req.body.refundAmount,
          reason: req.body.reason || 'Customer refund processed',
          idempotencyKey,
          movementType: req.body.movementType,
          actorId,
          actorRole,
        });

        res.status(200).json({
          success: true,
          message: result.isIdempotentReplay ? 'Refund already recorded' : 'Refund processed successfully',
          data: result,
        });
      } catch (error) {
        next(error);
      }
    },

    async requestCustomerRefund(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!refundLifecycle) throw new ValidationError('Refund lifecycle is not enabled');
        const userId = req.user?.id;
        if (!userId) throw new UnauthorizedError('Authentication required');

        const headerKey = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];
        const idempotencyKey =
          typeof headerKey === 'string' && headerKey.trim()
            ? headerKey.trim()
            : req.body?.idempotencyKey;

        const data = await refundLifecycle.requestCustomerRefund({
          customerId: userId,
          orderId: req.body.orderId,
          sellerOrderId: req.body.sellerOrderId,
          returnRequestId: req.body.returnRequestId,
          items: req.body.items,
          refundAmount: req.body.refundAmount,
          refundChannel: req.body.refundChannel,
          payoutDestination: req.body.payoutDestination,
          reason: req.body.reason,
          idempotencyKey,
        });

        res.status(data.isIdempotentReplay ? 200 : 201).json({
          success: true,
          message: data.isIdempotentReplay ? 'Refund already recorded' : 'Refund request submitted',
          data,
        });
      } catch (error) {
        next(error);
      }
    },

    async getMyRefunds(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!refundLifecycle) throw new ValidationError('Refund lifecycle is not enabled');
        const userId = req.user?.id;
        if (!userId) throw new UnauthorizedError('Authentication required');

        const data = await refundLifecycle.getCustomerRefunds(userId, {
          status: req.query.status as string | undefined,
          search: req.query.search as string | undefined,
          page: req.query.page ? Number(req.query.page) : undefined,
          limit: req.query.limit ? Number(req.query.limit) : undefined,
        });
        res.status(200).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },

    async getAdminRefunds(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!refundLifecycle) throw new ValidationError('Refund lifecycle is not enabled');
        const data = await refundLifecycle.getAdminRefunds(req.user?.role || '', {
          status: req.query.status as string | undefined,
          orderId: req.query.orderId as string | undefined,
          search: req.query.search as string | undefined,
          page: req.query.page ? Number(req.query.page) : undefined,
          limit: req.query.limit ? Number(req.query.limit) : undefined,
        });
        res.status(200).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },

    async getRefundById(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!refundLifecycle) throw new ValidationError('Refund lifecycle is not enabled');
        const userId = req.user?.id;
        if (!userId) throw new UnauthorizedError('Authentication required');
        const data = await refundLifecycle.getRefundById(
          String(req.params.refundId),
          userId,
          req.user?.role || '',
        );
        res.status(200).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },

    async getRefundAuditLogs(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!refundLifecycle) throw new ValidationError('Refund lifecycle is not enabled');
        const data = await refundLifecycle.getRefundAuditLogs(req.user?.role || '', {
          refundId: req.query.refundId as string | undefined,
          orderId: req.query.orderId as string | undefined,
          page: req.query.page ? Number(req.query.page) : undefined,
          limit: req.query.limit ? Number(req.query.limit) : undefined,
        });
        res.status(200).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },

    async retryRefundException(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!refundLifecycle) throw new ValidationError('Refund lifecycle is not enabled');
        const userId = req.user?.id;
        if (!userId) throw new UnauthorizedError('Authentication required');
        const data = await refundLifecycle.retryRefundException({
          refundId: String(req.params.refundId),
          actorId: userId,
          actorRole: req.user?.role || '',
          notes: req.body?.notes,
        });
        res.status(200).json({ success: true, message: 'Refund retry succeeded', data });
      } catch (error) {
        next(error);
      }
    },

    async syncGatewayRefundStatus(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!refundLifecycle) throw new ValidationError('Refund lifecycle is not enabled');
        const userId = req.user?.id;
        if (!userId) throw new UnauthorizedError('Authentication required');
        const data = await refundLifecycle.syncGatewayRefundStatus({
          refundId: String(req.params.refundId),
          actorId: userId,
          actorRole: req.user?.role || '',
          notes: req.body?.notes,
        });
        const settled = data?.status === 'succeeded';
        res.status(200).json({
          success: true,
          message: settled
            ? 'Refund confirmed as settled and order status updated'
            : `Gateway refund is still ${data?.status || 'pending'}`,
          data,
        });
      } catch (error) {
        next(error);
      }
    },

    async resolveManualRefund(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!refundLifecycle) throw new ValidationError('Refund lifecycle is not enabled');
        const userId = req.user?.id;
        if (!userId) throw new UnauthorizedError('Authentication required');
        const data = await refundLifecycle.resolveManualRefund({
          refundId: String(req.params.refundId),
          actorId: userId,
          actorRole: req.user?.role || '',
          manualPayoutReference: req.body.manualPayoutReference,
          notes: req.body?.notes,
          restock: Boolean(req.body?.restock),
        });
        res.status(200).json({ success: true, message: 'Manual refund settlement recorded', data });
      } catch (error) {
        next(error);
      }
    },

    async getSellerLedger(req: RequestWithUser, res: Response, next: NextFunction): Promise<void> {
      try {
        if (!refundLifecycle) throw new ValidationError('Refund lifecycle is not enabled');
        const userId = req.user?.id;
        if (!userId) throw new UnauthorizedError('Authentication required');
        const data = await refundLifecycle.getSellerBalancesAndLedger({
          actorId: userId,
          actorRole: req.user?.role || '',
          shopId: req.query.shopId as string | undefined,
          page: req.query.page ? Number(req.query.page) : undefined,
          limit: req.query.limit ? Number(req.query.limit) : undefined,
        });
        res.status(200).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  };
};
