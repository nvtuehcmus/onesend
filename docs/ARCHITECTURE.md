# Architecture

onesend is a static web app plus two Cloudflare Workers built from one source tree. The browser does the cryptography. The app Worker stores and relays ciphertext, enforces limits and ends sessions on time; the jobs Worker, which has no address of its own, runs the scheduled sweeps and deletes what the purge queue holds. Three small Workers besides serve a page each, on an origin of its own: the chat's, the bot check's and the PDF viewer's.

```
 Browser A (sender)                Cloudflare                          Browser B (receiver)
 ┌────────────────────┐  HTTPS   ┌──────────────────────────────┐  HTTPS   ┌────────────────────┐
 │ slice → compress?  │ ───────▶ │ app Worker (Hono)            │ ───────▶ │ fetch → open →     │
 │ → seal → PUT ×N    │          │  gates → controllers         │          │ decompress → disk  │
 │ keys never leave   │ ◀─ WS ── │  SessionObject (one/session) │ ── WS ─▶ │ keys never leave   │
 └────────────────────┘          │  R2: sealed bytes            │          └────────────────────┘
                                 │  D1: plans, settings,        │
                                 │      directory, reports      │
                                 │  Queue: onesend-purge        │
                                 ├──────────────────────────────┤
                                 │ jobs Worker (no address)     │
                                 │  Cron: three sweeps          │
                                 │  purge queue consumer        │
                                 └──────────────────────────────┘
```

## Repository layout

Two packages: the server, and the ui. The ui takes from the server what both use, the contract and the protocol (`@onesend/server/contract`, `@onesend/server/protocol`); the server takes nothing from the ui.

```
apps/
  server/              the Workers: everything the server does, in one place.
                       wrangler.jsonc configures the app Worker, wrangler.jobs.jsonc the jobs Worker
    src/
      index.ts         the app Worker's entry: fetch, the Durable Object classes
      jobs.ts          the jobs Worker's entry: the cron sweeps, the purge queues' consumer
      bootstrap/       puts the rest together: app.ts, the Hono app (middleware, error handler,
                       routes); cron.ts, cron expression → sweep; plugins.ts, the plugin behind
                       each module
      features/        what the server does, a folder per feature: abuse, clearance, note, orders,
                       p2p, pass, retention, session, sponsor, stats, transfer. In it, by name:
                         *.controller.ts   routes, answering through shared/response
                         *.consumer.ts     a queue's messages: read, run and acknowledged
                         *.service.ts      the business logic
                         *.object.ts       a Durable Object (session.streams.ts: the WebSockets
                                           the session's holds)
                         *.rules.ts        rules that other files apply too
                         *.repository.ts   SQL against D1 and its guards
                         *.store.ts        SQL against a Durable Object's own SQLite
                         util/             helpers only this feature uses
      modules/         what the server is built on, a folder per module ("A module", below):
                       storage (R2), queue, database (D1; in migrations/ the schema and seed
                       rows, numbered), rate-limit, bot-check, chat, payment
      shared/          what features share
        contract/      the HTTP contract: zod schemas, routes, error codes, the envelope
        protocol/      the cryptographic protocol; depends on WebCrypto only
        middleware/    the gates every route passes first: request id, client, rate limit,
                       clearance, ticket; a refusal is thrown, never answered here
        repository/    config.repository.ts: the plans and settings
        error/         LogError, the code table (kind, status, message), the error handler
        log/           the structured logger
        response/      responseSuccess / responseError / responseBytes: the envelope
        token/         signed tickets, grants and clearances; keyed address hashes
        util/          time, path and header values (params.ts), reading and validating bodies
                       (request.ts), addresses (network.ts), plan keys, WebSockets
      config/          env.ts: the bindings and per-request values every route sees; the jobs
                       Worker's bindings
    __test__/          endpoint suites, run inside the Workers runtime
  ui/                  what a visitor sees: a React single-page app, built to static files; its
                       public pages are rendered to HTML at build time (src/bootstrap/prerender.tsx)
    src/
      bootstrap/       puts the rest together: main.tsx and app.tsx, the app; prerender.tsx, head.ts
                       and headers.ts, its public pages; plugins.ts and frames.mjs, the plugin
                       behind each module
      features/        home, p2p, session, report, policy, guide, upgrade, sponsor, stats, analytics,
                       chat, pay
      modules/
        transfer/      the client engine: API client, upload, download, compression,
                       note/ for the shared note (Yjs), lan/ for the local network (WebRTC),
                       p2p/ for P2P mode
        download/      where a decrypted file goes; its plugin is the download service worker,
                       which video and sound play through too
        analytics/     Google Analytics
        chat/          StepX's chat, which the puppy opens (chat.onesend.click)
        bot-check/     Cloudflare's bot check (check.onesend.click)
        pdf-viewer/    pdf.js, which draws PDFs (view.onesend.click)
      shared/          what features share: components/, lib/, the look (styles.css, fonts.css);
                       locale/, the policies in each language: acceptable use, terms, privacy (drafts);
                       frame/, what the Workers of the pages shown in a frame share
      config/          origins.ts, those pages' domains; measurement.ts, the Google Analytics property
docs/                  this file, PROTOCOL.md, THREAT-MODEL.md; drafts/: designs not built yet
e2e/                   Playwright tests against the real Worker
scripts/               structure gate, CI entry point, local setup, sponsor tool
```

The ui's last three modules are pages the app shows in a frame. Each runs code that is not onesend's, so each has a Worker of its own, which serves it on an origin of its own: there that code can reach nothing the app stores. They are built apart from the app (`apps/ui/scripts/build-frames.mjs` → `dist-frames`).

### A module

A module is something the code is built on that could be built on something else: a store, a queue, whoever takes the payments. All have one shape, and each the parts it needs:

```
modules/storage/
  index.ts                    the entry: all the rest of the code imports
  storage.module.ts           the module, on the plugin bootstrap/plugins.ts names
  storage.types.ts            its types (and *.errors.ts, its errors)
  core/                       onesend's own rules, the same on any plugin
  ports/
    storage.port.ts           what the code may ask of the module
    storage-plugin.port.ts    what a plugin has to be
  plugins/cloudflare/         one vendor's code: cloudflare.plugin.ts, r2.adapter.ts
```

To change a vendor, write the new one's folder beside the old one's, name it in `bootstrap/plugins.ts` (in `apps/ui/src/bootstrap/frames.mjs` if it is a page shown in a frame) and set what it needs in `wrangler.jsonc`. No feature changes. There is no plugin engine: a plugin is an import.

### What the structure gate enforces

Rules of `scripts/check-structure.mjs`:

- **Imports go one way.** The code of both packages sits in five folders, and each imports only from those after it: `bootstrap → features → shared → modules → config`. The contract and the protocol are open to all. Two imports go the other way: a module's `<module>.module.ts` reads `bootstrap/plugins.ts`, and the pages shown in a frame use `shared/`.
- **Middleware → controller → service → repository.** On the server a file's name says its layer. Middleware are the gates in front of the routes. A controller validates what comes in and answers through `shared/response`, never building a response itself (a middleware refuses by throwing, too); a consumer, the jobs Worker's way in, reads what a queue hands it and calls a service; a service, or a Durable Object, holds the logic; SQL is written only in repositories and stores. A repository imports no service code and none of the ways in (middleware, controller, consumer), and a service none of the ways in (types they share are free). `session.rules.ts` holds pure functions and imports no storage.
- **One place names a vendor.** Only `bootstrap/plugins.ts` imports a plugin, and outside a module only its entry is imported. A plugin imports its module's ports, types and errors, and nothing of its core or of another plugin. The protocol imports nothing; the contract imports only zod and the protocol.
- **Helpers have one home.** A helper only one feature uses sits in that feature's `util/` and only that feature imports it; a helper more than one uses sits in `shared/`.
- **Tests sit in `__test__/`** beside the code they test.
- **Cron expressions** in `wrangler.jobs.jsonc` match the ones `src/bootstrap/cron.ts` dispatches on, and the app Worker's `wrangler.jsonc` declares no cron and no queue consumer.

