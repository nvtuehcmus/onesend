# P2P mode

> **Draft, 05/12/2026. Built in part on 08/12/2026**, more simply than below: finding devices on one network, connecting with a press on each side, files and text. What the code does is in `PROTOCOL.md` §12, `ARCHITECTURE.md` ("P2P mode") and `THREAT-MODEL.md` ("P2P mode"); where this draft says otherwise, they are right. Kept for what is not built:
>
> - comparing a six-digit code on the two screens, with the device keys and the handshake behind it (3.1 to 3.4);
> - remembered devices, and taking files from them without asking (3.6);
> - pairing codes, for two devices the server does not match (2.1);
> - texts sent one by one (3.5): the two devices have a shared text box instead, as a session has;
> - thumbnails of offered files (3.5), and the `p2p_enabled` switch (4).

In P2P mode a device lists the devices near it, on its own local network, that are in P2P mode too. The person taps one to connect, and the two devices then send each other files and text over a direct connection on that network. Nothing is uploaded and nothing travels over the internet: the server only introduces the devices to each other and passes on the few messages that set up their connection.

It is a mode the person chooses on the start page ("Trong mạng (P2P)"). Sessions are unchanged, including their own sending on the local network (`PROTOCOL.md` §10).

## Decisions

- **The person chooses it.** Nothing is sent this way unless they pick P2P mode.
- **Never over the internet.** No STUN or TURN server, and local addresses only, as in `PROTOCOL.md` §10. Two devices that cannot reach each other directly do not connect: the page says so and offers to send by code instead, through the server.
- **Finding devices needs the internet, in a browser.** A web page cannot look for devices on its network by itself, so the server introduces them: both devices need the internet while they find each other and connect, a few kilobytes. Finding devices with no server at all (mDNS) is left to native apps.
- **Free, with no size limit.** The server stores nothing.
- **No resume.** A transfer cut off midway starts again from the beginning.
- **The first connection is confirmed by eye.** Both screens show the same six-digit code. Devices can then remember each other, and later connections need no code.

## 1. Terms

- **Device key.** An ECDH P-256 key pair a browser profile makes the first time it uses P2P mode. Its private key is non-extractable and stays in IndexedDB. The public key is written as its 65-byte uncompressed point (WebCrypto `raw`).
- **Display name.** What a device calls itself, at most 40 characters. At first a random name in the page's language ("Mèo Xanh", "Blue Cat"); the person can change it.
- **Peer id.** 16 random bytes the server gives one connection, as in `PROTOCOL.md` §3.
- **Place.** Where the server introduces devices: a **network** (connections whose requests come from the same IPv4 address, or the same IPv6 /64), or a **pairing code**.
- **Pairing code.** Six decimal digits, first digit 1–9, that the server gives one device for ten minutes so that one other device can meet it.
- **Remembered device.** Another device's device key, kept with a pair secret (3.6) after a connection confirmed by the code.

## 2. Finding devices

### 2.1 Places

A page in P2P mode opens a WebSocket at `GET /api/p2p/live`. The server puts it in the place of its network, named by the keyed hash of the network the limits already use (`networkOf` in `shared/util/network.ts`), so the server never keeps the address itself.

A device can also meet one device of another network, by code:

- `GET /api/p2p/code` opens a second socket in a new pairing-code place and answers with the code. The device shows it, as digits and as a QR code of the link `https://<host>/p2p#ma=<code>`. The code travels after `#`, so it is not part of any address the server sees; the page that opens the link reads it and meets the code itself.
- `GET /api/p2p/code/<code>` opens a socket in that code's place.

A code's place admits its holder and one other device, then admits no one more; it closes ten minutes after it was made. Entering a code that has no holder counts as a failed entry of the network, exactly as a wrong session code does (`PROTOCOL.md` §5.5), so pairing codes cannot be guessed at speed either.

### 2.2 Messages between a device and its places

JSON text frames. Server to device:

```
{"t":"welcome","peer":<id>,"peers":[<id>…],"here":<n>}   its own peer id; the others here, newest
                                                         first, at most 24; how many are here in all
{"t":"arrived","peer":<id>}
{"t":"left","peer":<id>}
{"t":"signal","from":<id>,"data":<string>}
{"t":"code","code":"123456","expires":<ms since 1970>}   on a pairing-code socket, to its holder
{"t":"error","code":<ApiErrorCode>}
```

Device to server:

```
{"t":"signal","to":<id>,"data":<string>}                 at most 12 KiB
```

The server passes a signal only to a connection of the same place, and at most 120 a minute from one connection. `data` is the JSON of `PROTOCOL.md` §10 (`offer`, `answer`, `ice`, `restart`) as text. **It is not sealed**: two devices that have never met share no key, so the server can read these messages. What it can do with them is in section 6.

