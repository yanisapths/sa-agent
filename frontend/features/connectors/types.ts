export type Connector = {
  id: string;
  name: string;
  type: string;
  icon: string;
  isUserAddable: boolean;
  configSchema: Record<string, unknown>;
  createdAt: string;
};

type Ok<T> = { ok: true; data: T; total?: number };
type Err = { ok: false; error: string };
export type ConnectorApiResponse<T> = Ok<T> | Err;
