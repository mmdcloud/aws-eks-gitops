import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

@Schema()
export class MenuItem {
  _id?: Types.ObjectId;

  @Prop({ required: true })
  name: string;

  @Prop({ default: '' })
  description: string;

  @Prop({ required: true, min: 0 })
  price: number;

  @Prop({ default: true })
  available: boolean;

  @Prop({ default: 15 })
  prepTimeMinutes: number;
}

export const MenuItemSchema = SchemaFactory.createForClass(MenuItem);

@Schema({ timestamps: true })
export class Restaurant extends Document {
  @Prop({ required: true })
  name: string;

  @Prop({ required: true })
  cuisine: string;

  @Prop({ required: true })
  address: string;

  @Prop({ required: true })
  lat: number;

  @Prop({ required: true })
  lng: number;

  @Prop({ default: true })
  isOpen: boolean;

  @Prop({ type: [MenuItemSchema], default: [] })
  menu: MenuItem[];
}

export const RestaurantSchema = SchemaFactory.createForClass(Restaurant);
