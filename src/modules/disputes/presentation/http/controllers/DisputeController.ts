import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { CreateDisputeUseCase } from '../../../application/use-cases/CreateDispute.js';
import type { GetDisputesUseCase } from '../../../application/use-cases/GetDisputes.js';
import type { AddDisputeMessageUseCase } from '../../../application/use-cases/AddDisputeMessage.js';
import type { ResolveDisputeUseCase } from '../../../application/use-cases/ResolveDispute.js';
import { UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';

export interface DisputeControllerDependencies {
  createDispute: CreateDisputeUseCase;
  getDisputes: GetDisputesUseCase;
  addDisputeMessage: AddDisputeMessageUseCase;
  resolveDispute: ResolveDisputeUseCase;
}

export interface DisputeController {
  createDispute(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getMyDisputes(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getSellerDisputes(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getAdminDisputes(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getDisputeById(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  addMessage(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  resolveDispute(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
}

export const createDisputeController = ({
  createDispute,
  getDisputes,
  addDisputeMessage,
  resolveDispute,
}: DisputeControllerDependencies): DisputeController => ({
  async createDispute(req, res, next) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const headerKey = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];
      const idempotencyKey =
        typeof headerKey === 'string' && headerKey.trim()
          ? headerKey.trim()
          : req.body?.idempotencyKey;

      const data = await createDispute({
        orderId: req.body.orderId,
        sellerOrderId: req.body.sellerOrderId,
        returnRequestId: req.body.returnRequestId,
        refundId: req.body.refundId,
        customerId: userId,
        userRole: req.user?.role || 'user',
        category: req.body.category,
        title: req.body.title,
        description: req.body.description,
        claimedAmount:
          req.body.claimedAmount !== undefined ? Number(req.body.claimedAmount) : undefined,
        priority: req.body.priority,
        evidence: req.body.evidence,
        idempotencyKey,
      });

      res.status(data.isIdempotentReplay ? 200 : 201).json({
        success: true,
        message: data.isIdempotentReplay ? 'Dispute already opened' : 'Dispute raised successfully',
        data,
      });
    } catch (error) {
      next(error);
    }
  },

  async getMyDisputes(req, res, next) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');
      const data = await getDisputes.getCustomerDisputes(userId, {
        status: req.query.status as string | undefined,
        priority: req.query.priority as string | undefined,
        search: req.query.search as string | undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  async getSellerDisputes(req, res, next) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');
      const data = await getDisputes.getSellerDisputes(userId, req.user?.role || '', {
        status: req.query.status as string | undefined,
        priority: req.query.priority as string | undefined,
        search: req.query.search as string | undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  async getAdminDisputes(req, res, next) {
    try {
      const data = await getDisputes.getAdminDisputes(req.user?.role || '', {
        status: req.query.status as string | undefined,
        priority: req.query.priority as string | undefined,
        search: req.query.search as string | undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  async getDisputeById(req, res, next) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');
      const data = await getDisputes.getDisputeById(
        String(req.params.disputeId),
        userId,
        req.user?.role || '',
      );
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  async addMessage(req, res, next) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');
      const data = await addDisputeMessage({
        disputeId: String(req.params.disputeId),
        senderId: userId,
        senderRole: req.user?.role || 'user',
        message: req.body.message,
        isInternalAdminNote: Boolean(req.body.isInternalAdminNote),
        evidence: req.body.evidence,
      });
      res.status(200).json({ success: true, message: 'Message added', data });
    } catch (error) {
      next(error);
    }
  },

  async resolveDispute(req, res, next) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const headerKey = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];
      const idempotencyKey =
        typeof headerKey === 'string' && headerKey.trim()
          ? headerKey.trim()
          : req.body?.idempotencyKey;

      const data = await resolveDispute({
        disputeId: String(req.params.disputeId),
        adminId: userId,
        adminRole: req.user?.role || '',
        outcome: req.body.outcome,
        resolutionNotes: req.body.resolutionNotes,
        resolvedAmount:
          req.body.resolvedAmount !== undefined ? Number(req.body.resolvedAmount) : undefined,
        overrideReturnDecision: Boolean(req.body.overrideReturnDecision),
        issueRefund: req.body.issueRefund,
        restock: Boolean(req.body.restock),
        idempotencyKey,
      });

      res.status(200).json({
        success: true,
        message: 'Dispute resolved successfully',
        data,
      });
    } catch (error) {
      next(error);
    }
  },
});
