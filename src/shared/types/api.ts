export interface ApiErrorDetail {
  field?: string;
  message: string;
}

export interface ApiErrorBody {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
  };
  requestId: string;
}

export interface ApiSuccessBody<T> {
  ok: true;
  data: T;
  requestId: string;
}

export type ApiResponseBody<T> = ApiSuccessBody<T> | ApiErrorBody;

export interface SystemCapabilities {
  geminiApiConfigured: boolean;
  firebaseConfigPresent: boolean;
  privateStorageMode:
    | 'pending_setup'
    | 'firestore_private'
    | 'gcs_private'
    | 'local_dev_restricted';
  nodeVersion: string;
  currentPhase: number;
}

export interface SystemHealthData {
  service: string;
  status: 'ready';
  timestamp: string;
  uptimeSeconds: number;
  capabilities: SystemCapabilities;
}
