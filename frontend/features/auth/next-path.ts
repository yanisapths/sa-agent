/** Same-origin paths only. Anything else, including an absolute URL, goes home. */
export function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return "/";
  }
  try {
    const url = new URL(raw, "http://local.test");
    if (url.origin !== "http://local.test") return "/";
    return `${url.pathname}${url.search}${url.hash}` || "/";
  } catch {
    return "/";
  }
}