### 2.3 Probing

When a device learns of another device in one of its places, it tries to connect to it at once, before anyone taps anything. The side with the smaller peer id makes the offer, and the address rules of `PROTOCOL.md` §10 apply on both sides. The channel opens on its own if the devices can reach each other directly, usually in under a second; a probe that has not opened after 8 seconds has failed.

- **Only devices that connected are listed.** The list shows whom this device can send to, not who is on the same internet connection. A stranger behind the same address (a mobile network, a café) is not listed, because the two devices cannot reach each other directly.
- **Failures are counted, not hidden.** `here` minus one, minus the devices listed, is the number of devices in P2P mode on this network that this one cannot reach. The page says so ("2 máy cùng mạng nhưng không nối thẳng được"): the network probably keeps its devices apart, as many public and office networks do.
- **Names travel on the direct connection.** Each side sends its display name there (3.2), so the server never learns it.
- At most 24 other devices are listed, and probed.

The probe's connection is the one the devices use if the person connects (3.3), and it stays open while both pages stay in P2P mode.

## 3. On the direct connection

This section is written to become `PROTOCOL.md` §12. Notation as in `PROTOCOL.md` §2; `S` and `E` are public keys (65 bytes), `s` and `e` their private keys. `DH(a, B)` is the 32-byte x-coordinate of the ECDH P-256 shared point (WebCrypto `deriveBits`, 256 bits). Binary values in JSON are base64url.

Added primitives: ECDH on P-256 (WebCrypto, every supported browser) and HMAC-SHA-256.

### 3.1 Greeting

The first two messages each side sends on a new channel:

```
{"t":"hello","v":1,"label":…,"nonce":<16 bytes>}
{"t":"known","tags":[<16 bytes> × 32]}
tag = first 16 bytes of HMAC-SHA-256(pair secret, "onesend/v1/p2p/known" ‖ the other's nonce)
```

`label` is the display name. A device puts in `tags` one tag for each device it remembers (3.6), the 32 it connected to last, fills the rest with random bytes and shuffles them. It looks for `HMAC-SHA-256(pair secret, "onesend/v1/p2p/known" ‖ its own nonce)` of each device it remembers among the tags it received: one that is there is listed as a remembered device. A tag is new for every connection and means nothing to a device that does not hold the pair secret, so the tags tell no one else how many devices this one remembers or which.

The greeting only orders and labels the list. Who is on the other end is established when connecting.

### 3.2 Connecting

I is the device whose person tapped "Kết nối", R the other.

```
I → R  {"t":"ask","s":S_I,"e":E_I}
R → I  {"t":"no"}                                             R's person declined
R → I  {"t":"yes","s":S_R,"e":E_R,"c":C_R,"known":<bool>}
I → R  {"t":"nonce","n":N_I,"known":<bool>}
R → I  {"t":"nonce","n":N_R}
I ↔ R  {"t":"confirm","mac":<32 bytes>}                       both, in either order
I ↔ R  {"t":"match"}                                          only if the code is shown (3.4)
```

- `S_I`, `S_R`: the device keys. `E_I`, `E_R`: ECDH P-256 keys made for this connection and dropped after it. `N_I`, `N_R`: 32 random bytes each.
- `known` is true when the sender holds the other's device key, exactly the key it just received, as a remembered device.
- `C_R = SHA-256("onesend/v1/p2p/commit" ‖ S_I ‖ E_I ‖ S_R ‖ E_R ‖ N_R)`. R commits to its nonce before it sees I's; I checks the commitment when `N_R` arrives and ends the connection if it does not match.
- A device ends the connection if a public key is not a valid P-256 point (WebCrypto refuses it on import), or if a message arrives out of this order.

### 3.3 Keys of a connection

```
fp_offer, fp_answer = SHA-256 fingerprints (32 bytes) of the DTLS certificates of the side that made
                      the WebRTC offer and of the side that answered, as this device reads them from
                      its local and remote session descriptions
T     = SHA-256("onesend/v1/p2p/transcript" ‖ fp_offer ‖ fp_answer ‖ S_I ‖ E_I ‖ S_R ‖ E_R)
salt  = SHA-256(T ‖ N_I ‖ N_R)
Z     = DH(e_I, E_R) ‖ DH(s_I, E_R) ‖ DH(e_I, S_R)          on I
      = DH(e_R, E_I) ‖ DH(e_R, S_I) ‖ DH(s_R, E_I)          on R: the same 96 bytes
connection key = HKDF(Z, salt, "onesend/v1/p2p/connection-key", 32)
confirm key    = HKDF(Z, salt, "onesend/v1/p2p/confirm-key", 32)
mac (from I)   = HMAC-SHA-256(confirm key, "onesend/v1/p2p/confirm" ‖ 0x01)
mac (from R)   = HMAC-SHA-256(confirm key, "onesend/v1/p2p/confirm" ‖ 0x02)
code           = u32be(first 4 bytes of SHA-256("onesend/v1/p2p/code" ‖ salt)) mod 1 000 000
```

