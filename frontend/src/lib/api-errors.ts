/** Translate transport failures without exposing unexpected server response bodies. */
export async function getApiErrorMessage(response: Response): Promise<string> {
  let serverError: unknown;
  try {
    const body: unknown = await response.json();
    if (typeof body === 'object' && body !== null && 'error' in body) {
      serverError = body.error;
    }
  } catch {
    // A failed serverless invocation can return text instead of JSON.
  }

  if (serverError === 'MARKET_PRICE_UNAVAILABLE') return 'Live market price is unavailable. No order was placed. Try again when the feed reconnects.';
  if (serverError === 'ENGINE_OUTCOME_UNKNOWN') {
    return 'Order outcome is unknown. Check your orders before trying again.';
  }
  if (serverError === 'ENGINE_UNAVAILABLE' || response.status >= 500) {
    return `Trading server unavailable (HTTP ${response.status}). Check your orders before retrying.`;
  }
  if (response.status === 401) return 'Session expired. Please sign in again.';
  if (typeof serverError === 'string' && serverError) return serverError;
  return `Request failed (HTTP ${response.status}). Please try again.`;
}
