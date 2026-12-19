// @vitest-environment node
import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { onTestFinished, afterEach, expect, test, vi } from "vitest";
import { POST } from "../../app/mcp/route";

afterEach(() => { vi.unstubAllEnvs(); });

async function upstream() {
  const server = createServer();
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  server.listen(0, "localhost");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
  vi.stubEnv("CONVEX_SITE_URL", `http://localhost:${address.port}`);
  const client = new AbortController();
  const received = once(server, "request");
  const response = POST(new Request("http://localhost/mcp", {
    method: "POST", body: "{}", signal: client.signal,
  }));
  const [, writer] = await received as [unknown, ServerResponse];
  const closed = once(writer, "close");
  return { response, writer, client, closed };
}

test.each([
  ["application/json", '{"result":', 'true}'],
  ["text/event-stream", "data: first\n\n", "data: last\n\n"],
])("%s returns before EOF and forwards the complete response", async (type, first, last) => {
  const source = await upstream();
  source.writer.setHeader("content-type", type);
  source.writer.write(first);
  const response = await source.response;
  expect(response.headers.get("content-type")).toBe(type);
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let prefix = "";
  while (prefix.length < first.length) {
    const chunk = await reader.read();
    if (chunk.done) break;
    prefix += chunk.value;
  }
  expect(prefix).toBe(first);
  source.writer.end(last);
  let tail = "";
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    tail += chunk.value;
  }
  expect(tail).toBe(last);
  await source.closed;
});

test.each(["before headers", "during streaming", "reader cancel"])("ends upstream work on disconnect %s", async phase => {
  const source = await upstream();
  if (phase === "before headers") {
    source.client.abort();
    await expect(source.response).rejects.toMatchObject({ name: "AbortError" });
  } else {
    source.writer.setHeader("content-type", "text/event-stream");
    source.writer.write("data: first\n\n");
    const reader = (await source.response).body!.getReader();
    expect((await reader.read()).done).toBe(false);
    if (phase === "reader cancel") {
      await reader.cancel();
    } else {
      source.client.abort();
      await expect(reader.read()).rejects.toMatchObject({ name: "AbortError" });
    }
  }
  await source.closed;
  expect(source.writer.writableEnded).toBe(false);
});
