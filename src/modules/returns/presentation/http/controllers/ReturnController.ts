import type { Response, NextFunction } from 'express';
import type { RequestWithUser } from '../../../../auth/presentation/http/middleware/authMiddleware.js';
import type { CreateReturnRequestUseCase } from '../../../application/use-cases/CreateReturnRequest.js';
import type { ReviewReturnRequestUseCase } from '../../../application/use-cases/ReviewReturnRequest.js';
import type { ProcessReturnStepUseCase } from '../../../application/use-cases/ProcessReturnStep.js';
import type { GetReturnsUseCase } from '../../../application/use-cases/GetReturns.js';
import { UnauthorizedError } from '../../../../../shared/errors/DomainErrors.js';

export interface ReturnControllerDependencies {
  createReturnRequest: CreateReturnRequestUseCase;
  reviewReturnRequest: ReviewReturnRequestUseCase;
  processReturnStep: ProcessReturnStepUseCase;
  getReturns: GetReturnsUseCase;
}

export interface ReturnController {
  createReturn(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getMyReturns(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getSellerReturns(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getAdminReturns(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  getReturnById(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  reviewReturn(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
  processStep(req: RequestWithUser, res: Response, next: NextFunction): Promise<void>;
}

export const createReturnController = ({
  createReturnRequest,
  reviewReturnRequest,
  processReturnStep,
  getReturns,
}: ReturnControllerDependencies): ReturnController => ({
  async createReturn(req, res, next) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const headerKey = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];
      const idempotencyKey =
        typeof headerKey === 'string' && headerKey.trim()
          ? headerKey.trim()
          : req.body?.idempotencyKey;

      const result = await createReturnRequest({
        orderId: req.body.orderId,
        sellerOrderId: req.body.sellerOrderId,
        customerId: userId,
        userRole: req.user?.role || 'user',
        resolutionType: req.body.resolutionType || 'refund',
        reasonCode: req.body.reasonCode,
        reasonDetails: req.body.reasonDetails,
        items: req.body.items,
        evidence: req.body.evidence,
        payoutDestination: req.body.payoutDestination,
        idempotencyKey,
      });

      res.status(result.isIdempotentReplay ? 200 : 201).json({
        success: true,
        message: result.isIdempotentReplay
          ? 'Return request already submitted'
          : 'Return request submitted successfully',
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },

  async getMyReturns(req, res, next) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const data = await getReturns.getCustomerReturns(userId, {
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

  async getSellerReturns(req, res, next) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const data = await getReturns.getSellerReturns(userId, req.user?.role || '', {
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

  async getAdminReturns(req, res, next) {
    try {
      const data = await getReturns.getAdminReturns(req.user?.role || '', {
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

  async getReturnById(req, res, next) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const data = await getReturns.getReturnById(
        String(req.params.returnId),
        userId,
        req.user?.role || '',
      );

      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },

  async reviewReturn(req, res, next) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const data = await reviewReturnRequest({
        returnId: String(req.params.returnId),
        actorId: userId,
        actorRole: req.user?.role || '',
        decision: req.body.decision,
        rejectionReason: req.body.rejectionReason,
        sellerNotes: req.body.sellerNotes,
        overrideReason: req.body.overrideReason,
        approvedRefundAmount:
          req.body.approvedRefundAmount !== undefined
            ? Number(req.body.approvedRefundAmount)
            : undefined,
      });

      res.status(200).json({
        success: true,
        message: `Return request ${req.body.decision.replace(/_/g, ' ')}`,
        data,
      });
    } catch (error) {
      next(error);
    }
  },

  async processStep(req, res, next) {
    try {
      const userId = req.user?.id;
      if (!userId) throw new UnauthorizedError('Authentication required');

      const headerKey = req.headers['idempotency-key'] || req.headers['Idempotency-Key'];
      const idempotencyKey =
        typeof headerKey === 'string' && headerKey.trim()
          ? headerKey.trim()
          : req.body?.idempotencyKey;

      const data = await processReturnStep({
        returnId: String(req.params.returnId),
        actorId: userId,
        actorRole: req.user?.role || '',
        action: req.body.action,
        reverseCourierName: req.body.reverseCourierName,
        reverseTrackingNumber: req.body.reverseTrackingNumber,
        inspectionCondition: req.body.inspectionCondition,
        inspectionNotes: req.body.inspectionNotes,
        replacementNotes: req.body.replacementNotes,
        courierCode: req.body.courierCode,
        serviceType: req.body.serviceType,
        triggerRefundOnInspect: req.body.triggerRefundOnInspect,
        restockOverride: req.body.restockOverride,
        refundAmount:
          req.body.refundAmount !== undefined ? Number(req.body.refundAmount) : undefined,
        notes: req.body.notes,
        idempotencyKey,
      });

      res.status(200).json({
        success: true,
        message: 'Return status updated successfully',
        data,
      });
    } catch (error) {
      next(error);
    }
  },
});
