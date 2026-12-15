import type {
  AdminAuditLogEntry,
  AdminMarketplaceAnalytics,
  PlatformSettings,
  PlatformSettingsAuditLog,
  PlatformSettingsUpdateInput,
  ShopkeeperSummary,
} from '../../domain/entities/AdminEntities.js';

export interface RecordAdminAuditLogInput {
  actorId: string | null;
  module: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  previousState?: Record<string, unknown> | null;
  newState?: Record<string, unknown> | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AdminRepository {
  getMarketplaceAnalytics(params: {
    dateFrom?: string;
    dateTo?: string;
  }): Promise<AdminMarketplaceAnalytics>;

  listShopkeepers(params: {
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    items: ShopkeeperSummary[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }>;
  getShopkeeperDetail(userId: string): Promise<ShopkeeperSummary | null>;

  getPlatformSettings(): Promise<PlatformSettings>;
  updatePlatformSettings(
    actorId: string,
    patch: PlatformSettingsUpdateInput,
  ): Promise<PlatformSettings>;
  listPlatformSettingsAuditLogs(limit?: number): Promise<PlatformSettingsAuditLog[]>;

  recordAuditLog(entry: RecordAdminAuditLogInput): Promise<void>;
  listAuditLogs(params: {
    module?: string;
    entityType?: string;
    entityId?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    items: AdminAuditLogEntry[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }>;
}
