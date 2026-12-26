import type { Pool } from 'pg';
import { PgPaymentRepository } from '../modules/payments/payment.repository.pg';
import { PgSubscriptionRepository } from '../modules/subscriptions/subscription.repository.pg';
import { SubscriptionService } from '../modules/subscriptions/subscription.service';
import { PgBoardingRepository } from '../modules/trips/boarding.repository.pg';
import type { RiderTransaction } from './rider-transaction';

export function pgRiderTransaction(pool: Pool): RiderTransaction {
  return async (userId, work) => {
    const client = await pool.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      // Serialize writes for this rider even before their first subscription exists.
      await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [userId]);
      const result = await work({
        payments: new PgPaymentRepository(client),
        subscriptions: new SubscriptionService(new PgSubscriptionRepository(client)),
        boardings: new PgBoardingRepository(client),
      });
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
      throw error;
    } finally {
      client.release(discard);
    }
  };
}
