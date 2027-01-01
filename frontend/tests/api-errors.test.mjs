import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getApiErrorMessage } from '../src/lib/api-errors.ts';

test('non-JSON Vercel invocation error gives a clear, safe outage message', async () => {
  const response = new Response('FUNCTION_INVOCATION_FAILED: internal details', { status: 500 });
  assert.equal(await getApiErrorMessage(response), 'Trading server unavailable (HTTP 500). Check your orders before retrying.');
});

test('uncertain orders never encourage immediate retry', async () => {
  const response = new Response(JSON.stringify({ error: 'ENGINE_OUTCOME_UNKNOWN' }), { status: 400 });
  assert.match(await getApiErrorMessage(response), /Check your orders before trying again/);
});

test('known order validation errors are preserved', async () => {
  const response = new Response(JSON.stringify({ error: 'INSUFFICIENT_FUNDS' }), { status: 400 });
  assert.equal(await getApiErrorMessage(response), 'INSUFFICIENT_FUNDS');
});

test('authentication errors ask the user to sign in again', async () => {
  const response = new Response('Unauthorized', { status: 401 });
  assert.equal(await getApiErrorMessage(response), 'Session expired. Please sign in again.');
});

test('market quote outage confirms no paper order was placed', async () => {
  const response = new Response(JSON.stringify({ error: 'MARKET_PRICE_UNAVAILABLE' }), { status: 400 });
  assert.match(await getApiErrorMessage(response), /No order was placed/);
});
