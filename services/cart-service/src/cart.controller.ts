import { BadRequestException, Body, Controller, Delete, Get, Headers, Param, Post } from '@nestjs/common';
import { CartService } from './cart.service';

@Controller()
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @Get('health')
  health() {
    return { status: 'UP', service: 'cart-service' };
  }

  private resolveUserId(paramUserId?: string, headerUserId?: string): string {
    const uid = paramUserId || headerUserId;
    if (!uid) {
      throw new BadRequestException('User ID is required via path or X-User-Id header');
    }
    return uid;
  }

  @Post('api/cart/items')
  addItemFromHeader(
    @Headers('x-user-id') headerUserId: string,
    @Body() body: { userId?: string; restaurantId: string; itemId: string; quantity?: number },
  ) {
    const userId = this.resolveUserId(body.userId, headerUserId);
    return this.cartService.addItem(userId, body);
  }

  @Post('api/cart/:userId/items')
  addItem(
    @Param('userId') userId: string,
    @Body() body: { restaurantId: string; itemId: string; quantity?: number },
  ) {
    return this.cartService.addItem(userId, body);
  }

  @Get('api/cart')
  getCartFromHeader(@Headers('x-user-id') headerUserId: string) {
    const userId = this.resolveUserId(undefined, headerUserId);
    return this.cartService.getCart(userId);
  }

  @Get('api/cart/:userId')
  getCart(@Param('userId') userId: string) {
    return this.cartService.getCart(userId);
  }

  @Delete('api/cart/:userId/items/:itemId')
  removeItem(@Param('userId') userId: string, @Param('itemId') itemId: string) {
    return this.cartService.removeItem(userId, itemId);
  }

  @Delete('api/cart')
  clearCartFromHeader(@Headers('x-user-id') headerUserId: string) {
    const userId = this.resolveUserId(undefined, headerUserId);
    return this.cartService.clearCart(userId);
  }

  @Delete('api/cart/:userId')
  clearCart(@Param('userId') userId: string) {
    return this.cartService.clearCart(userId);
  }
}
