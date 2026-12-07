import { forwardRef, Inject, Logger } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { DeliveryService } from './delivery.service';

@WebSocketGateway({ cors: { origin: '*' } })
export class DeliveryGateway {
  private readonly logger = new Logger(DeliveryGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(
    @Inject(forwardRef(() => DeliveryService))
    private readonly deliveryService: DeliveryService,
  ) {}

  @SubscribeMessage('subscribe:order')
  handleSubscribeOrder(@MessageBody() data: { orderId: string }, @ConnectedSocket() client: Socket) {
    if (data?.orderId) {
      client.join(`order:${data.orderId}`);
      this.logger.log(`Client ${client.id} subscribed to order:${data.orderId}`);
      return { subscribed: true, orderId: data.orderId };
    }
    return { subscribed: false };
  }

  @SubscribeMessage('driver:location')
  async handleDriverLocation(@MessageBody() data: { orderId: string; lat: number; lng: number }) {
    if (!data?.orderId || data.lat === undefined || data.lng === undefined) {
      return { ok: false };
    }
    const updated = await this.deliveryService.updateLocation(data.orderId, Number(data.lat), Number(data.lng));
    return { ok: true, delivery: updated };
  }

  emitToOrder(orderId: string, event: string, payload: any) {
    if (this.server) {
      this.server.to(`order:${orderId}`).emit(event, payload);
      this.server.emit(event, payload);
    }
  }
}
