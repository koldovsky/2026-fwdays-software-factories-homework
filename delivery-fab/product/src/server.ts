// Request Inbox: a message that is sent more than once gives one request.
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

type StoredRequest = { id: string; messageId: string; text: string };

// Keyed by messageId. A Map keeps insertion order, so its values are oldest first.
const requests = new Map<string, StoredRequest>();

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

const isFilledText = (value: unknown): value is string => typeof value === "string" && value !== "";

async function readMessage(request: IncomingMessage): Promise<{ messageId: string; text: string } | undefined> {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    // Invalid UTF-8 is refused: replacement characters could make two different IDs equal.
    const json: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    const { messageId, text } = (json ?? {}) as { messageId?: unknown; text?: unknown };
    return isFilledText(messageId) && isFilledText(text) ? { messageId, text } : undefined;
  } catch {
    return undefined;
  }
}

async function receive(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const message = await readMessage(request);
  if (!message) return send(response, 400, { error: "messageId and text must be non-empty texts in JSON" });

  // No await between the lookup and the store, so parallel repeats cannot both be stored.
  const known = requests.get(message.messageId);
  if (known) return send(response, 200, { requestId: known.id });

  const id = randomUUID();
  requests.set(message.messageId, { id, ...message });
  send(response, 201, { requestId: id });
}

const escapeHtml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function page(): string {
  const items = [...requests.values()].map(({ text }) => `<li>${escapeHtml(text)}</li>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Request Inbox</title></head>
<body>
<h1>Request Inbox</h1>
<ol>
${items}
</ol>
</body>
</html>
`;
}

createServer((request, response) => {
  const path = request.url?.split("?")[0];
  if (request.method === "POST" && path === "/messages") {
    void receive(request, response);
  } else if (request.method === "GET" && path === "/requests") {
    send(response, 200, [...requests.values()]);
  } else if (request.method === "GET" && path === "/") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page());
  } else {
    send(response, 404, { error: "not found" });
  }
}).listen(Number(process.env.PORT));
