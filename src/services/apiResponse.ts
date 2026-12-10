function unexpectedResponse(path: string, response: Response, reason: string): Error {
  if (import.meta.env?.DEV) {
    console.warn('Reclaim API response rejected', {
      path,
      status: response.status,
      contentType: response.headers.get('content-type'),
      requestId: response.headers.get('x-request-id'),
      reason,
    });
  }
  return new Error('The Reclaim AI server returned an unexpected response. Please try again.');
}

export async function fetchApi(path: string, options: RequestInit): Promise<Response> {
  try {
    return await fetch(path, { ...options, redirect: 'error' });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error('Could not connect to the Reclaim AI server. Check your connection and try again.');
  }
}

export async function fetchApiJson<T>(path: string, options: RequestInit): Promise<T> {
  const response = await fetchApi(path, options);
  const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json' && !contentType?.endsWith('+json')) {
    throw unexpectedResponse(path, response, 'Expected JSON');
  }

  let payload: { ok?: boolean; error?: { message?: string }; data?: T } | null;
  try {
    payload = await response.json();
  } catch {
    throw unexpectedResponse(path, response, 'Empty or malformed JSON');
  }

  if (!response.ok || payload?.ok === false) {
    if (payload?.ok === false && typeof payload.error?.message === 'string' && payload.error.message) {
      throw new Error(payload.error.message);
    }
    throw unexpectedResponse(path, response, 'Invalid error envelope');
  }

  if (payload?.ok !== true || !Object.hasOwn(payload, 'data')) {
    throw unexpectedResponse(path, response, 'Invalid success envelope');
  }
  return payload.data as T;
}
