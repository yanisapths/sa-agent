import { describe, expect, test } from "bun:test";
import { HttpError } from "../httpError";
import {
  credentialForFetch,
  holdGateway,
  parseGateway,
  parseGatewayHeader,
  releaseGateway,
  scrubGatewayKey,
} from "./credential";

const publicLookup = async () => [{ address: "1.1.1.1", family: 4 }];
const metadataLookup = async () => [{ address: "169.254.169.254", family: 4 }];

function header(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

describe("gateway credential", () => {
  test("an anthropic key parses and a bad key is not echoed", async () => {
    const cred = await parseGateway({ provider: "anthropic", apiKey: "sk-ant-secret" });
    expect(cred).toEqual({ provider: "anthropic", apiKey: "sk-ant-secret" });
    await expect(parseGateway({ provider: "anthropic", apiKey: "" })).rejects.toThrow(HttpError);
    try {
      await parseGateway({ provider: "anthropic", apiKey: "sk-ant-secret\n" });
      throw new Error("expected rejection");
    } catch (err) {
      expect(err instanceof HttpError ? err.message : "").not.toContain("sk-ant-secret");
    }
  });

  test("bifrost keeps the origin and refuses a metadata address", async () => {
    const cred = await parseGateway(
      { provider: "bifrost", baseUrl: "https://gateway.example/v1", apiKey: "vk-1" },
      publicLookup,
    );
    expect(cred.baseUrl).toBe("https://gateway.example");
    await expect(
      parseGateway(
        { provider: "bifrost", baseUrl: "https://meta.example", apiKey: "vk-1" },
        metadataLookup,
      ),
    ).rejects.toThrow(/not allowed/);
  });

  test("a missing header is 403 and the session map feeds a later fetch", async () => {
    await expect(parseGatewayHeader(undefined)).rejects.toThrow(/Connect an AI provider key/);
    const cred = await parseGatewayHeader(
      header({ provider: "openai", baseUrl: "https://api.example/v1", apiKey: "sk-other" }),
      publicLookup,
    );
    expect(cred.provider).toBe("openai");
    holdGateway("thread-1", cred);
    const body = JSON.stringify({ prompt_cache_key: "thread-1" });
    expect(credentialForFetch(body)?.apiKey).toBe("sk-other");
    releaseGateway("thread-1");
    expect(credentialForFetch(body)).toBeUndefined();
    expect(scrubGatewayKey(`key sk-other leaked`, cred)).toBe("key [gateway key] leaked");
  });
});
