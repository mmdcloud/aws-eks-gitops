import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { RestaurantService } from './restaurant.service';

@Controller()
export class RestaurantController {
  constructor(private readonly restaurantService: RestaurantService) {}

  @Get('health')
  health() {
    return { status: 'UP', service: 'restaurant-service' };
  }

  @Post('api/restaurants')
  create(@Body() body: any) {
    return this.restaurantService.createRestaurant(body);
  }

  @Get('api/restaurants')
  findAll() {
    return this.restaurantService.findAll();
  }

  @Get('api/restaurants/orders/:orderId')
  getPrepOrder(@Param('orderId') orderId: string) {
    return this.restaurantService.getPrepOrder(orderId);
  }

  @Post('api/restaurants/orders/:orderId/ready')
  markReady(@Param('orderId') orderId: string) {
    return this.restaurantService.markOrderReady(orderId);
  }

  @Get('api/restaurants/:id')
  findOne(@Param('id') id: string) {
    return this.restaurantService.findOne(id);
  }

  @Post('api/restaurants/:id/menu')
  addMenuItem(@Param('id') id: string, @Body() body: any) {
    return this.restaurantService.addMenuItem(id, body);
  }

  @Patch('api/restaurants/:id/menu/:itemId')
  updateMenuItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: any,
  ) {
    return this.restaurantService.updateMenuItem(id, itemId, body);
  }

  @Get('api/restaurants/:id/menu/:itemId')
  getMenuItemForCart(@Param('id') id: string, @Param('itemId') itemId: string) {
    return this.restaurantService.getMenuItemForCart(id, itemId);
  }
}
