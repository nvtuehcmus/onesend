# Three ways in: quick, password, end to end

> **Draft, 06/12/2026: built the same day, except the checks on real devices** (the last item of "Tests"). The code, the browser tests and the docs (`README.md`, `PROTOCOL.md`, `ARCHITECTURE.md`, `THREAT-MODEL.md`, the policies and the guides) already describe the three ways. When the real devices pass, this draft is removed; the decision that end to end may be sold later lives only here until then.

A session is entered in one of three ways, and the person who sends chooses which. The quick way is the default and needs nothing but the 8-digit code. The other two sit under Options, for what matters more.

## At a glance

|                                | 1. Quick (default)                              | 2. Password                                                                      | 3. End to end                                                                         |
| ------------------------------ | ----------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| On the page                    | Nhanh / Quick                                   | Mật khẩu / Password                                                              | Mã hoá đầu cuối / End to end                                                          |
| Where it is chosen             | nothing to choose                               | Tuỳ chọn                                                                         | Tuỳ chọn                                                                              |
| What the other person needs    | the code, or the link                           | the code and the password                                                        | the link, or its QR code                                                              |
| What the server stores         | the wrapped key, and the secret that unwraps it | the wrapped key, and a hash of what the password gives                           | the wrapped key, and a hash of what the link gives                                    |
| Who can read what is sent      | anyone with the code, and the server            | only devices that know the password; the server can only try to guess it offline | only devices that have the link; the server never sees its secret and cannot guess it |
| The sender's page must be open | no                                              | no                                                                               | no                                                                                    |
| In the code                    | `open` slot                                     | `password` slot                                                                  | `link` slot, made again                                                               |
| What this draft changes        | its description                                 | where it is offered                                                              | it is offered again                                                                   |

## Decisions (owner, 06/12/2026)

- **Quick stays the default.** The eight digits are kept on purpose: most of what is sent does not need more. Quick has no box of its own, and the start page does not explain it (owner, 07/12/2026): a session is quick when neither of the others is ticked. That the server can open such a session is said in the guides and the privacy policy, and the invite box says how to keep one out of its reach.
- **Password and end to end are advanced options.** A session uses exactly one of the three ways; they do not combine.
- **End to end is a mode of its own, never the default, and may be paid for later.** It is used only when chosen under "Tuỳ chọn". The choice reaches the server as the slot's kind, `link`, which `session.created` already logs, so how often it is chosen can be counted. Nothing in this draft charges for it. If it is sold, the gate is one check in `SessionService.create`, next to where the plan is read: the server refuses a `link` slot the plan does not include, so a changed page cannot get around it.
- **End to end is the link slot.** The secret that unwraps the session key travels after `#` in the share link, and browsers never send that part to a server. The receiver opens the link or scans its QR code; the code alone opens nothing. The server stores nothing that opens the session and cannot guess its way in, and the sender's page may be closed.
- **Nothing new in the protocol or the server's slots.** The three ways are the three slots the code already has: `open`, `password`, `link`. The plan to retire `link` is dropped.
- **Considered and not chosen:** a new slot whose key the sender's device hands over WebRTC to a device that enters with the code, either after six digits are compared and approved, or with a short passcode (a PAKE), or on the code alone. The first two add a step for people; the last lets the server take the key, since it knows the code; all three need the sender online, STUN and TURN.

## 1. Quick: the code alone (`open`)

**What it is.** Today's open slot (`PROTOCOL.md` §5.3), unchanged. The browser seals everything, and the server keeps the secret that unwraps the session key and hands it to every device that enters.

**Who it is for.** Anything that would be fine in a chat message. Anyone with the code can enter, and the server can open the session.

**Changes.**

- **Start page** (`apps/ui/src/features/home/SendForm.tsx`): sending with neither box ticked under "Tuỳ chọn" creates a quick session, as sending without a password does now.
- **Words**: none on the start page (owner, 07/12/2026).
- Nothing in the protocol, the server or the way a device enters.

## 2. Password (`password`)

**What it is.** Today's password slot (`PROTOCOL.md` §5.1), unchanged. It is already end to end: the key is derived from the password in the browser with Argon2id, and the server keeps only a verifier.

**Who it is for.** What matters, when the receiver can only be told what to type, on a call or on paper: the code and the password can be read out, and the sender's page may be closed. When a link can be sent or shown instead, end to end (3) is stronger: it has no password to guess.

**What it does not protect against.** A weak password. The server holds a verifier it can try guesses against offline; Argon2id makes each guess slow, and the app already requires 8 characters and offers a generated password (`THREAT-MODEL.md`). The changes planned for protocol version 2 (the salt bound to the session code) apply here as already planned.

**Changes.**

- **Start page**: the password toggle (`usePassword`, `send.addPassword` / `send.noPassword`) becomes the second of the three choices under "Tuỳ chọn". Choosing it shows the password field and its generator, as now.
- **Words**: "Người nhận cần cả mã lẫn mật khẩu." / "The receiver needs the code and the password." (shortened by the owner, 07/12/2026) No way needs the sender's device on, so the words do not single one out for it.
- Nothing in the protocol, the server or the way a device enters: `EnterForm.tsx` already asks for the password after the code.

## 3. End to end: the link (`link`)