ESLint holds the code style: besides its recommended rules, no ternary operator (`no-ternary`): branches are written as `if`/`else`.

## Answers and errors

Every JSON answer comes in the envelope of `apps/server/src/shared/contract/envelope.ts`, as in StepX:

```
{ "success": true,  "data": …, "meta": { "requestId": "…", "timestamp": "…" } }
{ "success": false, "error": { "code": "TICKET_INVALID", "message": "…", "retryable"?: true }, "meta": … }
```

- **Codes** are `ApiErrorCode`, in SCREAMING_SNAKE_CASE. The web app maps each one to a translated sentence; the message beside it is plain English for anyone reading the API.
- **Refusing** is throwing a `LogError` (`shared/error`), usually through `fail(code)`: one table gives each code its kind (`LOGIC`, `AUTHENTICATION`, `AUTHORISATION`, `NOT_FOUND`, `INTEGRATION`, `INTERNAL`), its HTTP status and its message, so a code never answers two ways. A body that is not JSON is `INVALID_BODY` (400); JSON that does not match the contract is `VALIDATION_FAILED` (422).
- **The error handler** (`shared/error/handler.ts`) answers a `LogError` with its envelope. Anything else is the server's own fault: it is logged with the request id and the route's pattern (never its path, which carries a session code) and answers 500 `INTERNAL_ERROR`.
- **Not in the envelope:** a sealed chunk, a sealed thumbnail and a sponsor's logo are bytes (`responseBytes`), and the event stream is a WebSocket.
- **The request id** is the caller's `x-request-id` when it is sane, a new one otherwise; it goes back as a header and in `meta`.

## Where data lives

| Place                                   | Holds                                                                                                                                                                                         | Why there                                  |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Browser                                 | Session key (non-extractable), password while typed, plaintext, file names, the device ticket; while an upload is unfinished, its record and the hash of each chunk sent ("Resuming uploads") | It is the only party allowed to see them   |
| R2 (blob store)                         | Sealed chunks, sealed file records and thumbnails, sealed note entries, the key slot, under `v1/<session id>/`                                                                                | A delete is final: no versions             |
| Session object (Durable Object, SQLite) | State, expiry, limits, counters, hashed tickets, file ledger, note log (names and sizes), purge progress                                                                                      | Strong consistency, one event at a time    |
| D1                                      | Plans, settings, session directory, abuse reports, sweep log, sponsors and their view totals, free-upload counts per day                                                                      | Configuration and records the sweeps query |
| Visit counter (Durable Object, SQLite)  | Open counter streams, and per counting day: pages opened, browsers, most pages open at once; copied to D1 `visit_days`                                                                        | One place keeps the site's numbers exact   |
| P2P mode (Durable Object)               | Open streams of the devices of one network in P2P mode, each with a random id; nothing is stored                                                                                              | One place introduces a network's devices   |

Nothing secret-bearing is kept in the session object or in D1, because the platform keeps a restore history of both (see `THREAT-MODEL.md`, "Deletion"), with one exception: the secret of an open slot (a quick session) is kept in the session object's record, apart from the wrapped key in R2, so that neither store alone yields the session key. Once that wrapped key is deleted, by the purge or because a password took its place, the secret unlocks nothing.

## The session object

One Durable Object per session, addressed by the session code. Everything about a session is decided there, one event at a time, which is what makes "lock" and "destroy" immediate.

- Its methods follow one pattern: do everything that needs an `await` first, then read the record, decide and write synchronously. Other requests may run during an `await`, never inside the final step.
- It keeps one small record in the object's key-value store and six SQL tables (devices, files, chunks, downloads, and the note's entries and replaced entries) that are created when a session is created, never earlier: an object that holds no session holds nothing.
- Unauthenticated traffic never wakes it: tickets and upload grants are HMAC-signed and checked by the Worker first, and anonymous routes look the code up in the D1 directory before calling the object.

Codes are allocated by a unique index in D1 over live sessions: inserting the directory row claims the code. The row is inserted before the session accepts data, so a stored object without a live row is by definition an orphan.

## Flows

