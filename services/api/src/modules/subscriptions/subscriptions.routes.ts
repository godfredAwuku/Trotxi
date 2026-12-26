import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { RiderTransaction } from '../../db/rider-transaction';
import { parse } from '../../lib/validate';
import type { SubscriptionService } from './subscription.service';

const subscribeSchema = z.object({
  plan: z.literal('commuter_monthly').default('commuter_monthly'),
});

const redeemSchema = z.object({
  tokens: z.coerce.number().int().positive().default(1),
});

export async function subscriptionRoutes(
  app: FastifyInstance,
  opts: { service: SubscriptionService; riderTransaction: RiderTransaction; authGuard: preHandlerHookHandler },
): Promise<void> {
  const { service, riderTransaction, authGuard } = opts;

  app.post('/subscriptions', { preHandler: authGuard }, async (request, reply) => {
    const { plan } = parse(subscribeSchema, request.body ?? {});
    const userId = request.auth!.sub;
    const sub = await riderTransaction(userId, ({ subscriptions }) => subscriptions.subscribe(userId, plan));
    return reply.code(201).send(sub);
  });

  app.get('/subscriptions/me', { preHandler: authGuard }, async (request) => {
    return service.getActive(request.auth!.sub);
  });

  app.post('/subscriptions/redeem', { preHandler: authGuard }, async (request) => {
    const { tokens } = parse(redeemSchema, request.body ?? {});
    const userId = request.auth!.sub;
    return riderTransaction(userId, ({ subscriptions }) => subscriptions.redeem(userId, tokens));
  });
}
