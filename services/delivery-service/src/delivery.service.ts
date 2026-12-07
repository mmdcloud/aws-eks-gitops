import {
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as amqp from 'amqplib';
import { randomUUID } from 'crypto';
import { Driver } from './entities/driver.entity';
import { Delivery } from './entities/delivery.entity';
import { DeliveryGateway } from './delivery.gateway';

const EXCHANGE_NAME = 'food.events';
const ORDER_READY_QUEUE = 'delivery.order.ready.queue';

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

@Injectable()
export class DeliveryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeliveryService.name);
  private connection: amqp.Connection | null = null;
  private channel: amqp.Channel | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private isShuttingDown = false;

  constructor(
    @InjectRepository(Driver) private driverRepo: Repository<Driver>,
    @InjectRepository(Delivery) private deliveryRepo: Repository<Delivery>,
    @Inject(forwardRef(() => DeliveryGateway))
    private readonly gateway: DeliveryGateway,
  ) {}

  async onModuleInit() {
    await this.seedDefaultDrivers();
    this.connectRabbitMQ();
  }

  async onModuleDestroy() {
    this.isShuttingDown = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    try {
      await this.channel?.close();
      await this.connection?.close();
    } catch {
      // ignore cleanup errors
    }
  }

  private async seedDefaultDrivers() {
    const count = await this.driverRepo.count();
    if (count === 0) {
      await this.driverRepo.save([
        { name: 'Alex Rider', phone: '+1-555-0101', vehicleType: 'E-BIKE', lat: 37.7755, lng: -122.418, status: 'AVAILABLE' },
        { name: 'Maya Lin', phone: '+1-555-0102', vehicleType: 'SCOOTER', lat: 37.781, lng: -122.411, status: 'AVAILABLE' },
        { name: 'Carlos Vega', phone: '+1-555-0103', vehicleType: 'CAR', lat: 37.768, lng: -122.429, status: 'AVAILABLE' },
      ]);
      this.logger.log('Seeded 3 default drivers into delivery_db');
    }
  }

  private async connectRabbitMQ() {
    if (this.isShuttingDown) return;
    const rabbitUrl = process.env.RABBITMQ_URL || 'amqp://guest:guest@rabbitmq:5672';
    try {
      this.connection = await amqp.connect(rabbitUrl);
      this.connection.on('close', () => {
        if (!this.isShuttingDown) {
          this.logger.warn('RabbitMQ connection closed. Reconnecting in 3s...');
          this.reconnectTimer = setTimeout(() => this.connectRabbitMQ(), 3000);
        }
      });
      this.connection.on('error', (err) => {
        this.logger.error(`RabbitMQ error: ${err.message}`);
      });

      this.channel = await this.connection.createChannel();
      await this.channel.assertExchange(EXCHANGE_NAME, 'topic', { durable: true });
      await this.channel.assertQueue(ORDER_READY_QUEUE, { durable: true });
      await this.channel.bindQueue(ORDER_READY_QUEUE, EXCHANGE_NAME, 'order.ready');

      await this.channel.consume(ORDER_READY_QUEUE, async (msg) => {
        if (!msg) return;
        try {
          const event = JSON.parse(msg.content.toString());
          await this.handleOrderReady(event);
          this.channel?.ack(msg);
        } catch (err: any) {
          this.logger.error(`Failed handling OrderReadyForPickupEvent: ${err.message}`);
          this.channel?.nack(msg, false, false);
        }
      });

      this.logger.log('Connected to RabbitMQ and listening for order.ready events');
    } catch (err: any) {
      this.logger.warn(`RabbitMQ not ready (${err.message}), retrying in 3s...`);
      this.reconnectTimer = setTimeout(() => this.connectRabbitMQ(), 3000);
    }
  }

  private publishEvent(routingKey: string, payload: Record<string, any>) {
    if (!this.channel) {
      this.logger.warn(`Cannot publish ${routingKey}: RabbitMQ channel unavailable`);
      return;
    }
    this.channel.publish(
      EXCHANGE_NAME,
      routingKey,
      Buffer.from(JSON.stringify(payload)),
      { contentType: 'application/json', persistent: true },
    );
  }

  async registerDriver(body: { name: string; phone: string; vehicleType?: string; lat: number; lng: number }) {
    const driver = this.driverRepo.create({
      name: body.name,
      phone: body.phone,
      vehicleType: body.vehicleType || 'E-BIKE',
      lat: Number(body.lat),
      lng: Number(body.lng),
      status: 'AVAILABLE',
    });
    return this.driverRepo.save(driver);
  }

  async listDrivers() {
    return this.driverRepo.find();
  }

  async handleOrderReady(event: any) {
    this.logger.log(`OrderReadyForPickupEvent received for order ${event.orderId}`);
    const existing = await this.deliveryRepo.findOne({ where: { orderId: event.orderId } });
    if (existing) {
      return existing;
    }

    const pickupLat = Number(event.pickupLat ?? 37.7749);
    const pickupLng = Number(event.pickupLng ?? -122.4194);

    let candidates = await this.driverRepo.find({ where: { status: 'AVAILABLE' } });
    if (candidates.length === 0) {
      candidates = await this.driverRepo.find();
    }

    candidates.sort(
      (a, b) =>
        haversineKm(pickupLat, pickupLng, a.lat, a.lng) -
        haversineKm(pickupLat, pickupLng, b.lat, b.lng),
    );

    const driver = candidates[0];
    driver.status = 'BUSY';
    await this.driverRepo.save(driver);

    const delivery = await this.deliveryRepo.save(
      this.deliveryRepo.create({
        orderId: event.orderId,
        userId: event.userId,
        restaurantId: event.restaurantId,
        restaurantName: event.restaurantName,
        driverId: driver.id,
        driverName: driver.name,
        pickupLat,
        pickupLng,
        deliveryAddress: event.deliveryAddress || 'Customer Address',
        deliveryLat: Number(event.deliveryLat ?? 37.7849),
        deliveryLng: Number(event.deliveryLng ?? -122.4094),
        currentLat: driver.lat,
        currentLng: driver.lng,
        status: 'ASSIGNED',
      }),
    );

    this.gateway.emitToOrder(event.orderId, 'delivery:assigned', delivery);

    this.publishEvent('order.out_for_delivery', {
      eventType: 'OrderOutForDeliveryEvent',
      eventId: randomUUID(),
      timestamp: new Date().toISOString(),
      orderId: delivery.orderId,
      userId: delivery.userId,
      driverId: driver.id,
      driverName: driver.name,
    });

    this.logger.log(`Assigned driver ${driver.name} to order ${event.orderId}`);
    return delivery;
  }

  async getByOrderId(orderId: string) {
    const delivery = await this.deliveryRepo.findOne({ where: { orderId } });
    if (!delivery) throw new NotFoundException(`Delivery for order ${orderId} not found`);
    return delivery;
  }

  async updateLocation(orderId: string, lat: number, lng: number) {
    const delivery = await this.getByOrderId(orderId);
    delivery.currentLat = lat;
    delivery.currentLng = lng;
    if (delivery.status === 'ASSIGNED') {
      delivery.status = 'PICKED_UP';
    }
    const saved = await this.deliveryRepo.save(delivery);

    await this.driverRepo.update({ id: delivery.driverId }, { lat, lng });

    this.gateway.emitToOrder(orderId, 'delivery:location', {
      orderId,
      driverId: delivery.driverId,
      driverName: delivery.driverName,
      lat,
      lng,
      status: saved.status,
      timestamp: new Date().toISOString(),
    });

    return saved;
  }

  async markDelivered(orderId: string) {
    const delivery = await this.getByOrderId(orderId);
    if (delivery.status === 'DELIVERED') {
      return delivery;
    }

    delivery.status = 'DELIVERED';
    delivery.currentLat = delivery.deliveryLat;
    delivery.currentLng = delivery.deliveryLng;
    delivery.deliveredAt = new Date();
    const saved = await this.deliveryRepo.save(delivery);

    await this.driverRepo.update(
      { id: delivery.driverId },
      { status: 'AVAILABLE', lat: delivery.deliveryLat, lng: delivery.deliveryLng },
    );

    this.gateway.emitToOrder(orderId, 'delivery:completed', saved);

    this.publishEvent('order.delivered', {
      eventType: 'OrderDeliveredEvent',
      eventId: randomUUID(),
      timestamp: new Date().toISOString(),
      orderId: saved.orderId,
      userId: saved.userId,
      driverId: saved.driverId,
      driverName: saved.driverName,
      deliveredAt: saved.deliveredAt.toISOString(),
    });

    this.logger.log(`Published OrderDeliveredEvent for order ${orderId}`);
    return saved;
  }
}
