import { Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as amqp from 'amqplib';
import { randomUUID } from 'crypto';
import { Restaurant } from './schemas/restaurant.schema';
import { PrepOrder } from './schemas/prep-order.schema';

const EXCHANGE_NAME = 'food.events';
const ORDER_PAID_QUEUE = 'restaurant.order.paid.queue';

@Injectable()
export class RestaurantService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RestaurantService.name);
  private connection: amqp.Connection | null = null;
  private channel: amqp.Channel | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private isShuttingDown = false;

  constructor(
    @InjectModel(Restaurant.name) private restaurantModel: Model<Restaurant>,
    @InjectModel(PrepOrder.name) private prepOrderModel: Model<PrepOrder>,
  ) {}

  async onModuleInit() {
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
        this.logger.error(`RabbitMQ connection error: ${err.message}`);
      });

      this.channel = await this.connection.createChannel();
      await this.channel.assertExchange(EXCHANGE_NAME, 'topic', { durable: true });
      await this.channel.assertQueue(ORDER_PAID_QUEUE, { durable: true });
      await this.channel.bindQueue(ORDER_PAID_QUEUE, EXCHANGE_NAME, 'order.paid');

      await this.channel.consume(ORDER_PAID_QUEUE, async (msg) => {
        if (!msg) return;
        try {
          const event = JSON.parse(msg.content.toString());
          await this.handleOrderPaid(event);
          this.channel?.ack(msg);
        } catch (err: any) {
          this.logger.error(`Failed processing OrderPaidEvent: ${err.message}`);
          this.channel?.nack(msg, false, false);
        }
      });

      this.logger.log('Connected to RabbitMQ and listening for order.paid events');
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

  async createRestaurant(body: any) {
    const restaurant = new this.restaurantModel({
      name: body.name,
      cuisine: body.cuisine || 'General',
      address: body.address || '100 Main St',
      lat: Number(body.lat ?? 37.7749),
      lng: Number(body.lng ?? -122.4194),
      isOpen: body.isOpen ?? true,
      menu: Array.isArray(body.menu) ? body.menu : [],
    });
    return restaurant.save();
  }

  async findAll() {
    return this.restaurantModel.find().lean().exec();
  }

  async findOne(id: string) {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException('Invalid restaurant ID');
    }
    const restaurant = await this.restaurantModel.findById(id).lean().exec();
    if (!restaurant) throw new NotFoundException('Restaurant not found');
    return restaurant;
  }

  async addMenuItem(restaurantId: string, body: any) {
    const restaurant = await this.restaurantModel.findById(restaurantId);
    if (!restaurant) throw new NotFoundException('Restaurant not found');

    restaurant.menu.push({
      name: body.name,
      description: body.description || '',
      price: Number(body.price),
      available: body.available ?? true,
      prepTimeMinutes: Number(body.prepTimeMinutes ?? 15),
    });

    const saved = await restaurant.save();
    const addedItem = saved.menu[saved.menu.length - 1];
    return { restaurantId: saved._id, item: addedItem, menu: saved.menu };
  }

  async updateMenuItem(restaurantId: string, itemId: string, body: any) {
    const restaurant = await this.restaurantModel.findById(restaurantId);
    if (!restaurant) throw new NotFoundException('Restaurant not found');

    const item = restaurant.menu.find((m) => String(m._id) === itemId);
    if (!item) throw new NotFoundException('Menu item not found');

    if (body.name !== undefined) item.name = body.name;
    if (body.description !== undefined) item.description = body.description;
    if (body.price !== undefined) item.price = Number(body.price);
    if (body.available !== undefined) item.available = Boolean(body.available);
    if (body.prepTimeMinutes !== undefined) item.prepTimeMinutes = Number(body.prepTimeMinutes);

    await restaurant.save();
    return item;
  }

  async getMenuItemForCart(restaurantId: string, itemId: string) {
    if (!Types.ObjectId.isValid(restaurantId)) {
      throw new NotFoundException('Invalid restaurant ID');
    }
    const restaurant = await this.restaurantModel.findById(restaurantId).lean().exec();
    if (!restaurant) throw new NotFoundException('Restaurant not found');

    const item = restaurant.menu.find((m) => String(m._id) === itemId);
    if (!item) throw new NotFoundException('Menu item not found');

    return {
      restaurantId: String(restaurant._id),
      restaurantName: restaurant.name,
      restaurantOpen: restaurant.isOpen,
      restaurantLat: restaurant.lat,
      restaurantLng: restaurant.lng,
      item: {
        itemId: String(item._id),
        name: item.name,
        price: item.price,
        available: item.available,
        prepTimeMinutes: item.prepTimeMinutes,
      },
    };
  }

  async handleOrderPaid(event: any) {
    this.logger.log(`OrderPaidEvent received for order ${event.orderId}`);
    const existing = await this.prepOrderModel.findOne({ orderId: event.orderId });
    if (existing) {
      return existing;
    }

    let pickupLat = event.restaurantLat ?? 37.7749;
    let pickupLng = event.restaurantLng ?? -122.4194;
    let restaurantName = event.restaurantName ?? 'Restaurant';

    if (Types.ObjectId.isValid(event.restaurantId)) {
      const rest = await this.restaurantModel.findById(event.restaurantId).lean().exec();
      if (rest) {
        pickupLat = rest.lat;
        pickupLng = rest.lng;
        restaurantName = rest.name;
      }
    }

    const prepOrder = await this.prepOrderModel.create({
      orderId: event.orderId,
      userId: event.userId,
      restaurantId: event.restaurantId,
      restaurantName,
      pickupLat,
      pickupLng,
      deliveryAddress: event.deliveryAddress,
      deliveryLat: event.deliveryLat,
      deliveryLng: event.deliveryLng,
      items: event.items || [],
      status: 'PREPARING',
    });

    this.publishEvent('order.preparing', {
      eventType: 'OrderPreparingEvent',
      eventId: randomUUID(),
      timestamp: new Date().toISOString(),
      orderId: event.orderId,
      userId: event.userId,
    });

    const autoReadyDelayMs = Number(process.env.AUTO_READY_DELAY_MS ?? 2000);
    if (autoReadyDelayMs >= 0) {
      setTimeout(() => {
        this.markOrderReady(event.orderId).catch((err) =>
          this.logger.error(`Auto-ready failed for ${event.orderId}: ${err.message}`),
        );
      }, autoReadyDelayMs);
    }

    return prepOrder;
  }

  async markOrderReady(orderId: string) {
    const prepOrder = await this.prepOrderModel.findOne({ orderId });
    if (!prepOrder) {
      throw new NotFoundException(`Prep order ${orderId} not found`);
    }
    if (prepOrder.status === 'READY_FOR_PICKUP') {
      return prepOrder;
    }

    prepOrder.status = 'READY_FOR_PICKUP';
    prepOrder.readyAt = new Date();
    await prepOrder.save();

    this.publishEvent('order.ready', {
      eventType: 'OrderReadyForPickupEvent',
      eventId: randomUUID(),
      timestamp: new Date().toISOString(),
      orderId: prepOrder.orderId,
      userId: prepOrder.userId,
      restaurantId: prepOrder.restaurantId,
      restaurantName: prepOrder.restaurantName,
      pickupLat: prepOrder.pickupLat,
      pickupLng: prepOrder.pickupLng,
      deliveryAddress: prepOrder.deliveryAddress,
      deliveryLat: prepOrder.deliveryLat,
      deliveryLng: prepOrder.deliveryLng,
    });

    this.logger.log(`Published OrderReadyForPickupEvent for order ${orderId}`);
    return prepOrder;
  }

  async getPrepOrder(orderId: string) {
    const prepOrder = await this.prepOrderModel.findOne({ orderId }).lean().exec();
    if (!prepOrder) throw new NotFoundException('Prep order not found');
    return prepOrder;
  }
}
