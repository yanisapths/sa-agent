/**
 * One AI provider key for this browser. The secret is sealed with AES-256-GCM.
 * Device mode keeps the wrapping key non-extractable in IndexedDB. A script on
 * this page can still decrypt it, which is the same limit as product connections.
 */

export type GatewayProviderId = "bifrost" | "anthropic" | "openai";

export type GatewayCredential = {
  provider: GatewayProviderId;
  baseUrl?: string;
  apiKey: string;
};

export type GatewayStorageMode = "device" | "session" | "passphrase";

export const GATEWAY_STORAGE_MODES: readonly { id: GatewayStorageMode; label: string }[] = [
  { id: "device", label: "This device" },
  { id: "session", label: "This session only" },
  { id: "passphrase", label: "This device + passphrase" },
];

export type GatewayRecord =
  | { status: "empty" }
  | { status: "locked"; provider: GatewayProviderId }
  | { status: "ready"; mode: GatewayStorageMode; credential: GatewayCredential; label: string };

const STORAGE_KEY = "sa-gateway";
const PBKDF2_ITERATIONS = 310_000;
const DB_NAME = "sa-gateway";
const DB_STORE = "keys";
const DEVICE_KEY = "device";
const HEADER_LIMIT = 8 * 1024;

type Sealed = { iv: string; data: string };
type Entry =
  | { v: 1; mode: "device"; provider: GatewayProviderId; sealed: Sealed }
  | { v: 1; mode: "passphrase"; provider: GatewayProviderId; salt: string; sealed: Sealed }
  | { v: 1; mode: "session"; provider: GatewayProviderId; sealed: Sealed; wrap: string }
  | { v: 1; mode: "session"; provider: GatewayProviderId; credential: GatewayCredential };

let deviceKeyPromise: Promise<CryptoKey> | null = null;
let passphraseKey: { key: CryptoKey; salt: string } | null = null;
const listeners = new Set<() => void>();

export function subscribeGateway(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  for (const listener of listeners) listener();
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(DB_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB unavailable"));
  });
}

function idb<T>(db: IDBDatabase, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = run(db.transaction(DB_STORE, mode).objectStore(DB_STORE));
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function deviceKey(): Promise<CryptoKey> {
  deviceKeyPromise ??= (async () => {
    const db = await openKeyDb();
    try {
      const existing = await idb<CryptoKey | undefined>(db, "readonly", (store) => store.get(DEVICE_KEY));
      if (existing) return existing;
      const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      await idb(db, "readwrite", (store) => store.put(key, DEVICE_KEY));
      return key;
    } finally {
      db.close();
    }
  })().catch((err: unknown) => {
    deviceKeyPromise = null;
    throw err;
  });
  return deviceKeyPromise;
}

async function derivePassphrase(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptSecret(key: CryptoKey, credential: GatewayCredential): Promise<Sealed> {
  const iv = randomBytes(12);
  const data = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(credential))),
  );
  return { iv: toBase64(iv), data: toBase64(data) };
}

async function sealSession(credential: GatewayCredential): Promise<{ sealed: Sealed; wrap: string }> {
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  return { sealed: await encryptSecret(key, credential), wrap: toBase64(raw) };
}

async function openSession(wrap: string, sealed: Sealed): Promise<GatewayCredential> {
  const key = await crypto.subtle.importKey("raw", fromBase64(wrap), { name: "AES-GCM" }, false, ["decrypt"]);
  return open(key, sealed);
}

async function open(key: CryptoKey, sealed: Sealed): Promise<GatewayCredential> {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(sealed.iv) }, key, fromBase64(sealed.data));
  return JSON.parse(new TextDecoder().decode(plain)) as GatewayCredential;
}

function readEntry(): Entry | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const entry = JSON.parse(raw) as Entry;
    return entry?.v === 1 ? entry : null;
  } catch {
    return null;
  }
}

function providerLabel(cred: GatewayCredential): string {
  if (cred.provider === "anthropic") return "Claude";
  try {
    return `${cred.provider === "bifrost" ? "Bifrost" : "OpenAI-compatible"} · ${new URL(cred.baseUrl ?? "").host}`;
  } catch {
    return cred.provider === "bifrost" ? "Bifrost" : "OpenAI-compatible";
  }
}

export async function loadGateway(): Promise<GatewayRecord> {
  const entry = readEntry();
  if (!entry) return { status: "empty" };
  try {
    if (entry.mode === "session") {
      const credential =
        "sealed" in entry && entry.sealed && "wrap" in entry
          ? await openSession(entry.wrap, entry.sealed)
          : "credential" in entry
            ? entry.credential
            : null;
      if (!credential) return { status: "empty" };
      return { status: "ready", mode: "session", credential, label: providerLabel(credential) };
    }
    if (entry.mode === "device") {
      const credential = await open(await deviceKey(), entry.sealed);
      return { status: "ready", mode: "device", credential, label: providerLabel(credential) };
    }
    if (!passphraseKey || passphraseKey.salt !== entry.salt) {
      return { status: "locked", provider: entry.provider };
    }
    const credential = await open(passphraseKey.key, entry.sealed);
    return { status: "ready", mode: "passphrase", credential, label: providerLabel(credential) };
  } catch {
    return entry.mode === "passphrase" ? { status: "locked", provider: entry.provider } : { status: "empty" };
  }
}

export async function unlockGateway(passphrase: string): Promise<GatewayCredential> {
  const entry = readEntry();
  if (!entry || entry.mode !== "passphrase") throw new Error("Nothing is locked.");
  const key = await derivePassphrase(passphrase, fromBase64(entry.salt));
  try {
    const credential = await open(key, entry.sealed);
    passphraseKey = { key, salt: entry.salt };
    notify();
    return credential;
  } catch {
    throw new Error("Wrong passphrase.");
  }
}

export async function saveGateway(
  credential: GatewayCredential,
  mode: GatewayStorageMode,
  passphrase?: string,
): Promise<void> {
  let entry: Entry;
  if (mode === "session") {
    const sealed = await sealSession(credential);
    entry = { v: 1, mode, provider: credential.provider, sealed: sealed.sealed, wrap: sealed.wrap };
  } else if (mode === "device") {
    entry = { v: 1, mode, provider: credential.provider, sealed: await encryptSecret(await deviceKey(), credential) };
  } else {
    if (!passphrase) throw new Error("Enter a passphrase to encrypt this key.");
    const salt = randomBytes(16);
    const key = await derivePassphrase(passphrase, salt);
    passphraseKey = { key, salt: toBase64(salt) };
    entry = {
      v: 1,
      mode,
      provider: credential.provider,
      salt: passphraseKey.salt,
      sealed: await encryptSecret(key, credential),
    };
  }
  window.localStorage.removeItem(STORAGE_KEY);
  window.sessionStorage.removeItem(STORAGE_KEY);
  const target = mode === "session" ? window.sessionStorage : window.localStorage;
  target.setItem(STORAGE_KEY, JSON.stringify(entry));
  notify();
}

export async function clearGateway(): Promise<void> {
  passphraseKey = null;
  deviceKeyPromise = null;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage disabled.
  }
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
  notify();
}

export function canSendGateway(apiUrl: string): boolean {
  try {
    const url = new URL(apiUrl);
    if (url.protocol === "https:") return true;
    return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

export function encodeGatewayHeader(credential: GatewayCredential): string {
  const bytes = new TextEncoder().encode(JSON.stringify(credential));
  const encoded = toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  if (encoded.length > HEADER_LIMIT) throw new Error("That provider key is too large to send.");
  return encoded;
}
