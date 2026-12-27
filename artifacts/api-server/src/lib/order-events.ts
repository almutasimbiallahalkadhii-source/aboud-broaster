import { EventEmitter } from "node:events";

export interface OrderEventPayload {
  orderId: number;
  orderNumber?: number | null;
  status?: string;
}

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(0);

export function emitNewOrder(payload: OrderEventPayload): void {
  orderEvents.emit("new-order", payload);
}

export function emitOrderUpdated(payload: OrderEventPayload): void {
  orderEvents.emit("order-updated", payload);
}
