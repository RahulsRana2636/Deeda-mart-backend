import type { ReviewRepository } from '../ports/ReviewRepository.js';
import { UnauthorizedError, ValidationError } from '../../../../shared/errors/DomainErrors.js';

export type ToggleHelpfulVoteUseCase = (params: {
  reviewId: string;
  userId: string;
}) => Promise<{ reviewId: string; helpfulCount: number; userVoted: boolean }>;

export const createToggleHelpfulVote = (
  reviewRepository: ReviewRepository,
): ToggleHelpfulVoteUseCase => {
  return async ({ reviewId, userId }) => {
    if (!userId?.trim()) {
      throw new UnauthorizedError('Authentication required to vote on reviews.');
    }
    if (!reviewId?.trim()) {
      throw new ValidationError('Review ID is required.');
    }
    return reviewRepository.toggleHelpfulVoteAtomically(reviewId.trim(), userId.trim());
  };
};
