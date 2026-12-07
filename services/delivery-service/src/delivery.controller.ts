import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { DeliveryService } from './delivery.service';

@Controller()
export class DeliveryController {
  constructor(private readonly deliveryService: DeliveryService) {}

  @Get('health')
  health() {
    return { status: 'UP', service: 'delivery-service' };
  }

  @Get('api/deliveries/drivers')
  listDrivers() {
    return this.deliveryService.listDrivers();
  }

  @Post('api/deliveries/drivers')
  registerDriver(
    @Body() body: { name: string; phone: string; vehicleType?: string; lat: number; lng: number },
  ) {
    return this.deliveryService.registerDriver(body);
  }

  @Get('api/deliveries/order/:orderId')
  getByOrderId(@Param('orderId') orderId: string) {
    return this.deliveryService.getByOrderId(orderId);
  }

  @Post('api/deliveries/:orderId/location')
  updateLocation(@Param('orderId') orderId: string, @Body() body: { lat: number; lng: number }) {
    return this.deliveryService.updateLocation(orderId, Number(body.lat), Number(body.lng));
  }

  @Post('api/deliveries/:orderId/deliver')
  markDelivered(@Param('orderId') orderId: string) {
    return this.deliveryService.markDelivered(orderId);
  }
}
