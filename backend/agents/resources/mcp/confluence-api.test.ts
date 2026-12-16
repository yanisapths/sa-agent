import { describe, expect, test } from "bun:test";
import {
  confluenceAuthorization,
  confluenceCql,
  confluencePageUrl,
  htmlToDocText,
  parsePageRef,
  readConfluenceDocs,
} from "./confluence-api";

describe("confluence docs query helpers", () => {
  test("wraps a plain query as page CQL inside the configured space", () => {
    expect(confluenceCql("voting overview", "API")).toBe(
      'type = page AND space = "API" AND text ~ "voting overview"',
    );
  });

  test("leaves an existing CQL expression unchanged", () => {
    const cql = 'type = page AND text ~ "billing"';
    expect(confluenceCql(cql, "API")).toBe(cql);
  });

  test("reads a page id from a bare id or a Confluence URL", () => {
    expect(parsePageRef(" 12345 ")).toEqual({ id: "12345" });
    expect(
      parsePageRef("https://acme.atlassian.net/wiki/spaces/API/pages/12345/Voting"),
    ).toEqual({ id: "12345" });
    expect(parsePageRef("Voting overview")).toEqual({ title: "Voting overview" });
    expect(
      parsePageRef(
        "https://ktbinnovation.atlassian.net/wiki/spaces/APAL/folder/6589874548?atlOrigin=eyJpIjoiIn0",
      ),
    ).toEqual({ id: "6589874548", kind: "folder" });
    expect(
      parsePageRef(
        "https://ktbinnovation.atlassian.net/wiki/spaces/APAL/pages/6589809863/SUB+topic.request.document.prescreen.quality",
      ),
    ).toEqual({ id: "6589809863" });
  });

  test("joins a site base with a webui path", () => {
    expect(
      confluencePageUrl(
        "https://acme.atlassian.net/wiki",
        "/spaces/API/pages/12345/Voting",
      ),
    ).toBe("https://acme.atlassian.net/wiki/spaces/API/pages/12345/Voting");
  });

  test("turns storage HTML into text", () => {
    expect(htmlToDocText("<p>Hello <strong>API</strong></p>")).toBe("Hello API");
  });
});

describe("confluence folder reads", () => {
  test("opens a folder URL by listing its children", async () => {
    const calls: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        calls.push(url.pathname);
        if (url.pathname.includes("/api/v2/folders/6589874548/direct-children")) {
          return Response.json({
            results: [
              { id: "6589809863", type: "page", title: "SUB topic.request.document.prescreen.quality" },
              { id: "111", type: "folder", title: "Nested" },
            ],
            _links: {},
          });
        }
        if (url.pathname.includes("/api/v2/folders/6589874548")) {
          return Response.json({ id: "6589874548", title: "APAL folder", type: "folder" });
        }
        return new Response("missing", { status: 404 });
      },
    });

    try {
      const text = await readConfluenceDocs(
        { baseUrl: `http://127.0.0.1:${server.port}/wiki`, spaceKey: "APAL" },
        [
          "https://ktbinnovation.atlassian.net/wiki/spaces/APAL/folder/6589874548?atlOrigin=eyJpIjoiIn0",
        ],
      );
      expect(text).toContain("# APAL folder");
      expect(text).toContain("Type: folder");
      expect(text).toContain("id: 6589809863");
      expect(text).toContain("/spaces/APAL/pages/6589809863");
      expect(text).toContain("/spaces/APAL/folder/111");
      expect(calls.some((url) => url.includes("/rest/api/content/"))).toBe(false);
    } finally {
      server.stop(true);
    }
  });

  test("opens a pasted page URL by id", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname.includes("/rest/api/content/6589809863")) {
          return Response.json({
            id: "6589809863",
            type: "page",
            title: "SUB topic.request.document.prescreen.quality",
            space: { key: "APAL" },
            body: { export_view: { value: "<p>partitions 3</p>" } },
            _links: { webui: "/spaces/APAL/pages/6589809863/SUB+topic.request.document.prescreen.quality" },
          });
        }
        return new Response("missing", { status: 404 });
      },
    });

    try {
      const text = await readConfluenceDocs(
        { baseUrl: `http://127.0.0.1:${server.port}/wiki`, spaceKey: "APAL" },
        [
          "https://ktbinnovation.atlassian.net/wiki/spaces/APAL/pages/6589809863/SUB+topic.request.document.prescreen.quality?atlOrigin=eyJpIjoiIn0",
        ],
      );
      expect(text).toContain("# SUB topic.request.document.prescreen.quality");
      expect(text).toContain("partitions 3");
      expect(text).toContain("id: 6589809863");
    } finally {
      server.stop(true);
    }
  });
});

describe("confluence authorization", () => {
  const cloud = "https://acme.atlassian.net/wiki";
  const server = "https://confluence.example.com";
  const email = "dev@example.com";
  const apiToken = "api-token";
  const encoded = Buffer.from(`${email}:${apiToken}`).toString("base64");

  test("uses Basic on Cloud even when a PAT is also set", () => {
    const header = confluenceAuthorization({
      baseUrl: cloud,
      username: email,
      accessToken: apiToken,
      personalToken: "server-pat",
    });
    expect(header).toBe(`Basic ${encoded}`);
  });

  test("treats a base64 email:token PAT as Basic on Cloud", () => {
    expect(
      confluenceAuthorization({
        baseUrl: cloud,
        personalToken: encoded,
      }),
    ).toBe(`Basic ${encoded}`);
  });

  test("uses Bearer for a Server personal access token", () => {
    expect(
      confluenceAuthorization({
        baseUrl: server,
        personalToken: "server-pat",
        username: email,
        accessToken: apiToken,
      }),
    ).toBe("Bearer server-pat");
  });
});
