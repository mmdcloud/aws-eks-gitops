import { Column, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

@Entity('drivers')
export class Driver {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  @Column()
  phone: string;

  @Column({ default: 'E-BIKE' })
  vehicleType: string;

  @Column('double precision')
  lat: number;

  @Column('double precision')
  lng: number;

  @Column({ default: 'AVAILABLE' })
  status: 'AVAILABLE' | 'BUSY' | 'OFFLINE';

  @UpdateDateColumn()
  updatedAt: Date;
}
