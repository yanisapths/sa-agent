"use client";

import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { inputClass } from "@/features/connections/ConnectionsFields";

import {
  GATEWAY_STORAGE_MODES,
  saveGateway,
  unlockGateway,
  type GatewayCredential,
  type GatewayProviderId,
  type GatewayRecord,
  type GatewayStorageMode,
} from "./credential-store";

const PROVIDERS: readonly { id: GatewayProviderId; label: string }[] = [
  { id: "bifrost", label: "Bifrost" },
  { id: "anthropic", label: "Claude" },
  { id: "openai", label: "Other OpenAI-compatible" },
];

export function ProviderDialog({
  open,
  record,
  onClose,
  onSaved,
}: {
  open: boolean;
  record: GatewayRecord;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Dialog
      open={open}
      title="Connect an AI provider"
      description="Chat and the budget meter use this key. It stays sealed in this browser."
      onClose={onClose}
    >
      {record.status === "locked" ? (
        <Unlock onSaved={onSaved} />
      ) : (
        <Editor initial={record.status === "ready" ? record.credential : null} onSaved={onSaved} />
      )}
    </Dialog>
  );
}

function Unlock({ onSaved }: { onSaved: () => void }) {
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!passphrase || busy) return;
        setBusy(true);
        setError(null);
        void unlockGateway(passphrase)
          .then(() => onSaved())
          .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not unlock."))
          .finally(() => setBusy(false));
      }}
    >
      <label htmlFor="gateway-passphrase" className="block text-xs font-medium">
        Passphrase
      </label>
      <input
        id="gateway-passphrase"
        type="password"
        value={passphrase}
        onChange={(event) => setPassphrase(event.target.value)}
        autoComplete="current-password"
        className={inputClass}
      />
      {error ? <p className="mt-2 text-xs text-rose-600">{error}</p> : null}
      <div className="mt-4 flex justify-end">
        <Button type="submit" size="sm" disabled={!passphrase || busy}>
          {busy ? "Unlocking…" : "Unlock"}
        </Button>
      </div>
    </form>
  );
}

function Editor({
  initial,
  onSaved,
}: {
  initial: GatewayCredential | null;
  onSaved: () => void;
}) {
  const [provider, setProvider] = useState<GatewayProviderId>(initial?.provider ?? "bifrost");
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? "");
  const [apiKey, setApiKey] = useState("");
  const [mode, setMode] = useState<GatewayStorageMode>("device");
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needsUrl = provider !== "anthropic";

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !apiKey.trim() || (needsUrl && !baseUrl.trim())) return;
        if (mode === "passphrase" && !passphrase) return;
        setBusy(true);
        setError(null);
        const credential: GatewayCredential = needsUrl
          ? { provider, baseUrl: baseUrl.trim(), apiKey: apiKey.trim() }
          : { provider, apiKey: apiKey.trim() };
        void saveGateway(credential, mode, passphrase || undefined)
          .then(() => onSaved())
          .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not save the key."))
          .finally(() => setBusy(false));
      }}
    >
      <label htmlFor="gateway-provider" className="block text-xs font-medium">
        Provider
      </label>
      <select
        id="gateway-provider"
        value={provider}
        onChange={(event) => setProvider(event.target.value as GatewayProviderId)}
        className={inputClass}
      >
        {PROVIDERS.map((item) => (
          <option key={item.id} value={item.id}>
            {item.label}
          </option>
        ))}
      </select>
      {needsUrl ? (
        <>
          <label htmlFor="gateway-url" className="mt-3 block text-xs font-medium">
            Gateway URL
          </label>
          <input
            id="gateway-url"
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder="https://bifrost.example.com"
            autoComplete="off"
            className={inputClass}
          />
        </>
      ) : null}
      <label htmlFor="gateway-key" className="mt-3 block text-xs font-medium">
        {provider === "bifrost" ? "Virtual key" : "API key"}
      </label>
      <input
        id="gateway-key"
        type="password"
        value={apiKey}
        onChange={(event) => setApiKey(event.target.value)}
        autoComplete="off"
        className={inputClass}
      />
      <label htmlFor="gateway-mode" className="mt-3 block text-xs font-medium">
        Save the key
      </label>
      <select
        id="gateway-mode"
        value={mode}
        onChange={(event) => setMode(event.target.value as GatewayStorageMode)}
        className={inputClass}
      >
        {GATEWAY_STORAGE_MODES.map((item) => (
          <option key={item.id} value={item.id}>
            {item.label}
          </option>
        ))}
      </select>
      {mode === "passphrase" ? (
        <>
          <label htmlFor="gateway-new-passphrase" className="mt-3 block text-xs font-medium">
            Passphrase
          </label>
          <input
            id="gateway-new-passphrase"
            type="password"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
            autoComplete="new-password"
            className={inputClass}
          />
        </>
      ) : null}
      {error ? <p className="mt-2 text-xs text-rose-600">{error}</p> : null}
      <div className="mt-4 flex justify-end">
        <Button type="submit" size="sm" disabled={busy || !apiKey.trim() || (needsUrl && !baseUrl.trim())}>
          {busy ? "Saving…" : "Save key"}
        </Button>
      </div>
    </form>
  );
}