The code is shown as six digits, zeros in front if needed, in two groups of three: `048 219`.

A device checks the other's `mac` before anything else is sent. A wrong one ends the connection, and the page says that a safe connection could not be made: either side may have been interfered with, and the page cannot tell which.

What each part does:

- **The ephemeral keys** (`E`) make every connection's keys new, so a device key that leaks later does not open what was sent before.
- **The device keys** (`S`) make the connection key depend on holding the private device keys. A device that knows the other's device key therefore knows, once the `mac` is right, that it is talking to that device.
- **The fingerprints** in `T` tie the keys to this DTLS connection. A server that changed the fingerprints in the signals, to sit between the devices, makes each side compute a different `T`.
- **The commitment** stops someone in the middle from choosing nonces until the two codes agree: each nonce is fixed before the other is known, so the two codes are independent and agree once in a million.

### 3.4 When the code is shown

A device shows the code unless it holds the other's device key and the other said `known: true`. Both devices then reach the same answer.

- **Code shown.** Each person checks that the other screen shows the same six digits and taps "Khớp" ("they match"); their device sends `match`. The connection is ready when a device has sent `match` and received one. "Không khớp" ends it. The page tells people plainly not to tap "Khớp" without looking at the other screen: that check is the only thing that keeps the server out of a first connection.
- **No code.** Both devices remember each other, and the right `mac` proves it. The connection is ready at once.

After a connection confirmed by the code, each page offers to remember the other device ("Nhớ máy này", ticked by default): see 3.6.

### 3.5 Sending

Each direction has its own key, which plays the part of the session key of `PROTOCOL.md` §4 for everything that side sends: its metadata key seals item records, its file keys seal chunks and thumbnails (§7.1), and its note key seals texts.

```
key, I to R = HKDF(connection key, "", "onesend/v1/p2p/direction" ‖ 0x01, 32)
key, R to I = HKDF(connection key, "", "onesend/v1/p2p/direction" ‖ 0x02, 32)
```

A message sealed by one side therefore never opens as one sent by the other.

Files move as on the local network of a session: the `item`, `pull`, `ack`, `done` and `cancel` messages and the chunk frames of `PROTOCOL.md` §10, 1 MiB chunks sealed as in §6, at most eight unacknowledged. P2P mode adds:

```
{"t":"item","id":…,"record":…,"batch":<16 bytes>,"thumb":…}   as §10, with the batch it belongs to and,
                                                              optionally, its sealed thumbnail
{"t":"batch","id":<16 bytes>,"count":<n>}                     every item of the batch has been offered
{"t":"take","batch":…}                                        the receiver accepts the batch and pulls
                                                              its items, one after another
{"t":"skip","batch":…}                                        the receiver declines it; the sender drops it
{"t":"text","sealed":…}                                       a text (below)
{"t":"bye"}                                                   the page leaves P2P mode or disconnects
```

A text is sealed with the sending direction's note key:

```
sealed = 0x01 ‖ nonce(12) ‖ AES-256-GCM(note key, nonce, "onesend/v1/p2p/text" ‖ 0x01, padded) ‖ tag(16)
padded = text in UTF-8 ‖ 0x80 ‖ 0x00…   up to the next multiple of 256 bytes
```

The receiver opens records, chunks, thumbnails and texts with the checks of `PROTOCOL.md` §6, §7 and §10, so section 9 of that document holds here as well. A transfer that is cut off is not resumed: the receiver drops what it has and the sender can offer the files again.

### 3.6 Remembered devices

After a connection confirmed by the code, if the person keeps "Nhớ máy này" ticked, the device stores in IndexedDB:

- the other's device key (65 bytes);
- the pair secret, `HKDF(connection key, "", "onesend/v1/p2p/pair-secret", 32)`, which both devices derive alike;
- the other's display name at that moment, the date, and whether to take its files without asking (off at first).

A device that remembers someone answers its `ask` with `yes` without asking its person only when "Tự nhận từ máy này" is on, and then also takes its batches without asking, as long as they fit in memory (`MEMORY_SINK_LIMIT`); a larger batch needs a tap, which lets the page open a file to write to. "Quên máy này" deletes the entry. Connecting again with a code replaces it.

Safari deletes what a site stores after seven days without a visit, so a remembered device can be forgotten there; the next connection then shows the code again.

