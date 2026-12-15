import type { EmailLogRepository, PaginatedEmailLogs } from '../ports/EmailLogRepository.js';
import type { GetEmailLogsQuery } from '../dto/EmailNotificationDTO.js';

export interface GetEmailLogsDependencies {
  emailLogRepository: EmailLogRepository;
}

export type GetEmailLogsUseCase = (query: GetEmailLogsQuery) => Promise<PaginatedEmailLogs>;

export const createGetEmailLogs = ({
  emailLogRepository,
}: GetEmailLogsDependencies): GetEmailLogsUseCase => {
  return async (query: GetEmailLogsQuery): Promise<PaginatedEmailLogs> => {
    return emailLogRepository.findPaginated(query);
  };
};
