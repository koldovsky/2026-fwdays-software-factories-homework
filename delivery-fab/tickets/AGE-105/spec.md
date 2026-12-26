# A repeated message gives one request

## Outcome

A small team gets customer messages in the Request Inbox. The sending system can send the same
message more than once. The team sees each request once.

## Behavior

- AC-1: `POST /messages` takes JSON with the texts `messageId` and `text`. A new `messageId`
  gives status `201` and `{"requestId":"<id>"}`. Each request gets its own new ID.
- AC-2: A `messageId` that the service already knows gives status `200` and the `requestId` of
  the first message. No new request is stored, and the first text stays. This is true for all
  messages that the service received since it started. Two IDs are the same only when every
  character is the same.
- AC-3: Bad JSON, or a `messageId` or `text` that is missing, empty or not a text, gives status
  `400`. Nothing is stored, and the service continues to work.
- AC-4: `GET /requests` gives status `200` and a JSON list of
  `{"id":"<requestId>","messageId":"<messageId>","text":"<text>"}`, oldest first. With no
  requests, the list is empty.
- AC-5: `GET /` gives an HTML page with the text of each request, oldest first. Text from a
  message is shown as text and never works as HTML.

## Not included

- The data is only in memory. A restart clears it.
- No login, no database, no new dependency and no change of a stored request.