### 3.7 Limits

- A control message is at most 128 KiB, a display name at most 40 characters, a text at most 64 KiB of UTF-8, a batch at most 1,000 items.
- A device answers one `ask` at a time on a connection, and ignores more than three a minute.
- `ask` waits a minute for an answer, and a shown code two minutes for both `match`; then the connection goes back to idle.
- Anything else that breaks these rules ends the connection.

## 4. Server

- **`P2pObject`**, a SQLite-backed Durable Object class with one object per place, named `net:<network hash>` or `code:<code>`. It accepts hibernatable WebSockets, tags each with its peer id, and keeps nothing once its last socket closes. A code object refuses a second holder, so two devices that draw the same random code at once get different codes.
- **Routes** in `p2p.controller.ts`: the three of 2.1. The API refuses a socket whose `Origin` is another site, as for the visit counter.
- **Limits:** `RL_P2P` for opening sockets from one network, 32 sockets per place, 120 signals a minute per socket, 12 KiB per signal, and failed code entries counted in `entry_misses` (`ENTRY_BLOCKED` past the limits of `PROTOCOL.md` §5.5).
- **A switch.** The setting `p2p_enabled` (migration in `modules/database/migrations`) turns the mode on. `GET /api/config` carries it as `p2p`; with it off the routes refuse with `P2P_DISABLED` and the start page does not offer the mode.
- **Rolling back.** A new Durable Object class is a migration of the app Worker: once deployed, `wrangler rollback` cannot go to a version from before it. Turning `p2p_enabled` off is how the mode is taken back.

## 5. Client

- **The engine** sits in `apps/ui/src/modules/transfer/core/p2p/`, with no DOM beyond WebRTC, like `lan/`, whose peer connections, address rules and frames it reuses: the places' sockets, probing, the greeting and handshake (3.1 to 3.4), and transfers (3.5).
- **The page** is `apps/ui/src/features/p2p/`, at `/p2p` and `/en/p2p`. It is a public page, rendered at build time like the start page; the start page's mode switch leads to it.
- **Stored locally:** the device key, the display name and the remembered devices, in the app's IndexedDB (`shared/lib/store.ts`).
- **Receiving.** A batch that fits in memory is held there and saved with a tap on each file, or all at once; a larger one asks where to save when the person taps "Nhận" (a file picker where the browser has one, otherwise a streamed download through the service worker, as downloads do).
- **Phones.** While a transfer runs, the page holds a Wake Lock so the screen stays on. A transfer stops if the page is hidden or the screen locks; the page says so.

## 6. Threat model

Written to join `THREAT-MODEL.md`.

**The server, its operator and its host** learn that devices of a network (as a keyed hash) are in P2P mode, when, how many, and which pairs set up a connection, and they read the signals: local addresses or mDNS names, DTLS fingerprints and ICE credentials. They do not learn display names, device keys, what is sent, its names, sizes or text: none of it passes through the server.

They can try to sit in the middle of a connection by changing the fingerprints in the signals. A first connection then shows different codes on the two screens; they agree by chance once in a million, so a person who compares them notices. Between remembered devices the connection fails instead, since the middle does not hold the device keys. They can also refuse to introduce devices, as with any availability.

**Others on the same network who are in P2P mode** see this device's display name while it is in P2P mode, and its local address or mDNS name. They can ask to connect, and the person can decline. A person who accepts the wrong device and compares the code with it is connected to that device, as with accepting a nearby share from a stranger on a phone: the page says who is asking, and what is sent is only ever offered, never saved without a tap (or without "Tự nhận" for a remembered device).

**Another device the person connected to** can send any file, as a participant of a session can: file names are sanitised, types that run code are marked, and nothing is opened by the app.

**Someone with the device** can use the device key and the remembered devices of an unlocked browser profile to connect to those devices as this one. The device key is non-extractable, so its bytes cannot be read and copied elsewhere; the pair secrets can, and they let someone recognise the remembered devices' tags, not connect as them.

**The network itself** carries only DTLS, and inside it sealed messages.

## 7. Tests

- Known-answer vectors for `T`, `salt`, `Z`, the keys, the macs and the code, from fixed key pairs and nonces, re-derived with OpenSSL in `interop.test.ts` like the rest of the protocol.
- The handshake as a state machine: changed fingerprints give different codes; a changed device key turns `known` off and shows the code; a wrong commitment or `mac` ends the connection; messages out of order end it.
- Playwright: two browser contexts on one machine find each other, connect with the code, remember each other, connect again without it, and move a file and a text; the server sees no `/chunks/` request.
- On real devices before release: iPhone, Android, Mac and Windows, on a home network and on one that keeps devices apart.
