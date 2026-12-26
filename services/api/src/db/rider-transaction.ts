import type { PaymentRepository } from '../modules/payments/payment.repository';
import type { SubscriptionService } from '../modules/subscriptions/subscription.service';
import type { BoardingRepository } from '../modules/trips/boarding.repository';

export interface RiderWrites {
  payments: PaymentRepository;
  subscriptions: SubscriptionService;
  boardings: BoardingRepository;
}

export type RiderTransaction<Scope = RiderWrites> = <T>(
  userId: string,
  work: (scope: Scope) => Promise<T>,
) => Promise<T>;
