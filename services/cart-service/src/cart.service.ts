import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import Redis from 'ioredis';

export interface CartItem {
  itemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  prepTimeMinutes: number;
}

export interface Cart {
  userId: string;
  restaurantId: string;
  restaurantName: string;
  restaurantLat: number;
  restaurantLng: number;
  items: CartItem[];
  subtotal: number;
}

@Injectable()
export class CartService implements OnModuleDestroy {
  private readonly logger = new Logger(CartService.name);
  private readonly redis: Redis;
  private readonly restaurantServiceUrl: string;
  private readonly ttlSeconds: number;

  constructor() {
    this.redis = new Redis(process.env.REDIS_URL || 'redis://redis:6379');
    this.restaurantServiceUrl = process.env.RESTAURANT_SERVICE_URL || 'http://restaurant-service:8082';
    this.ttlSeconds = Number(process.env.CART_TTL_SECONDS || 3600);
  }

  async onModuleDestroy() {
    await this.redis.quit();
  }

  private cartKey(userId: string): string {
    return `cart:${userId}`;
  }

  private async fetchWithRetry<T>(url: string, attempts = 3): Promise<T> {
    let delayMs = 200;
    for (let i = 1; i <= attempts; i++) {
      try {
        const res = await fetch(url, {
          method: 'GET',
          signal: AbortSignal.timeout(3000),
        });
        if (res.status === 404) {
          throw new NotFoundException('Restaurant or menu item not found');
        }
        if (res.status >= 400 && res.status < 500) {
          const text = await res.text();
          throw new BadRequestException(text || 'Invalid menu item request');
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        return (await res.json()) as T;
      } catch (err: any) {
        if (err instanceof NotFoundException || err instanceof BadRequestException) {
          throw err;
        }
        if (i === attempts) {
          this.logger.error(`Failed fetching ${url} after ${attempts} attempts: ${err.message}`);
          throw new ServiceUnavailableException('Restaurant service unavailable');
        }
        this.logger.warn(`Attempt ${i}/${attempts} failed for ${url}: ${err.message}`);
        await new Promise((r) => setTimeout(r, delayMs));
        delayMs *= 2;
      }
    }
    throw new ServiceUnavailableException('Restaurant service unavailable');
  }

  async addItem(userId: string, body: { restaurantId: string; itemId: string; quantity?: number }) {
    if (!body.restaurantId || !body.itemId) {
      throw new BadRequestException('restaurantId and itemId are required');
    }
    const quantity = Number(body.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new BadRequestException('quantity must be a positive integer');
    }

    // Synchronous REST call to restaurant-service to verify item & authoritative price
    const menuInfo = await this.fetchWithRetry<{
      restaurantId: string;
      restaurantName: string;
      restaurantOpen: boolean;
      restaurantLat: number;
      restaurantLng: number;
      item: {
        itemId: string;
        name: string;
        price: number;
        available: boolean;
        prepTimeMinutes: number;
      };
    }>(`${this.restaurantServiceUrl}/api/restaurants/${body.restaurantId}/menu/${body.itemId}`);

    if (!menuInfo.restaurantOpen) {
      throw new BadRequestException('Restaurant is currently closed');
    }
    if (!menuInfo.item.available) {
      throw new BadRequestException(`Item ${menuInfo.item.name} is currently unavailable`);
    }

    const existing = await this.getCart(userId);
    let cart: Cart;

    if (existing.items.length > 0 && existing.restaurantId !== menuInfo.restaurantId) {
      // Single-restaurant cart rule: reset cart when switching restaurants
      cart = {
        userId,
        restaurantId: menuInfo.restaurantId,
        restaurantName: menuInfo.restaurantName,
        restaurantLat: menuInfo.restaurantLat,
        restaurantLng: menuInfo.restaurantLng,
        items: [],
        subtotal: 0,
      };
    } else {
      cart = {
        ...existing,
        restaurantId: menuInfo.restaurantId,
        restaurantName: menuInfo.restaurantName,
        restaurantLat: menuInfo.restaurantLat,
        restaurantLng: menuInfo.restaurantLng,
      };
    }

    const idx = cart.items.findIndex((i) => i.itemId === menuInfo.item.itemId);
    if (idx >= 0) {
      cart.items[idx].quantity += quantity;
      cart.items[idx].unitPrice = Number(menuInfo.item.price);
      cart.items[idx].name = menuInfo.item.name;
    } else {
      cart.items.push({
        itemId: menuInfo.item.itemId,
        name: menuInfo.item.name,
        quantity,
        unitPrice: Number(menuInfo.item.price),
        prepTimeMinutes: Number(menuInfo.item.prepTimeMinutes || 15),
      });
    }

    cart.subtotal = Number(
      cart.items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0).toFixed(2),
    );

    await this.redis.set(this.cartKey(userId), JSON.stringify(cart), 'EX', this.ttlSeconds);
    return cart;
  }

  async getCart(userId: string): Promise<Cart> {
    const raw = await this.redis.get(this.cartKey(userId));
    if (!raw) {
      return {
        userId,
        restaurantId: '',
        restaurantName: '',
        restaurantLat: 0,
        restaurantLng: 0,
        items: [],
        subtotal: 0,
      };
    }
    return JSON.parse(raw) as Cart;
  }

  async removeItem(userId: string, itemId: string): Promise<Cart> {
    const cart = await this.getCart(userId);
    cart.items = cart.items.filter((i) => i.itemId !== itemId);
    cart.subtotal = Number(
      cart.items.reduce((sum, i) => sum + i.unitPrice * i.quantity, 0).toFixed(2),
    );
    if (cart.items.length === 0) {
      await this.redis.del(this.cartKey(userId));
      return {
        userId,
        restaurantId: '',
        restaurantName: '',
        restaurantLat: 0,
        restaurantLng: 0,
        items: [],
        subtotal: 0,
      };
    }
    await this.redis.set(this.cartKey(userId), JSON.stringify(cart), 'EX', this.ttlSeconds);
    return cart;
  }

  async clearCart(userId: string): Promise<{ cleared: boolean; userId: string }> {
    await this.redis.del(this.cartKey(userId));
    return { cleared: true, userId };
  }
}
