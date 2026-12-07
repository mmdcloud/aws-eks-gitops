import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ timestamps: true })
export class PrepOrder extends Document {
  @Prop({ required: true, unique: true })
  orderId: string;

  @Prop({ required: true })
  userId: string;

  @Prop({ required: true })
  restaurantId: string;

  @Prop()
  restaurantName: string;

  @Prop()
  pickupLat: number;

  @Prop()
  pickupLng: number;

  @Prop()
  deliveryAddress: string;

  @Prop()
  deliveryLat: number;

  @Prop()
  deliveryLng: number;

  @Prop({ type: Array, default: [] })
  items: any[];

  @Prop({ default: 'PREPARING' })
  status: string;

  @Prop()
  readyAt: Date;
}

export const PrepOrderSchema = SchemaFactory.createForClass(PrepOrder);
