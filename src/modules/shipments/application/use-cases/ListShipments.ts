import type { ShipmentRepository } from '../ports/ShipmentRepository.js';
import type { PaginatedShipmentsDTO, ShipmentDTO } from '../dto/ShipmentDTO.js';
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../../shared/errors/DomainErrors.js';

export interface ListShipmentsDependencies {
  shipmentRepository: ShipmentRepository;
}

export interface ListOrderShipmentsInput {
  orderId: string;
  userId: string;
  userRole: string;
}

export interface ListSellerShipmentsInput {
  userId: string;
  userRole: string;
  page?: number;
  limit?: number;
  status?: string;
  courierCode?: string;
  search?: string;
}

export interface ListShipmentsUseCase {
  getByOrderId(input: ListOrderShipmentsInput): Promise<ShipmentDTO[]>;
  getForSellerOrAdmin(input: ListSellerShipmentsInput): Promise<PaginatedShipmentsDTO>;
}

export const createListShipments = ({
  shipmentRepository,
}: ListShipmentsDependencies): ListShipmentsUseCase => {
  return {
    async getByOrderId(input: ListOrderShipmentsInput): Promise<ShipmentDTO[]> {
      if (!input.userId) {
        throw new UnauthorizedError('Authentication required.');
      }
      if (!input.orderId?.trim()) {
        throw new ValidationError('Order ID is required.');
      }

      const ownerId = await shipmentRepository.findOrderOwnerId(input.orderId.trim());
      if (!ownerId) {
        throw new NotFoundError(`Order ${input.orderId} not found.`);
      }

      const shipments = await shipmentRepository.findByOrderId(input.orderId.trim());
      if (input.userRole === 'admin') {
        return shipments;
      }
      if (input.userRole === 'shopkeeper') {
        return shipments.filter((s) => s.sellerId === input.userId);
      }
      if (ownerId !== input.userId) {
        throw new ForbiddenError('Access denied: you do not own this order.');
      }

      return shipments.map((s) => {
        const { sellerId: _omit, ...safeShipment } = s;
        return safeShipment;
      });
    },

    async getForSellerOrAdmin(input: ListSellerShipmentsInput): Promise<PaginatedShipmentsDTO> {
      if (!input.userId) {
        throw new UnauthorizedError('Authentication required.');
      }
      if (input.userRole !== 'shopkeeper' && input.userRole !== 'admin') {
        throw new ForbiddenError('Only sellers or admins can list shipments.');
      }

      const page = Math.max(1, Number(input.page || 1));
      const limit = Math.min(50, Math.max(1, Number(input.limit || 10)));

      return shipmentRepository.findPaginatedShipments({
        sellerId: input.userId,
        isAdmin: input.userRole === 'admin',
        page,
        limit,
        status: input.status,
        courierCode: input.courierCode,
        search: input.search,
      });
    },
  };
};
