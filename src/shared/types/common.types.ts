export interface PaginationParams {
  page: number;
  limit: number;
}

export interface PaginatedResult<T> {
  data: T[];
  pagination: {
    totalProducts?: number;
    total?: number;
    totalPages: number;
    currentPage: number;
    limit: number;
  };
}

export interface AuthenticatedUserPayload {
  id: string;
  role: string;
  sessionId?: string;
  tokenType?: 'access' | 'socket';
  emailVerified?: boolean;
}
