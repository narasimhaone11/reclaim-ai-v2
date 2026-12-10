export type FirestoreFieldValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null }
  | { arrayValue: { values?: FirestoreFieldValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreFieldValue> } };

export interface FirestoreDocumentResponse {
  name: string;
  fields?: Record<string, FirestoreFieldValue>;
  createTime?: string;
  updateTime?: string;
}

export interface FirestoreRestWrite {
  update: {
    name: string;
    fields: Record<string, FirestoreFieldValue>;
  };
  currentDocument?: { exists?: boolean; updateTime?: string };
  updateMask?: { fieldPaths: string[] };
  updateTransforms?: {
    fieldPath: string;
    setToServerValue: 'REQUEST_TIME';
  }[];
}

export interface FirestoreFilter {
  fieldFilter: {
    field: { fieldPath: string };
    op: 'EQUAL' | 'IN';
    value: FirestoreFieldValue;
  };
}

export function encodeFirestoreValue(val: unknown): FirestoreFieldValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    return Number.isInteger(val)
      ? { integerValue: String(val) }
      : { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => encodeFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreFieldValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function decodeFirestoreValue(fv: FirestoreFieldValue | undefined): unknown {
  if (!fv) return undefined;
  if ('stringValue' in fv) return fv.stringValue;
  if ('booleanValue' in fv) return fv.booleanValue;
  if ('integerValue' in fv) return Number(fv.integerValue);
  if ('doubleValue' in fv) return fv.doubleValue;
  if ('timestampValue' in fv) return fv.timestampValue;
  if ('nullValue' in fv) return null;
  if ('arrayValue' in fv) {
    return (fv.arrayValue.values ?? []).map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in fv) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(fv.mapValue.fields ?? {})) {
      out[k] = decodeFirestoreValue(v);
    }
    return out;
  }
  return undefined;
}

export const firestoreUpdateTime = Symbol('firestoreUpdateTime');

export function decodeFirestoreDoc<T>(doc: FirestoreDocumentResponse): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    out[k] = decodeFirestoreValue(v);
  }
  return out as T;
}

export class FirestoreRestError extends Error {
  public readonly statusCode: number;
  public readonly firestoreStatus: string;

  constructor(statusCode: number, firestoreStatus: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.firestoreStatus = firestoreStatus;
    this.name = 'FirestoreRestError';
  }
}

export const FIRESTORE_REQUEST_TIMEOUT_MS = 15_000;

const TRUSTED_WRITE_COLLECTIONS = new Set(['claims', 'recoveries', 'foundClaimsLock', 'recoveredItems', 'matches']);

export class FirestoreRestClient {
  private readonly projectId: string;
  private readonly databaseId: string;
  private readonly baseDocumentsUrl: string;
  private readonly serviceToken?: () => Promise<string>;

  constructor(
    projectId: string,
    databaseId: string,
    origin = 'https://firestore.googleapis.com',
    serviceToken?: () => Promise<string>,
  ) {
    this.projectId = projectId;
    this.serviceToken = serviceToken;
    this.databaseId = databaseId;
    this.baseDocumentsUrl = `${origin}/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents`;
  }

  public documentPath(collection: string, docId: string): string {
    return `projects/${this.projectId}/databases/${this.databaseId}/documents/${collection}/${docId}`;
  }

  public async getDocument<T>(
    collection: string,
    docId: string,
    idToken: string,
  ): Promise<T | null> {
    const url = `${this.baseDocumentsUrl}/${encodeURIComponent(collection)}/${encodeURIComponent(docId)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(FIRESTORE_REQUEST_TIMEOUT_MS),
    });

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      await this.throwRestError(response);
    }

    const doc = (await response.json()) as FirestoreDocumentResponse;
    const result = decodeFirestoreDoc<T>(doc);
    if (doc.updateTime) {
      Object.defineProperty(result, firestoreUpdateTime, { value: doc.updateTime });
    }
    return result;
  }

  public async commitWrites(
    writes: FirestoreRestWrite[],
    idToken: string,
  ): Promise<void> {
    const needsServiceIdentity = writes.some(({ update, currentDocument }) => {
      const collection = update.name.split('/')[5];
      return TRUSTED_WRITE_COLLECTIONS.has(collection) ||
        (collection === 'notifications' && currentDocument?.exists === false);
    });
    let token = idToken;
    if (needsServiceIdentity) {
      if (!this.serviceToken) {
        throw new FirestoreRestError(503, 'SERVICE_IDENTITY_REQUIRED', 'This operation requires a configured server identity.');
      }
      try {
        token = await this.serviceToken();
      } catch {
        throw new FirestoreRestError(503, 'SERVICE_IDENTITY_UNAVAILABLE', 'The recovery service is temporarily unavailable.');
      }
    }
    const url = `${this.baseDocumentsUrl}:commit`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ writes }),
      signal: AbortSignal.timeout(FIRESTORE_REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      await this.throwRestError(response);
    }
  }

  public async runQuery<T>(
    collection: string,
    idToken: string,
    options: {
      where?: FirestoreFilter;
      compositeFilters?: FirestoreFilter[];
      compositeOp?: 'AND' | 'OR';
      limit?: number;
    } = {},
  ): Promise<T[]> {
    const url = `${this.baseDocumentsUrl}:runQuery`;
    const structuredQuery: Record<string, unknown> = {
      from: [{ collectionId: collection }],
      limit: options.limit ?? 50,
    };

    if (options.where) {
      structuredQuery.where = options.where;
    } else if (options.compositeFilters && options.compositeFilters.length > 0) {
      structuredQuery.where = {
        compositeFilter: {
          op: options.compositeOp ?? 'AND',
          filters: options.compositeFilters,
        },
      };
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ structuredQuery }),
      signal: AbortSignal.timeout(FIRESTORE_REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      await this.throwRestError(response);
    }

    const rows = (await response.json()) as { document?: FirestoreDocumentResponse }[];
    return rows
      .filter((row): row is { document: FirestoreDocumentResponse } => Boolean(row.document))
      .map((row) => decodeFirestoreDoc<T>(row.document));
  }

  private async throwRestError(response: Response): Promise<never> {
    let statusText = response.statusText || 'FIRESTORE_ERROR';
    let message = `Firestore request failed with status ${response.status}`;

    try {
      const parsed = (await response.json()) as {
        error?: { status?: string; message?: string };
      };
      if (parsed.error?.status) statusText = parsed.error.status;
      if (parsed.error?.message) message = parsed.error.message;
    } catch {
      // keep fallback message
    }

    throw new FirestoreRestError(response.status, statusText, message);
  }
}
