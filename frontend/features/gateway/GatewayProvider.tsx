"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { loadGateway, subscribeGateway, type GatewayRecord } from "./credential-store";
import { ProviderDialog } from "./ProviderDialog";
import { gatewayService } from "./service";
import { type GatewayModel, type GatewayQuota } from "./types";

const MODEL_KEY = "sa-gateway-model";

type LoadState = "loading" | "ready" | "error";

interface GatewayContextValue {
  models: GatewayModel[];
  modelsState: LoadState;
  quota: GatewayQuota | null;
  quotaState: LoadState;
  quotaError: string | null;
  refreshQuota: () => void;
  /** `null` means the backend's configured default. */
  model: string | null;
  setModel: (model: string | null) => void;
  providerStatus: GatewayRecord["status"] | "loading";
  providerLabel: string | null;
  openProviderDialog: () => void;
}

const GatewayContext = createContext<GatewayContextValue | null>(null);

function readStoredModel(): string | null {
  try {
    return window.localStorage.getItem(MODEL_KEY);
  } catch {
    return null;
  }
}

function storeModel(model: string | null): void {
  try {
    if (model) window.localStorage.setItem(MODEL_KEY, model);
    else window.localStorage.removeItem(MODEL_KEY);
  } catch {
    // Storage disabled: the choice lasts until reload.
  }
}

export function GatewayProvider({ children }: { children: ReactNode }) {
  const [models, setModels] = useState<GatewayModel[]>([]);
  const [modelsState, setModelsState] = useState<LoadState>("loading");
  const [quota, setQuota] = useState<GatewayQuota | null>(null);
  const [quotaState, setQuotaState] = useState<LoadState>("loading");
  const [quotaError, setQuotaError] = useState<string | null>(null);
  const [quotaNonce, setQuotaNonce] = useState(0);
  const [model, setModelState] = useState<string | null>(() =>
    typeof window === "undefined" ? null : readStoredModel(),
  );
  const [provider, setProvider] = useState<GatewayRecord | "loading">("loading");
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      void loadGateway().then((record) => {
        if (cancelled) return;
        setProvider(record);
        if (record.status === "ready") {
          setDialogOpen(false);
          return;
        }
        setModels([]);
        setModelsState("ready");
        setQuota(null);
        setQuotaError(
          record.status === "locked"
            ? "Unlock the AI provider key to see its budget."
            : "Connect an AI provider to see its budget.",
        );
        setQuotaState("ready");
      });
    };
    refresh();
    const unsubscribe = subscribeGateway(refresh);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const connected = typeof provider !== "string" && provider.status === "ready";

  useEffect(() => {
    if (provider === "loading" || !connected) return;
    let cancelled = false;
    gatewayService
      .listModels()
      .then((data) => {
        if (cancelled) return;
        setModels(data);
        setModelsState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setModels([]);
        setModelsState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [connected, provider]);

  useEffect(() => {
    if (provider === "loading" || !connected) return;
    let cancelled = false;
    gatewayService
      .getQuota()
      .then((data) => {
        if (cancelled) return;
        setQuota(data);
        setQuotaError(data ? null : "This provider has no budget meter.");
        setQuotaState("ready");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setQuota(null);
        setQuotaError(err instanceof Error ? err.message : "Could not read the virtual key budget.");
        setQuotaState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [quotaNonce, connected, provider]);

  const refreshQuota = useCallback(() => setQuotaNonce((value) => value + 1), []);

  const setModel = useCallback((next: string | null) => {
    storeModel(next);
    setModelState(next);
  }, []);

  const providerStatus: GatewayContextValue["providerStatus"] =
    provider === "loading" ? "loading" : provider.status;

  const value = useMemo(
    () => ({
      models,
      modelsState,
      quota,
      quotaState,
      quotaError,
      refreshQuota,
      model,
      setModel,
      providerStatus,
      providerLabel: provider !== "loading" && provider.status === "ready" ? provider.label : null,
      openProviderDialog: () => setDialogOpen(true),
    }),
    [models, modelsState, quota, quotaState, quotaError, refreshQuota, model, setModel, provider, providerStatus],
  );

  return (
    <GatewayContext.Provider value={value}>
      {children}
      <ProviderDialog
        open={dialogOpen}
        record={provider === "loading" ? { status: "empty" } : provider}
        onClose={() => setDialogOpen(false)}
        onSaved={() => setDialogOpen(false)}
      />
    </GatewayContext.Provider>
  );
}

export function useGateway(): GatewayContextValue {
  const ctx = useContext(GatewayContext);
  if (!ctx) {
    throw new Error("useGateway must be used within GatewayProvider");
  }
  return ctx;
}
