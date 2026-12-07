import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('deliveries')
export class Delivery {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  orderId: string;

  @Column()
  userId: string;

  @Column({ nullable: true })
  restaurantId: string;

  @Column({ nullable: true })
  restaurantName: string;

  @Column()
  driverId: string;

  @Column()
  driverName: string;

  @Column('double precision')
  pickupLat: number;

  @Column('double precision')
  pickupLng: number;

  @Column()
  deliveryAddress: string;

  @Column('double precision')
  deliveryLat: number;

  @Column('double precision')
  deliveryLng: number;

  @Column('double precision')
  currentLat: number;

  @Column('double precision')
  currentLng: number;

  @Column({ default: 'ASSIGNED' })
  status: 'ASSIGNED' | 'PICKED_UP' | 'DELIVERED';

  @CreateDateColumn()
  assignedAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  deliveredAt: Date | null;
}
