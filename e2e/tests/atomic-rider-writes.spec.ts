import { expect, test } from '@playwright/test';
import { Client } from 'pg';
import { E2E_DATABASE_URL } from '../env';
import { auth, PHONES, register, registerSubscribed, tokenBalance } from './helpers';

// A constraint in the dedicated e2e database fails only this rider's insert.
// Other riders can continue using the table while the HTTP request runs.
async function rejectInsertForRider(
  table: 'subscriptions' | 'boardings',
  userId: string,
  run: () => Promise<void>,
): Promise<void> {
  const db = new Client({ connectionString: E2E_DATABASE_URL });
  await db.connect();
  try {
    const name = 'reject_' + userId.replaceAll('-', '');
    const { rows: [ddl] } = await db.query<{ install: string; remove: string }>(
      `SELECT format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (user_id <> %L::uuid) NOT VALID',
                     $1::text, $2::text, $3::uuid) AS install,
              format('ALTER TABLE %I DROP CONSTRAINT %I', $1, $2) AS remove`,
      [table, name, userId],
    );
    await db.query(ddl!.install);
    try {
      await run();
    } finally {
      await db.query(ddl!.remove);
    }
  } finally {
    await db.end();
  }
}

test('a rejected subscription insert rolls back settlement and allows webhook retry', async ({ request }) => {
  const rider = await register(request);
  const checkout = await request.post('/payments/checkout', {
    ...auth(rider.token),
    data: { plan: 'commuter_monthly', phone: PHONES.pending, network: 'mtn' },
  });
  expect(checkout.status()).toBe(201);
  const { payment } = await checkout.json();
  const confirm = () => request.post('/payments/webhook', {
    data: { reference: payment.reference, status: 'success' },
  });

  await rejectInsertForRider('subscriptions', rider.id, async () => {
    expect((await confirm()).status()).toBe(500);
    const history = await request.get('/payments/me', auth(rider.token));
    expect(await history.json()).toEqual([expect.objectContaining({
      reference: payment.reference, status: 'pending', paidAt: null,
    })]);
    expect((await request.get('/subscriptions/me', auth(rider.token))).status()).toBe(404);
  });

  const replies = await Promise.all([confirm(), confirm()]);
  for (const reply of replies) {
    expect(reply.status()).toBe(200);
    expect((await reply.json()).status).toBe('paid');
  }
  expect(await tokenBalance(request, rider.token)).toBe(100);

  const lateFailure = await request.post('/payments/webhook', {
    data: { reference: payment.reference, status: 'failed' },
  });
  expect((await lateFailure.json()).status).toBe('paid');
});

test('instant checkout also rolls back a rejected subscription insert', async ({ request }) => {
  const rider = await register(request);
  await rejectInsertForRider('subscriptions', rider.id, async () => {
    const checkout = await request.post('/payments/checkout', {
      ...auth(rider.token),
      data: { plan: 'commuter_monthly', phone: PHONES.success, network: 'mtn' },
    });
    expect(checkout.status()).toBe(500);
    const history = await request.get('/payments/me', auth(rider.token));
    expect(await history.json()).toEqual([expect.objectContaining({ status: 'pending', paidAt: null })]);
    expect((await request.get('/subscriptions/me', auth(rider.token))).status()).toBe(404);
  });
});

test('a rejected boarding insert rolls back the entire fare and allows one retry to board', async ({ request }) => {
  const rider = await registerSubscribed(request);
  const { id, fareTokens } = (await (await request.get('/trips')).json())[0];
  const board = () => request.post(`/trips/${id}/board`, auth(rider.token));
  const before = await tokenBalance(request, rider.token);

  await rejectInsertForRider('boardings', rider.id, async () => {
    expect((await board()).status()).toBe(500);
    expect(await tokenBalance(request, rider.token)).toBe(before);
    expect(await (await request.get('/boardings/me', auth(rider.token))).json()).toEqual([]);
  });

  const replies = await Promise.all([board(), board()]);
  expect(replies.map(reply => reply.status()).sort()).toEqual([201, 409]);
  expect(await tokenBalance(request, rider.token)).toBe(before - fareTokens);
  const history = await request.get('/boardings/me', auth(rider.token));
  expect(await history.json()).toEqual([expect.objectContaining({ tripId: id, tokensSpent: fareTokens })]);
});
