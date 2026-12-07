import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import { DeliveryGateway } from './delivery.gateway';
import { Driver } from './entities/driver.entity';
import { Delivery } from './entities/delivery.entity';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      host: process.env.POSTGRES_HOST || 'postgres',
      port: Number(process.env.POSTGRES_PORT || 5432),
      username: process.env.POSTGRES_USER || 'postgres',
      password: process.env.POSTGRES_PASSWORD || 'postgres',
      database: process.env.POSTGRES_DB || 'delivery_db',
      entities: [Driver, Delivery],
      synchronize: true,
    }),
    TypeOrmModule.forFeature([Driver, Delivery]),
  ],
  controllers: [DeliveryController],
  providers: [DeliveryService, DeliveryGateway],
})
export class AppModule {}
