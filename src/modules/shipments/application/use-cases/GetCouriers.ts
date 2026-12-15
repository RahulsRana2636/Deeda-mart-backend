import { SUPPORTED_COURIERS, type CourierDefinition } from '../../domain/entities/Shipment.js';

export type GetCouriersUseCase = () => CourierDefinition[];

export const createGetCouriers = (): GetCouriersUseCase => {
  return () => Object.values(SUPPORTED_COURIERS);
};
