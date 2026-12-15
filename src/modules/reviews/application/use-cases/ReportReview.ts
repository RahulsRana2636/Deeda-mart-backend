import type { ReviewRepository } from '../ports/ReviewRepository.js';
import type { IEventBus } from '../../../../infrastructure/messaging/EventBus.js';
import type { ReportReviewInputDTO, ReportReviewResultDTO } from '../dto/ReviewDTO.js';
import { REVIEW_REPORT_REASONS } from '../../domain/entities/ReviewTypes.js';
import {
  NOTIFICATION_EVENTS,
  createDomainEvent,
} from '../../../notifications/domain/events/NotificationEvents.js';
import { UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export interface ReportReviewDependencies {
  reviewRepository: ReviewRepository;
  eventBus?: IEventBus;
  autoFlagThreshold?: number;
}

export type ReportReviewUseCase = (input: ReportReviewInputDTO) => Promise<ReportReviewResultDTO>;

export const createReportReview = ({
  reviewRepository,
  eventBus,
  autoFlagThreshold = 3,
}: ReportReviewDependencies): ReportReviewUseCase => {
  return async (input) => {
    if (!input.reporterId?.trim()) {
      throw new UnauthorizedError('Authentication required to report a review.');
    }
    if (input.reviewType !== 'product' && input.reviewType !== 'shop') {
      throw new ValidationError('reviewType must be product or shop.');
    }
    if (!input.reviewId?.trim()) {
      throw new ValidationError('Review ID is required.');
    }
    if (!REVIEW_REPORT_REASONS.includes(input.reason)) {
      throw new ValidationError('Invalid report reason.');
    }

    const result = await reviewRepository.reportReviewAtomically({
      reviewType: input.reviewType,
      reviewId: input.reviewId.trim(),
      reporterId: input.reporterId.trim(),
      reporterRole: input.reporterRole || 'user',
      reason: input.reason,
      details: input.details?.trim() || null,
      autoFlagThreshold,
    });

    eventBus?.publishAsync(
      createDomainEvent(NOTIFICATION_EVENTS.REVIEW_REPORTED, {
        reportId: result.reportId,
        reviewType: result.reviewType,
        reviewId: result.reviewId,
        reporterId: input.reporterId.trim(),
        reporterRole: input.reporterRole || 'user',
        reason: input.reason,
        reportCount: result.reportCount,
        autoFlagged: result.autoFlagged,
      }),
    );

    return result;
  };
};
