import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const port = Number(process.env.PORT || 8082);
  await app.listen(port, '0.0.0.0');
  console.log(`restaurant-service listening on port ${port}`);
}
bootstrap();
