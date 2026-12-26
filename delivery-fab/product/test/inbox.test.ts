import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { startService, type Service } from "./service.ts";

let service: Service;
beforeEach(async () => { service = await startService(join(import.meta.dirname, "../src")); });
afterEach(() => service?.stop());

const send = (body: string) =>
  fetch(`${service.url}/messages`, {
    method: "POST", body, headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(5_000),
  });
const list = async (): Promise<unknown> => {
  const response = await fetch(`${service.url}/requests`, { signal: AbortSignal.timeout(5_000) });
  assert.equal(response.status, 200);
  return response.json();
};

test("a new message is stored as a request", async () => {
  assert.deepEqual(await list(), []);
  const response = await send('{"messageId":"m-1","text":"Fix the door"}');
  assert.equal(response.status, 201);
  const { requestId } = await response.json() as { requestId: string };
  assert.equal(typeof requestId, "string");
  assert.deepEqual(await list(), [{ id: requestId, messageId: "m-1", text: "Fix the door" }]);
});

test("requests are listed oldest first", async () => {
  await send('{"messageId":"m-1","text":"First"}');
  await send('{"messageId":"m-2","text":"Second"}');
  const texts = (await list() as { text: string }[]).map((request) => request.text);
  assert.deepEqual(texts, ["First", "Second"]);
});

test("the same message sent twice in a row gives one request, and the first text stays", async () => {
  const first = await send('{"messageId":"m-1","text":"First text"}');
  const again = await send('{"messageId":"m-1","text":"Other text"}');
  assert.equal(again.status, 200);
  const body = await first.json() as { requestId: string };
  assert.deepEqual(await again.json(), body);
  assert.deepEqual(await list(), [{ id: body.requestId, messageId: "m-1", text: "First text" }]);
});

test("a missing field or bad JSON is refused, and nothing is stored", async () => {
  for (const body of ['{"text":"No ID"}', '{"messageId":"m-1"}', "{"]) {
    assert.equal((await send(body)).status, 400, body);
  }
  assert.deepEqual(await list(), []);
});

test("the page shows the requests", async () => {
  await send('{"messageId":"m-1","text":"Fix the door"}');
  const page = await fetch(service.url, { signal: AbortSignal.timeout(5_000) });
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type") ?? "", /text\/html/);
  assert.match(await page.text(), /Fix the door/);
});
