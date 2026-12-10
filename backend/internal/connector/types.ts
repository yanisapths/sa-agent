export type ConnectorRow = {
  id: string;
  name: string;
  type: string;
  icon: string;
  is_user_addable: boolean;
  config_schema: Record<string, unknown>;
  created_at: string;
};

export type Connector = {
  id: string;
  name: string;
  type: string;
  icon: string;
  isUserAddable: boolean;
  configSchema: Record<string, unknown>;
  createdAt: string;
};

export type ConnectorListResult = {
  data: Connector[];
  total: number;
};
