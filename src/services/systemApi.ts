import type { SystemHealthData } from '../shared/types/api.ts';
import { fetchApiJson } from './apiResponse.ts';

export function fetchSystemHealth(signal?: AbortSignal): Promise<SystemHealthData> {
  return fetchApiJson<SystemHealthData>('/api/v1/health', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
}