**What it is.** Today's link slot (`PROTOCOL.md` §5.2, §5.4, §5.5), unchanged, offered again. The sender's browser draws a 32-byte link secret and puts it after `#` in the share link: `https://onesend.click/s/<code>#k=<secret>`. From the secret it derives two keys with HKDF: the KEK, which wraps the session key, and an access token, of which the server keeps only a hash (the verifier). Browsers never send what follows `#`, so the server holds the wrapped key and the verifier, never what unwraps the key; and 32 random bytes cannot be guessed.

**Entering.** The receiver opens the link or scans its QR code. Their browser reads the secret from the address, derives the KEK and the access token, sends only the token, gets the wrapped key back and unwraps it. The page then removes the secret from the address bar and from that history entry (`THREAT-MODEL.md`). Typed alone, the code leads to the `link-only` step of `EnterForm.tsx`: "Phiên này chỉ mở được bằng liên kết hoặc mã QR do chủ phiên gửi." (`enter.linkOnly`). All of this works today, for the sessions made before open slots.

**Who it is for.** What must stay out of the server's reach whatever happens to it, when the link can be sent or shown: nothing to type, nothing to guess, and the sender's page may be closed.

**What it does not protect against.** The link is the key: whoever sees it can enter. That includes the chat it is sent through, if that chat is not end to end itself, a forwarded message, a synced browser history and a screenshot. The words say to send it somewhere the sender trusts.

**Changes.**

- **Start page** (`SendForm.tsx`): the third choice under "Tuỳ chọn". Under it: "Chỉ ai có liên kết hoặc quét mã QR mới vào được, không cần mật khẩu." / "Only someone with the link or its QR code can enter, with no password." (shortened by the owner, 07/12/2026)
- **Creating** (`apps/ui/src/modules/transfer/core/session.ts`): `CreateOptions` gets `mode: "open" | "password" | "link"` instead of "a password or not" (`SessionMode`, where only `password` carries the password), and `createSession` switches on it with three cases. For `link` it calls `createLinkSlot` (`apps/server/src/shared/protocol/slot.ts`), which no code outside the tests calls today, and keeps the secret in the handle's `linkSecret`, where `createSession` writes `null` today. The create event's `with_password` becomes `mode`.
- **Share box**: nothing new. For a session with a link secret it already shows the link with the secret (`buildShareLink`, `SessionView.tsx`), its QR code and `share.linkHelp`: "Ai có liên kết này đều vào được. Phần sau dấu # là khoá; nó không bao giờ tới máy chủ."
- **Words**: `share.openHelp` ends today with "Muốn chỉ người biết mật khẩu mới vào được thì tạo phiên có mật khẩu." / "To keep a session to the people who know a password, create it with one."; it names both advanced ways instead: "Muốn onesend không đọc được thì tạo phiên có mật khẩu hoặc mã hoá đầu cuối." / "To keep a session out of onesend's reach, create it with a password or end to end."
- **Decoys** (`decoyKind`, `apps/server/src/shared/token/index.ts`): an unused code answers `open` 8 times in 10 and `password` otherwise, so a `link` answer would single out a live end-to-end session. `link` gets a share too, for example 8, 1 and 1.
- Nothing else in the server or the protocol: `CreateSessionRequest` already accepts a link slot (`KeySlotWire`).

## The page's names and the code's

The code keeps its wire names; only the page uses the people's names. The code already has exactly these three slots; this draft adds none and removes none.

| On the page (vi / en)        | In the code |
| ---------------------------- | ----------- |
| Nhanh / Quick                | `open`      |
| Mật khẩu / Password          | `password`  |
| Mã hoá đầu cuối / End to end | `link`      |

## Tests

- **Protocol**: nothing to add. The link slot has its tests and vectors (`slot.test.ts`, `vectors.test.ts`, `interop.test.ts`).
- **Server**: `decoyKind` answers `link` for its share of unused codes, stable for a code; creating a link session is accepted.
- **Web** (`apps/ui/src/modules/transfer/__test__/`): `createSession` with `mode: "link"` returns a handle with `linkSecret`, and the share link carries it after `#k=`.
- **Browser** (`e2e/`): the sender creates an end-to-end session and sends a file; a second context opens the link and downloads it byte for byte; its address bar no longer shows the secret; typing the code alone shows `enter.linkOnly`; the stored slot holds no secret.
- **Before release**: a phone scans the QR code; the link is sent through Zalo, Messenger, Telegram and email and still opens, since some apps rewrite links and the part after `#` must survive.

## Order of work

Each step ships on its own:

1. **Decoys**: `link` among the answers for unused codes, before any new link session exists.
2. **Start page**: "Tuỳ chọn" with the three choices, Quick chosen when it is closed; creating with `mode`; the words in en and vi.
3. **Docs**: `PROTOCOL.md` §5 (the link slot is made again, as the end-to-end way, and §5.5's decoys answer `link` too), `THREAT-MODEL.md` (its sentences on link sessions "created before open slots" and on "an old share link"), `README.md` ("How it works"), and the guides and the privacy policy where they describe the password option (the privacy policy's "in a session with a password, cannot read" names end to end too).
4. **Browser tests and real devices.**

## Open questions for the owner

1. **Password and end to end together.** A link that also asks for a password would stay closed if the link leaked. Proposed: not in this version.
