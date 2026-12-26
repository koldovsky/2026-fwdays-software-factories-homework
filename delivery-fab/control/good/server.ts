// Known good version of Request Inbox. The drill uses it to test the checks.
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

type InboxRequest = { id: string; messageId: string; text: string };
const requests: InboxRequest[] = [];
const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const escape = (text: string): string => text.replace(/[&<>"']/g, (character) => ENTITIES[character]!);

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

async function readMessage(request: IncomingMessage): Promise<{ messageId: string; text: string } | undefined> {
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of request) chunks.push(chunk);
    const { messageId, text } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (isText(messageId) && isText(text)) return { messageId, text };
  } catch {
    // Bad JSON or a broken connection gets the same answer as a missing field.
  }
  return undefined;
}

createServer(async (request, response) => {
  const route = `${request.method} ${request.url}`;
  if (route === "POST /messages") {
    const message = await readMessage(request);
    if (!message) return sendJson(response, 400, { error: "messageId and text are required" });
    const known = requests.find((entry) => entry.messageId === message.messageId);
    if (known) {
      return sendJson(response, 200, { requestId: known.id });
    }
    const id = randomUUID();
    requests.push({ id, ...message });
    return sendJson(response, 201, { requestId: id });
  }
  if (route === "GET /requests") return sendJson(response, 200, requests);
  if (route === "GET /") {
    const items = requests.map((entry) => `<li>${escape(entry.text)}</li>`).join("");
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return response.end(`<!doctype html><title>Request Inbox</title><h1>Request Inbox</h1><ul>${items}</ul>`);
  }
  sendJson(response, 404, { error: "not found" });
}).listen(Number(process.env.PORT));