**Create.** The browser generates the session key, wraps it into a key slot (open for a quick session, the default; password; or link for an end-to-end one), and sends the slot. The Worker claims a code in D1, the session object stores the slot in R2 and its own record (an open slot's secret goes to the record only, apart from the wrapped key in R2), and returns an owner ticket.

**Enter.** See `PROTOCOL.md` §5.5. An open session lets in whoever names its code; the others need their access token. The object counts wrong attempts per session and pauses or closes entry; the Worker counts failed entries per network in D1 (`entry_misses`) and refuses a network over `max_entry_misses_per_ip_per_hour`, or one blocked after a burst of failures (`entry_blocks`: `entry_burst_misses` within `entry_burst_seconds` block it for `entry_block_seconds`), with `ENTRY_BLOCKED` and the seconds to wait. It asks before an attempt and again before answering it, so attempts sent all at once are counted too. That is what keeps the codes of open sessions from being guessed at speed. The browser then stores the ticket and the session key (`shared/lib/store.ts`), so a reload stays in the session. Where it cannot, as in the web views of some apps, the session lasts as long as the page. A code typed on the start page opens the session again when this browser is already in it, as the device it is, the owner's included.

**Change the options.** The owner's page has them in a dialog (`features/session/SessionOptions.tsx`).

- _Who may edit_ is one write to the record (`PATCH /api/sessions/:code`) and holds from the next request on. A file already declared may still arrive. An edit to the text that is refused stays on the page that made it, which says so, and is sent if editing is allowed again.
- _The password_ is set, changed or removed by replacing the key slot (`changeEntry` in `modules/transfer`; `PROTOCOL.md` §5.6). The object stores the new slot as a blob of its own and only then points the record at it (`slotId`), so a write that fails leaves the session as it was. With a password it marks every other device as outside in the same step (`devices.outside`), and closes their streams. Then it deletes the old slot. A session may change it ten times a minute.
- _A device put out_ is refused with `ENTER_AGAIN`. Its page stays and shows the password form in place (`use-session.ts`, phase `outside`): uploads stop, and text not yet sent is kept. It enters with the ticket it holds and is the device it was, so its files are still its own and its uploads go on. When the password is removed instead, the object clears the marks, and the pages, which ask every 20 seconds, come back by themselves.

**Upload.** The browser declares a file (sealed record, chunk count, size). The object checks the plan's limits, reserves the space, and the Worker returns a signed grant valid for ten minutes. Each chunk is `PUT` with the grant: the Worker checks the signature and the declared length, pipes the body to R2 without buffering it, then tells the object, which records the chunk or refuses it (in which case the Worker deletes it again). Several chunks move in parallel; the browser holds only the chunks in flight.

**Download.** A device registers a download, then fetches chunks. The object is asked for every chunk, so a locked or ended session stops serving at once. The browser opens each chunk, decompresses it, and writes in order to a file the person picked, to a streamed download through the service worker, or (small files only) to memory. The service worker's scope is `/dl/` alone, where it answers: with the whole site as its scope it was handed every request of the app, uploads with their bodies, and in Chromium that kept a copy of each chunk sent in the tab's memory until the worker's own garbage collection (2.4 GB for a 2 GB upload). The page reaches it through its registration. The web view of an app (Zalo, Messenger) often saves no file: when the refusal reaches the page, it says to open onesend in Chrome or Safari; a file handed over from memory, which is what an iPhone's web views get, can be refused without the page knowing.

**View.** See "Files shown in the page" below.

**The shared note.** See "The shared note" below.

**Events.** A WebSocket per device, accepted by the session object with hibernation. Most messages are hints ("changed", "locked", "destroyed"); clients refetch state. The same socket carries the note's new entries and the local-network view (below).

## The shared note

Every session page has a note that all its devices write on, like a shared notepad: no send button, what one device types shows on the others within about a second, and two people typing at once both keep what they typed (`PROTOCOL.md` §11). The page shows the one through the server, kept until the session ends. The local-network module keeps a second one among connected devices (below); the page does not show it.

- **A CRDT.** The note is a Yjs document (`apps/ui/src/modules/transfer/core/note/shared-text.ts`). Edits are updates that merge in any order, so neither the server nor the network has to put them in order, and a device that missed some can always catch up by taking them again.
- **On the server** (`note.controller.ts`, `note.service.ts`, `ServerNote` in `apps/ui/src/modules/transfer`). An edit is a sealed entry: the session object writes it to R2, numbers it, and sends it to every device that may read the note on its event socket. A device batches what is typed (at most one request every second while someone types, a quarter of a second after they stop), keeps what could not be sent and sends it again, and reads the whole note when its socket reconnects, when it notices a missed number, or when the session view shows a later entry than it has (the fallback when the socket is blocked). The object's tables hold only blob names, numbers and sizes.
- **Snapshots keep it small.** Past 64 edits or 256 KiB since the last snapshot, the server asks the writer for one: its whole document, sealed, which replaces the entries it merges. Two minutes later the object's alarm sends the replaced blobs to the purge queue, whose consumer deletes them. A busy note therefore stays at a few entries, and opening it takes a few reads.
- **On this network** (`LanSession.note`). Connected devices exchange what each lacks when they connect, then send each edit to each other, and pass on what they receive, so a note stays in step even when not every pair of devices could connect.
- **The textarea** (`apps/ui/src/features/session/note/bind.ts`) is bound to the document without React in between: the textarea and the document change in the same task, so an edit from another device never shifts where a keystroke lands. The caret keeps its place in the text when others edit around it. While an input method composes a word (Vietnamese Telex, for example), edits from elsewhere wait until it is done. Undo takes back this device's own edits only.

## On the same network

Every session page joins its session's local-network view on its own, and devices of the session on the same network connect to each other directly (`apps/ui/src/modules/transfer/core/lan/`, `apps/ui/src/features/session/lan/use-lan.ts`). Nobody chooses a route: files are always stored on the server too, and a device on the same network as the sender takes them from the sender instead.

- **Who is there.** A device that opens the view says so on its event socket. The object gives that connection a random peer id, keeps it on the socket's attachment (so it survives hibernation), and tells every connection of the session which peer ids are in the view.
- **Connecting.** For each pair, the side with the smaller peer id creates the data channel and the offer. Offers, answers and address candidates go through the object as sealed signalling messages (`PROTOCOL.md` §10): it passes each one to the connection it names, unread, only between connections of the same session that are in the view, and at most 120 a minute per connection. A member of a locked session is taken out of the view.
- **Local only.** Peer connections are created with no STUN or TURN server, so browsers offer only their own addresses. Candidates are kept only when they are mDNS names (`*.local`) or private, link-local or loopback addresses, on both sides and in the session descriptions. If two devices cannot reach each other, the connection fails and the page says so; nothing falls back to the internet.
- **Copies of stored files.** When an upload is declared, the sending page also offers the file on the local network, naming the stored file it copies (`file` in the item message, `PROTOCOL.md` §10). A device that downloads that stored file takes a connected device's copy only if the server confirms that device uploaded it (`GET …/files/:fileId/sources/:peerId`: the object compares the connection's device with the file's) and the copy's sealed name and size match the stored record; otherwise it downloads from the server. Either way the download is counted, so a session that ends after a number of downloads still does. The file list marks a file that a nearby device offers (`data-nearby`); the transfer says "same network".
- **Sending.** On the open channel, files are offered with the same sealed records as on the server, and their chunks follow when the receiver asks. Chunks are 1 MiB, sealed as in §6, cut into frames the channel can carry, and acknowledged; a sender stays at most eight chunks ahead of the last acknowledgement, so a slow disk on the receiving side slows the sender instead of filling memory. A device that connects later is offered what was shared before, for as long as the sending page stays open. The view's own note travels on the same channel (see "The shared note").

## P2P mode

On its own page, `/p2p` ("Trong mạng · P2P", beside "Qua mã" at the top of the start page), two devices that are in no session send each other files and text over their own network (`PROTOCOL.md` §12). It is free and has no size limit, since none of it reaches the server.

- **Who is there.** Devices that come from one network meet in its `P2pObject` (`features/p2p/p2p.object.ts`), a Durable Object named by the keyed hash the limits use for that network. A page in P2P mode holds one hibernatable WebSocket to it, which is its presence there. The object tells each page which others are there, and passes on the messages by which two of them connect: at most 24 pages, and 120 messages a minute from each. A page it has not heard from for two and a half minutes loses its place when the next one comes. It stores nothing.
- **Only what can be reached is listed** (`apps/ui/src/modules/transfer/core/p2p/p2p.ts`). One internet address is not always one network, so every page connects to every other at once, over local addresses alone as in a session, and lists a device when that has worked. What the device is called comes over that connection, so the server never learns it. Those it cannot reach are tried again every few seconds, so a phone that was locked, or a network permission granted late, needs nothing from anyone. If none works, the page says how many devices it cannot reach, and leads to sending with a code.
- **Connecting** takes a press on each side. The two then share through a `LanSession`, the module a session uses on its network, under a key made for the two of them; what it would say through a session's event stream goes over the connection they have.
- **Files** (`features/p2p/Connected.tsx`) are offered as they are chosen. The other person takes all that are on offer with one press, and they are saved one after another where the browser saves downloads, without asking where: a file picker would need a press for each. Both pages stay open while files move and keep the screen on; a transfer that is cut off starts again from the beginning.
- **Who is not found.** A web page cannot look around its network, and the server sees internet addresses only. Two devices on one Wi-Fi miss each other when one reaches the internet over IPv4 and the other over IPv6, or one goes through a VPN or iCloud Private Relay. Sending with a code works there.

## Deletion, three layers

Every deletion of stored blobs is a message on the `onesend-purge` queue, recorded in `purge_jobs` until it is done. The app Worker's session objects and the sweeps send them; the jobs Worker's consumer runs them (`purge.consumer.ts` and `purge.service.ts` in `features/retention`), a few listing pages per round.

1. **The session object.** Ends the session on time (its alarm, or the next request after expiry) and refuses every request from then on. At that moment it empties its own tables of devices, files and note entries and drops an open slot's secret; its alarm then sends the session's deletion to the queue. The consumer asks the object, which alone decides whether the session has ended, deletes the key slot first, then everything under the session's prefix, lists it once more after the last upload grant has expired, then deletes the session's row in the D1 directory and tells the object to wipe what it still keeps. Should that never come, the object drops its record a day after that time all the same. The blobs of deleted files, and note entries a snapshot replaced, go the same way: the object sends them to the queue once they are due. An ended session leaves nothing behind: the per-network count of sessions created a day lives apart, in `session_starts` (a keyed network hash and a time), and goes after a day. Its alarm never throws: it re-arms itself with its own backoff, so the platform's retry budget is never used up.
2. **Cron sweeps** (the jobs Worker; `features/retention/retention.service.ts`). Every 5 minutes: sessions past expiry that are still in the directory. Hourly: stored prefixes that no live session claims, found with two brakes (abort when the directory cannot be read, a breaker on unexpected volume). The sweeps delete nothing themselves: they send what they find to the queue. The consumer hands an expired session back to its object, and takes only blobs older than the grace period from an orphaned prefix.
   - **Failures are not lost.** A failed deletion is retried three times, a minute apart; then it moves to `onesend-purge-dlq`, which retries it every three hours, up to 100 times (about 12.5 days), logging each failure as an error. Both queues keep a message 14 days. While a deletion waits, nobody sends it again; a row waiting 14 days is sent once more when a sweep finds it again, in case its message was lost. A send the queue refuses is taken back off the ledger, so the next attempt sends it. The daily sweep reports rows waiting over a day (`purge.waiting_over_a_day`). Every deletion is safe to do twice, and none reaches outside the session it names.
   - **Daily:** records past their retention, deleted directly in D1.
   - Sweeps work from current state, so a missed or repeated run is harmless.
3. **A lifecycle rule on the bucket** for anything older than the longest session may live, set when the bucket is created (see the README). No session outlives the `max_session_days` setting, whatever key it was created with.

## Limits are data

Every number the service enforces is a row: plans (`plans`) and everything else (`settings`). The numbers are copied into a session when it is created. The web app reads the same rows through `GET /api/config`, so what the interface says and what the server enforces cannot drift apart.

**The free daily allowance** is the exception that is not copied: it is shared, and read when a file is declared. Sessions created without a key may upload `max_free_upload_bytes_per_day` together in a UTC day, and take at most `max_free_upload_bytes_per_network_per_day` of it from one network (`free_uploads` in D1, migration 0006). The session object counts a file against both before it stores anything for it, in one statement, so two files declared at once in different sessions cannot both take the last of it. A file refused later gives its share back; a deleted file does not. Past either ceiling the declaration is refused with `limit_free_daily` or `limit_free_network` (429), and the client does not retry it. The start page and the plan table show the per-network number only; the total is not shown, and a visitor meets it only as the `limit_free_daily` message. It is what bounds what free sessions can cost; see `THREAT-MODEL.md`, "What abuse can cost".

## Client engine

`apps/ui/src/modules/transfer` has no DOM dependency beyond `fetch`, `Blob` and the compression streams, and is tested in Node against an in-memory server.

- **Compression** is decided per chunk by `CompressionAdvisor`: skip known-compressed types, sample 256 KiB, compress the chunk only if the sample shrank, pause sampling after repeated misses, and stop when the measured compression speed cannot beat the measured network speed.
- **Chunk size** is 8 MiB on every device. Larger chunks would mean fewer requests, blob writes and session-object calls, but on onesend.click, measured on 04/12/2026 in turns on one line, 16 MiB chunks uploaded at 11–19 MB/s and 32 MiB at 9–21 MB/s against 18–21 MB/s for 8 MiB, and held more memory (a 1 GB upload: about 1.2 GB more for the browser with 32 MiB, 0.5 GB with 8 MiB). Why the larger requests are slower was not established.
- **One memory budget per device.** `deviceBudget` sizes it from what the browser tells: `navigator.deviceMemory` and whether it is a phone (`userAgentData.mobile`, otherwise the user agent; an iPad by its touch screen). It is 32 MiB per GiB on a computer and 24 MiB per GiB on a phone, kept between 32 and 256 MiB; a browser that does not tell its memory (Safari, Firefox) counts as a 4 GiB computer or a 2 GiB phone. Each chunk that moves counts twice its size (held sealed, and once more as the request body or once opened). `MemoryBudget` is shared by every upload and server download on the page: a chunk waits for room before it is read from the file or fetched, and keeps it until it is sent or written to the sink. Room goes in the order it was asked for, so the chunk a download writes next is never stuck behind chunks fetched after it. A computer, or a phone with 4 GiB or more, moves 6 chunks up and 4 down at once, as before; a phone with 2 GiB moves 3, and one with 1 GiB 2. A file with larger chunks, from another client, still downloads, one chunk at a time if the budget holds no more. Transfers from a device on the same network have their own bound: 1 MiB chunks and a short acknowledgement window.
- **Concurrency** is tuned while running: more chunks at once while throughput grows, fewer after a drop or an error, never more than the budget holds.
- **Resume** asks the server which chunks it holds and sends the rest. Given a journal (`UploadJournal`), an upload hands it the SHA-256 of each chunk's plaintext before sending the chunk, and `checkSameFile` (`resume.ts`) tells whether a file picked again is the one being sent; see "Resuming uploads".
- **Backpressure**: downloads fetch at most a few chunks ahead of what the sink has written, and no more than the budget holds.

The engine currently runs on the page's thread; all heavy work in it (encryption, compression, network) is asynchronous and native. It has no dependency on the page, so it can move to a Web Worker unchanged.

## Resuming uploads

An upload that stops goes on later and sends only the chunks the server does not hold: within a page, after the network drops or the server is busy, and after the page is gone, by a reload, a closed tab or a crash, as long as the session lasts and the same file is chosen again. Downloads, and transfers on the same network, do not resume (decided 05/12/2026): a download that fails is started again.

- **What the browser keeps** (`shared/lib/upload-records.ts`): in an IndexedDB database of its own, `onesend-uploads`, for each upload under the session code and the file id, the name, size, last modified time and type, the chunk size and count, and the SHA-256 of each chunk's plaintext, 32 bytes per 8 MiB chunk. A chunk's hash is written before the chunk is sent (`features/session/journal.ts`), so every chunk the server holds has one. If the browser cannot keep them (private browsing, a full disk), the upload still goes on, and only a resume after the page is gone is lost. They go when the file is complete or deleted, when a page finds the file no longer in the session, and when the session ends or expires (`forgetSession`). The database is apart from the app's own (`onesend`, `shared/lib/store.ts`), which keeps its version: the release before this one still opens it after a rollback.
- **Tried again by itself** (`features/session/retry.ts`). Within one try, each chunk is retried (`withRetry`). A try that still fails on the network or a busy server (`isRetryable`) is tried again 2 seconds later, then after 5, 15 and 30 seconds, then every minute while the session lasts, and at once when the network comes back (`online`) or the page is shown again. A try that sent something starts the count again. The transfer row counts the seconds down; "Dừng" stops it, and an upload stopped by hand waits for "Tiếp tục". A refusal, such as a full session, is not tried again.
- **After the page is gone.** The session page lists this device's files that are still uploading and that this browser kept a record of, as "Đang tải lên dở · 40%" with what happened and what to do, and no download. The person chooses the file again (`Transfers.pickAgain`), and it is checked before anything is sent (`checkSameFile`): the same size and last modified time, then each chunk the server holds is hashed and compared with its kept hash, at hundreds of megabytes a second. Any difference refuses it (`not_same_file`) and sends nothing; a chunk held without a kept hash cannot be vouched for (`unverifiable`: delete the file and send it again). Then the missing chunks are sent, under a new grant.
- **Without choosing it again: Chrome and Edge 158 and later, on computers** (`shared/lib/file-handles.ts`). A file dropped onto the page (`DataTransferItem.getAsFileSystemHandle`) or chosen through the browser's own picker (`showOpenFilePicker`, which the "choose files" buttons open there) comes with a handle, kept in a store of its own. After a reload the half-sent file offers "Tiếp tục": one click reads the handle back, lets the browser ask for permission if it no longer has it, checks the file as above and sends the rest. If the browser refuses or the file has moved (`read_denied`, `file_changed`), the person chooses the file again. A handle is read back only on that click, never as the page opens: reading one back crashed the whole browser in Chrome for Testing 153, the Chromium Playwright brings (checked 05/12/2026), and Opera users report the same crash; Google Chrome 158 reads it back without trouble. Other Chromium browsers, phones, Firefox and Safari keep no handle and choose the file again.
- **One page at a time.** A page holds a Web Lock (`onesend:upload:<code>:<file id>`) for each upload it has and each half-sent file it offers, so two tabs of one browser never send, or offer to finish, the same file. Another tab offers it once the first lets go: the upload finished, or the tab closed.
- **What does not resume.** An upload begun in another browser or device, or before this release, or whose record was not kept, stays as before: "uploading", holding its space, until it is deleted or the session ends. The last modified time must match exactly, so a file whose time changed is refused even with the same bytes. A phone may give a photo the time it was picked, not the time it was taken (reported for iOS), so a photo chosen again from the library can be refused. This is on purpose: the time is the only check on the parts not yet sent, so without it a file edited there, with its size unchanged, would arrive half old and half new.

## Files shown in the page

A device can look at an image, a PDF, a video or a sound in the session's page, without saving it (`features/session/viewer`). It is opened in the browser, as a download is: the server still sees sealed chunks only.

- **The end of its name says what a file is** (`shared/lib/file-kind.ts`), never the type its sender declared, and its bytes reach the browser as that type and no other. Shown are images (JPEG, PNG, GIF, WebP, AVIF, SVG, and HEIC in Safari), PDFs, and the video and sound the browser says it plays; nothing that runs, such as HTML, is among them. The app ships no decoder but pdf.js. A file that turns out to be something else says so, with a button to download it. Its size matters too (`features/session/showable.ts`): an image is opened whole, so it must fit in the device's memory budget, and pdf.js sets memory aside for all of a PDF, so one must fit in four.
- **Looking at a file is downloading it.** It registers a download first, as saving it does, which the server counts once per device and file as always; otherwise a session that ends after a number of downloads could be seen whole without one. The download stays open while the file is shown (`Transfers.view`), so that such a session does not end meanwhile; nor does the viewer lead on to the other images there, since each would count. A file this page sent is read from the device, and any other of this device's from the server without counting.
- **Read at any place** (`SealedFile` in `modules/transfer`). What shows a file asks for bytes anywhere in it. Only the chunks that hold them are fetched and opened, and the last three stay, since most reads go on where the one before ended.
- **Video and sound start and jump at once**, whatever their size. They play in a frame at `/dl/play/<token>`, a page the download service worker makes up. That page is in the worker's scope, so what its player asks for (`/dl/media/<token>`, with a `Range`) reaches the worker too. The worker asks the app's pages for those bytes; the one that made the token reads them and hands over at most 2 MiB, which the worker answers as `206 Partial Content` (`modules/download`: `media.service.ts`, `sw.ts`). It remembers nothing between two requests, since a browser may stop it while a video is paused. The app draws the controls itself, over the player in the frame, which is of its own origin. Where there is no worker, a file that fits in the memory budget is fetched whole first.
- **SVG** is drawn by an `<img>`, which runs no script, from a `data:` address: opened in a tab of its own, it belongs to no site.

**PDFs** are drawn by pdf.js, which reads whatever somebody sent and has let a crafted PDF run script before (CVE-2024-4367). So it runs on another origin than the app, view.onesend.click, in a page that holds nothing (`apps/ui/src/modules/pdf-viewer/plugins/pdfjs`); `THREAT-MODEL.md`, "Files shown in the page", says what that gains.

- The app shows that page in a sandboxed frame. Once it says it is there, the app gives it a task (to show a PDF, or to draw its first page small), the PDF's size and a message port, through which it asks for the bytes pdf.js needs (`PDFDataRangeTransport`) and is handed them opened. A large PDF thus opens with little of it fetched. `view/protocol.ts` lists all the two may say; the app listens to that frame on that origin only, and checks what it hears (`fromView`).
- Only the pages in the window and next to it are drawn, one at a time, so a long PDF takes no more memory than a short one. Their words lie over them, to be selected. A PDF's own script, links and forms do nothing. One with a password asks for it there.
- The page's build holds pdf.js with its fonts, character maps and decoders, and nothing of the app. Its Worker adds its policy and its one setting, the app's origin.
- The app is built for one viewer (`VITE_VIEW_ORIGIN`, `view/origin.ts`). Built without naming one, it uses onesend.click's, on onesend.click only; elsewhere, PDFs are downloaded.

## Thumbnails

The list of files has a small picture of each image, video and PDF. The server cannot read files, so the device that sends one makes its picture (`features/session/thumbs`), seals it (`PROTOCOL.md` §7.1) and stores it beside the file.

- **Making one.** An image is decoded by the browser and drawn small; of a video it is the frame a second in, or the middle one of a shorter one; of a PDF the first page, drawn by the PDF viewer in a frame nobody sees, which hands back the picture alone: pdf.js does not run on the app's origin even for one's own file. A file goes without when its picture would take more than two seconds or, of an image, more than four memory budgets: the list then prints its type instead. It is made while the file uploads and holds nothing back.
- **Storing one.** Under the file's upload grant (`PUT …/thumb`), once per file. Thumbnails take none of the session's space; a session takes 64 MiB of them, which is more than a thousand, and no more. Each goes when its file does.
- **Showing one.** The session's view marks the files that have one, and a page fetches those in the window or near it, four at a time (`GET …/thumb`). That is not a download and counts toward nothing. It is drawn by an `<img>` from a `blob:` address, if it is a JPEG of at most 320 pixels.

## The paid plan

The paid plan is sold as **keys** (the server's `features/pass` and `features/orders`). A key is 20 random characters, about 100 bits; the database keeps its hash.

- **Orders.** `POST /api/orders` takes the days and the space the buyer chose, checks them against the `plus_days` and `plus_storage_gib` settings, and prices them with `plusPrice` (`@onesend/server/contract`, the same function the dialog shows the price with) from the `plus_price` setting. It creates an unpaid key with that space and an order with a short reference that records the days, the space and the amount. Settling an order (`OrderService.settle`) first checks that the payment is exactly the order's amount, through the order's provider; then it marks the order paid and starts the key in one D1 transaction, and records that it did, so a repeated payment notice adds the days once. A key is bought once; nothing adds days or space to it later.
- **Payment** is a module of the server's, `modules/payment`, with two plugins. The simulated one: `POST /api/orders/:id/simulated-payment` settles an order, only when `PAYMENT` is `simulated` and the request's host is local. SePay's (`plugins/sepay`): `instructions()` answers a bank transfer (bank, account, holder, the exact amount, the order's reference as the content) and its VietQR text (`vietQrPayload`, `@onesend/server/contract`), which the page draws as a QR code. SePay posts each transfer to `POST /api/payments/sepay`; `readNotice` accepts it only with a valid `X-SePay-Signature`, an HMAC-SHA256 of `<X-SePay-Timestamp>.<body>` with the webhook's secret, timestamped within five minutes. `OrderService.receiveNotice` looks for order references (`OS` and 8 characters of the key alphabet) anywhere in the transfer's text, since banks add their own words, and settles the first order found when the amount is exact. Anything else is logged and still answered `{"success": true}`: SePay sending it again would change nothing. `GET /api/orders/:id` tells the waiting page when its order is paid; the page also keeps the order (`pending-order` in IndexedDB) and finishes it on a later visit.
- **Told in the chat.** An order placed from the chat (see "Chat") carries the conversation's code, kept in its row until it is paid. When it is, or when money of another amount comes for it, `OrderService` tells the conversation: its reference and amounts, the days and the space, never the key, which only the buyer's page has. The contract is in `modules/chat/ports`; StepX's plugin (`plugins/stepx`) POSTs to a callback key's address, signed as Standard Webhooks has it, and tries three times. It does so after the notice is answered (`waitUntil`), so a chat that cannot be reached changes nothing about a payment.
- **Devices.** Activating a key on a device (`POST /api/pass/activate`) gives it a random token, kept as a hash. One statement adds the device only while the key has fewer than its maximum, so two devices cannot take the last place at once. A device is signed out with the key or with a token of the same key.
- **Sessions.** A device sends its token in the `x-onesend-pass` header when it creates a session. The session gets the key's plan, may hold all of the key's space, and lives until the key ends, never less than the plan's own lifetime (a day) and never more than `max_session_days` (30). When a file is declared, its session object adds the file's reserved bytes to the key's `used_bytes`; one statement refuses the file (`LIMIT_PASS_BYTES`) when that would pass the key's space. The space is what the key's sessions may send, not what they hold: deleting a file does not give it back. What of a file was never uploaded (reserved less stored) goes back when the file is deleted or its session ends, and a declaration refused later gives back all it took.

## Sponsor slot

A sponsor pays for the free sessions for a period, and every page names it under the sheet (`features/sponsor`, on the server and in the ui). It is the instance's only advertising, and it is built so that it changes nothing in what a page loads or runs.

- **Data, like the limits.** A sponsor is a row in `sponsors` (`modules/database/migrations/0003_sponsors.sql`): id, name, link, logo, and the period it is shown in. `npm run sponsor` adds, lists and ends rows, so a sponsor changes without a deploy. One is shown at a time: of the rows whose period covers now, the one that started last. `GET /api/config` carries it as `sponsorship`, together with the `sponsor_contact` setting, the address the support dialog invites sponsors to (empty leaves the invitation out), and `donation` (see "Support button").
- **The logo is ours to serve.** It is stored in the row (a BLOB of at most 100 KB) and served by this Worker at `GET /api/sponsors/:id/logo`, so a page that shows it asks no other origin for anything and the Content-Security-Policy is unchanged. Only PNG, JPEG, WebP and AVIF are accepted, never SVG, which is a document that can carry script. The format is read from the bytes when the row is written and again before every response, and the response carries `Content-Security-Policy: default-src 'none'; sandbox`, so opened on its own it runs nothing. The logo is served only while its sponsor is the one shown.
- **Checked twice.** The table's CHECK constraints and the wire schema (`Sponsor` in `apps/server/src/shared/contract`) both demand an https link, a name of at most 60 characters and a known image type. A row written by hand that the schema refuses hides the slot instead of reaching a page.
- **Views are totals.** Every logo request adds one to that sponsor's count for the UTC day in `sponsor_views`. API responses are never cached, so each page that shows the logo asks once, and the image loads lazily, so a page whose slot is never scrolled into view counts nothing. No address, session or device is recorded, so the count cannot tell one visitor from another. Clicks are not counted: the link goes straight to the sponsor, who measures visits with campaign tags in their own link.
- **Plus pays its own postage.** A device with an active key sees no slot under the sheet; the support dialog, which it can still open, names the sponsor. While the key's state is still loading the slot waits, so it never appears and then goes. With no sponsor there is no slot at all.

## Support button

Every sheet has a puppy peeking over its top edge (`SupportPeek` in `apps/ui/src/features/sponsor`), on every page and every device, a Plus device included. It is how the instance asks for support: the puppy, Cún Nâu, asks to be fed, in rhyme now and then, and pressed, it opens the support dialog, with a gift by bank transfer (a spoon of kibble, a bowl or a sack), the sponsor of the moment and the paid plan. That a gift buys nothing is in the terms, which the dialog links to.

- **On every sheet, from the build.** `Sheet` draws whatever the `SheetTop` context holds above its top edge, and the app gives it the puppy, so the prerendered pages carry it and nothing moves when the script arrives. The drawings are inline SVG (`Puppy.tsx`) and the look and motion are classes in `styles.css` (`.pup`), since the policy refuses `style` attributes. The script only sets CSS variables through the CSSOM (`--look-x`, `--look-y`: the eyes follow the pointer) and runs the Web Animations API, both of which the policy allows.
- **Cut by the edge, not hidden behind it.** The head rises inside a window whose bottom is the sheet's outer edge (`overflow: hidden`), and the paws rest on the edge in front of the sheet. A negative z-index would put it behind the sheet, and out of reach of the pointer.
- **The puppy jumps onto the dialog.** Pressed, it jumps from behind the sheet to its seat in the corner of the dialog (a native `<dialog>`), which appears under it, and sits there, bouncing, panting and wagging its tail; asked to close, however that is, the dialog leaves the closing to the puppy, which jumps home as the dialog goes, then says thanks. `jump.ts` writes the jump's keyframes: a crouch, a parabola high enough to clear the sheet's edge, leaning into the jump, and a squash on landing, with both ends upright so that the whole puppy in the air (`PuppySitting`) takes the place of the head over the sheet, or of the puppy in the seat, unseen. It jumps in a popover shown after the dialog, the only way to draw over a modal dialog and its dimmed page; the keyframes clip the popover at the sheet's edge while the puppy is behind the sheet. `--sit-clock` starts every drawing of the sitting puppy at the same moment, so the one in the air and the one in the seat move alike. With reduced motion, or a browser without popovers, there is no jump: the dialog opens and closes at once, the puppy already in its seat, and nothing moves.
- **Gifts go to the account orders are paid to.** `sponsorship.donation` in `GET /api/config` (bank, account, holder, and the content that marks a gift) is set only when the payment provider has an account and the `donation_memo` setting is not empty (migration 0015, `npm run sponsor -- donate`). The VietQR code is drawn in the browser, without an amount when the giver picks their own. A transfer that pays no order is checked for that content (`isDonation`, which ignores case, spaces and accents, as banks change them) and logged as `payment.donation` with SePay's transaction number and the amount, instead of `payment.unmatched`. A gift from the chat has the conversation's code after that content (`donationChat`), and the conversation is told of it. Nothing is stored.
- **Only with something to offer.** The puppy is left out where the instance has no gift content, no sponsor, no contact and no paid plan.

## Chat

In the corner of every page a puppy, Cún Nâu by name, leans out of a round window, beside itself that somebody has come (`ChatDog` in `apps/ui/src/features/chat`). Pressed, it opens a chat: StepX's, which answers about onesend and chats.

- **After the page, not in it.** `ChatCorner` draws nothing at build time and loads the puppy's script and styles once the page is there, so no page waits for it. An instance without a chat (`VITE_CHAT_ORIGIN` empty) has no puppy.
- **A jointed figure.** `Dog.tsx` is the puppy as one SVG whose moving parts are groups with a class each; `chat.css` says where each joint is and what the puppy does at rest. A trick (`acts.ts`) is data: which part has been moved how far by which moment. The Web Animations API plays it, from rest to rest, so any trick can follow any other.
- **A life of its own.** `life.ts` decides what it does when: it rolls in, says hello, then does one trick after another, talking all the while (`talk.ts`), hardly resting at first. It rests longer on a session's page, stops while the visitor types or a dialog is open, offers to catch a file dragged over the page, falls asleep when nobody has stirred for a minute and wakes with a start. With reduced motion it says hello and sits still.
- **The chat is somewhere else.** `ChatPanel` is a frame with a page of the chat's own origin (`apps/ui/src/modules/chat/plugins/stepx`); see the threat model, "Chat". It is loaded when the puppy is first pressed and kept from then on, so that a conversation goes on where it was left. The page starts StepX's script, opens its chat and tells the app when it is open and when the visitor closed it there. On a phone the chat is the whole screen, down to the keyboard.
- **Paid in.** A visitor who wants to pay is given a pay link (`apps/ui/src/modules/chat/ports/chat.port.ts`): the pay page's address, `/pay`, with what is paid for and the conversation's code behind the `#`. The chat's page finds the link in what StepX's script has drawn, the last one if there are several, and shows the pay page in a frame under that message, as tall as the page says it is. The page (`features/pay`) is the app's own: the upgrade dialog's steps, or the support dialog's gift, on a small sheet. It watches for the money itself, and the app's pages open in the same browser hear of the key from it (`followPass`); the chat hears of the money from the server. Followed, the link opens the same page in a tab.

## Visit counter

Every page shows, in its footer, how many onesend pages are open now, how many browsers opened onesend today and how many since counting began (`apps/ui/src/features/stats`, `apps/ui/src/shared/lib/live-stats.ts`). It is counted by onesend itself, with nothing loaded from anyone else, for the same reason the sponsor slot is: a page holds keys. (Google Analytics, which a build can turn on for the public pages, is separate: see "Google Analytics".)

- **One object for the site.** `PresenceObject` (`features/stats/presence.object.ts`, a SQLite-backed Durable Object named `onesend`) holds a hibernatable WebSocket from every open page, opened at `GET /api/stats/live` (`stats.controller.ts`). Their number is "online now". Idle sockets cost nothing while the object hibernates; the keep-alive ping is answered without waking it.
- **What a page says.** The first connection of a page load carries `view=1`. If the browser has not been counted on the current counting day, it also carries `new=1` and then remembers that day in `localStorage` (`onesend.countedDay`): a date, the same for every browser counted that day, never an identifier. A counting day runs from midnight in Vietnam (`countingDay` in the contract). A reconnection after a drop, or a page shown again after it let its connection go (hidden for five minutes), counts nothing new, even past midnight: a page left open counts toward a new day only when it is loaded again. The object holds to that too, counting `new=1` only beside `view=1`, so a page still running older code cannot count its browser again by reconnecting (a deploy reconnects every open page). Where `localStorage` is blocked, the browser is counted at each page load.
- **Totals only.** The object keeps one row per counting day: pages opened, browsers, the most pages open at once and when. "Today" is that day's browsers; "total" is the sum over all days, so a browser counts once per day it visits. About once a minute the object copies the rows that changed to D1 (`visit_days`, migration 0012) for `npm run stats`; the copy is idempotent, so a missed one is made up by the next.
- **Numbers in memory.** The object's store (`presence.store.ts`) keeps what each visit and each broadcast need in memory: the day's browsers and peak, the total, and what is still to do. It reads them from storage the first time after the object wakes (hibernation clears memory) and keeps them in step with every write, since every write goes through it. A visit then writes its count and reads nothing; the sum over all days is taken once per wake, not once per visit.
- **One message per change, not per arrival.** A page hears the numbers when it connects; the others hear a change in one broadcast five seconds later (the object's alarm), however many pages came and went meanwhile.
- **Inflating it takes effort.** The API refuses a stream whose `Origin` is another site, so a page elsewhere cannot make its visitors' browsers count here. `RL_LIVE` limits how often a network opens streams, and the object holds at most 20 open streams per network, telling networks apart by the keyed hash the API hands it with each stream (a socket tag, gone when the page closes). A client that is not a browser can still send `new=1` as often as the limits allow; the numbers are a gauge of use, not an audit.

## Interface

The web app has one visual idea, an airmail letter: a sheet of paper with the red-and-blue edge of an airmail envelope lies on a dark desk, and on it are a stamp, ruled fields and a letter slot. It is the product's own claim as a picture. A file travels sealed, and whoever carries it cannot open it.

- `apps/ui/src/shared/styles.css` holds the look: the colours, named after what they are in that picture and defined once for light and for dark, and the few drawn parts (the edge of the sheet, the perforation of a stamp, the slots of the code field). The stock Tailwind palette is switched off there, so a component can use those names and nothing else.
- `apps/ui/src/shared/components/ui.tsx` holds the parts pages are built from. Pages arrange them and add no colours of their own.
- The two ways to send, with a code and P2P mode, are folder tabs at the top of the sheet (`components/ModeTabs.tsx`). Each is a page of its own.
- The start page has two tabs, Send and Receive, and shows one of them. Send gathers files in the letter slot and text on a ruled pad, and lists what was chosen, each with a way to take it out again. Nothing leaves the device until Send is pressed: that creates the session and hands the files and text to its page in memory (`features/session/hand-over.ts`). How others get in, and what they may do, is set under Options, which start open; folded away, they have what is set written on the fold. The quick way in has no box there: it is the one used when neither of the others is ticked. Receive is the code field.
- A session page is its code, then the workspace: the letter slot and the files on one side, the text on the other (`.workspace` in `styles.css`; one above the other on a narrow screen). A file's picture is a stamp; one without has its type on a plain label in its place. No device lists, no choice of route.
- In P2P mode a device is a stamp with its name on it (`.dev`). Two that are connected have a session's workspace, without the code.
- A file looked at lies on the desk, as large as the window, under a bar of paper with its name, the download and the way back (`.viewer`).
- The text box is a ruled writing pad (`.pad`). It says in a few words whether what was typed is saved; there is nothing to press.
- Two typefaces, Archivo and IBM Plex Mono, are built into the app and served from its own origin, so opening a page tells no third party about it. `apps/ui/src/shared/fonts.css` declares them.
- The sponsor slot is drawn as a postage-paid imprint: the box a sender who has paid the postage prints where a stamp would go, beside the wavy lines of a franking machine. It lies on the desk under the sheet, printed on stamp paper so that a sponsor's logo keeps its colours in the dark theme. With no sponsor, nothing is drawn there.
- The support button is a puppy peeking over the top edge of the sheet, its paws on the airmail edge and the tip of its tail wagging further along. Pressed, it jumps out onto its dialog and sits in the corner, its feet on the line under the title.

## Public pages and search engines

The start page, the page of P2P mode, the guides and the three policies are rendered to HTML when the app is built, so a search engine or a link preview reads the page itself without running the app, and a visitor sees it before the script has loaded. Sessions are never rendered this way: a session's page is private, and the server sends `X-Robots-Tag: noindex` with it.

- **One address per language.** Vietnamese pages sit at the bare address (`/`, `/policy/terms`) and English ones under `/en` (`/en`, `/en/policy/terms`). A guide's address is in its own language's words (`/gui-file-dung-luong-lon`, `/en/send-large-files`; `GUIDE_SLUGS` in `src/shared/lib/router.ts`), and one language's words under the other's address is not found. Each page names the other as its alternate (`hreflang`), and the bare address is the default. A session has one address, in whatever language the visitor reads. An address that is public must stay: search engines know it.
- **The guides** (`apps/ui/src/features/guide`) answer what people search for: sending from a phone to a computer, large files, iPhone and Android, text, and what onesend is (the about page). They lead to the start page, which stays the tool and nothing else, and every page's footer links to them. Each is a Markdown file in `content/<language>/` that starts with its fields (title, description, published, updated); its short name, for the links to it, is a message (`guide.label.*` in `src/shared/lib/i18n.ts`). Their numbers are the instance's limits when they were written: a change of limits is a change of these files. Tests hold every guide to the lengths below, to links that exist in its own language, and to the same questions in both languages.
- **What a page tells search engines:** its title (at most 60 characters) and description (up to 160), its canonical address and alternates, link-preview tags with its picture, `max-image-preview:large`, and structured data (schema.org, JSON-LD): the site and the app (`WebSite`, `WebApplication`, free of charge) on the start page; on a guide, its trail (`BreadcrumbList`), the guide (`Article`, or `AboutPage`) with its dates, and its questions (`FAQPage`), read from the guide's questions part so that they are the ones the page shows. The policies carry none.
- **The build** (`npm run build -w @onesend/ui`) builds the app, then builds `src/bootstrap/prerender.tsx` for Node (into `dist-ssr/`, never served), and `scripts/prerender.mjs` writes each page into `dist/` from the built `index.html`: `index.html` for `/`, `en.html` for `/en`, `p2p.html`, `en/p2p.html`, `policy/*.html`, `en/policy/*.html`, a file per guide (`gui-file-dung-luong-lon.html`, `en/send-large-files.html`), the not-found page (`404.html`), plus `sitemap.xml` (with each guide's last change), `robots.txt`, `_headers` and `_redirects`. The site's address comes from `SITE_ORIGIN` (onesend.click by default).
- **The headers file** (`_headers`, read by Workers Static Assets) is written by the build from `src/bootstrap/headers.ts`, because it follows from what the build knows: the public pages' addresses, each of which gets `Cache-Control: no-cache, no-transform` (the hashed files under `/assets/` are used from the browser's copy while it asks after them), and whether the build measures them, which decides whether the policy allows Google's tag (see "Google Analytics"). API responses set their own headers in `apps/server/src/bootstrap/app.ts`.
- **An address with no page answers 404.** Workers Static Assets answers an address that has no file with `404.html` and status 404 (`not_found_handling: "404-page"` in `apps/server/wrangler.jsonc`): the app's not-found page, marked `noindex`, with no canonical address. A search engine reads it as missing, not as a copy of the start page. The pages only the browser draws, a session (`/s/<code>`) and `/pay`, have no file: `_redirects`, written from `APP_PATHS` in `src/shared/lib/router.ts`, sends them the start page's HTML with status 200, and `_headers` still matches their own address. A new page of that kind needs its addresses in `APP_PATHS`, which its type asks for, or they answer 404.
- **Taking the page over.** In the browser the app hydrates the HTML it was sent when that HTML is the page at this address, in the language the app will use; then nothing is drawn twice. Otherwise (a session's address, which the server answers with the start page's HTML; the not-found page; or a page the visitor reads in the other language) it throws the HTML away and draws the page itself. `public/boot.js` runs before the first paint and hides HTML that is about to be thrown away, so it never flashes; it is a file of its own because the page's policy allows no inline script, and the prerendered HTML has no style attribute for the same reason.
- **What a page loads.** The start page, the pay page and the way into a session are the app's main script. P2P mode, the guides, the policies and the session itself (`SessionView`) are each a script of their own (`shared/components/later.tsx`), fetched when they are first shown; a session's is fetched ahead, from the start page on, and while a device gets in. Until the script of a page is here, the page before it stays on screen. If it does not come, which a new version of the app can cause because it takes the old scripts away, the page says so and offers to load again. For the build to put each module in the script that uses it, `apps/ui/package.json` lists under `sideEffects` the only files that do something just by being imported: a new one belongs there too, or the build leaves it out.
- **The visitor's language wins.** A language chosen with the switch is kept in the browser; opening a public page at the other language's address moves to the page's address in the chosen one, before anything is drawn. A first visit, with nothing chosen, reads the language of the address. Search engines keep nothing between visits, so they always read each address in its own language.
- **Link previews** use `public/og-vi.png` and `public/og-en.png`, and `public/og/<guide>-<language>.png` for the guides, drawn by `scripts/share-images.mjs` in the app's own look, with each guide's heading.

## Google Analytics

A build can measure its public pages with Google Analytics 4 (`apps/ui/src/shared/lib/analytics.ts`), to see how people find it and which pages help. It does so only when `VITE_GA_MEASUREMENT_ID` names a property (`src/config/measurement.ts`; kept in `apps/ui/.env.production.local`, which git ignores). A build without it, a copy of the source included, has no analytics and the strict policy on every page. onesend.click is built with it. The threat model ("Google Analytics") says what loading Google's tag costs.

- **Public pages only.** `startAnalytics()` runs once, before the app renders. A document that opens on any other address (a session, an unknown page) never loads the tag, and the headers file gives `/s/*` a second Content-Security-Policy without Google, which the browser enforces as well. Before the app moves from a public page to another kind of page (`beforeNavigate` in `src/shared/lib/router.ts`), it sets `window['ga-disable-<id>']`, Google's switch, so the tag sends nothing more; it stays silent until the document is closed. Back and Forward move without `navigate`, so a `popstate` listener added before the tag loads does the same: after a reload of the start page, Forward can show a session in a document that measures. So does the page of P2P mode once two devices connect, as its address does not change.
- **Consent where the law asks for it.** `GET /api/config` carries `consentRequired`, true for a request from the EEA, the UK or Switzerland, or whose country Cloudflare cannot tell (`consentRequired` in `features/session/session.service.ts`). There nothing loads until the visitor allows it in the banner (`features/analytics/ConsentBanner.tsx`); elsewhere it loads. Either answer can be changed on the privacy page (`AnalyticsSwitch.tsx`), and is kept in `localStorage` (`onesend.analytics`); turning it off deletes Google's cookies.
- **Little to Google.** Ad storage, ad personalisation and Google signals are off; cookies last 13 months, and only this origin sees them. These settings are queued with `set`, ahead of `js`: a property whose tag lives in a Tag Manager container, as Google now makes them, is configured when `js` runs and ignores the parameters of `config`. Besides page views and scrolls, the app sends six events, which carry counts and no content: `create_session` (which way in: quick, password or end to end; how many files; with text or not), `join_session`, `p2p_connect`, `upgrade_open`, `begin_checkout` and `purchase` (both with the amount in VND).
