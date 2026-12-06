import { AGENT_API, authorizedFetch } from "@/lib/api";

export type NotificationSoundKind = "pending" | "ready";

export async function fetchNotificationSound(
  kind: NotificationSoundKind,
): Promise<string> {
  const res = await authorizedFetch(`${AGENT_API}/v1/sounds/${kind}`);

  if (!res.ok) {
    let message = `Sound request failed (${res.status})`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) message = json.error;
    } catch {
      // Keep the status message.
    }
    throw new Error(message);
  }

  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
