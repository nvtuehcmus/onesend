# Threat model

What onesend protects, against whom, and where its protection ends. If the software does not behave as this document says, that is a security bug: see `SECURITY.md`.

A session is entered in one of three ways, chosen by its creator, and they are protected differently:

- **With a password**, a session is end-to-end encrypted: only devices that know the password can read it. Most of this document is about keeping it so.
- **End to end**, the share link alone opens it: the secret that unwraps its key travels after `#` (a link slot, `PROTOCOL.md` §5.2), the part of an address browsers never send. It is end-to-end encrypted like a password session, with no password to guess, and what this document says of password sessions holds for it. Whoever sees the link can enter, so the link must be shared like a key.
- **Quick**, the default, the eight-digit code alone opens it (an open slot, `PROTOCOL.md` §5.3). Its content is still sealed in the browser, so the blob store never holds anything readable, but the server keeps the secret that unwraps its key, so **the server, its operator and anyone holding both of its stores can open it**, and so can anyone who guesses or overhears the code. This was chosen so that typing eight digits is enough; the guides and the privacy policy say so, and the page says when the session is shared how to keep one out of the server's reach.

While a session runs, its owner can set, change or remove a password (`PROTOCOL.md` §5.6). A password set on a quick session keeps out everyone who does not know it, **but not the server**, which has already held what unwraps the session's key; and removing a password makes the session quick. So wherever this document speaks of a session with a password or end to end, it means one that has been so since it was created. The page says both where it is done.

## What is protected

| Asset                | Protected how                                                                                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File content         | Encrypted in the browser (AES-256-GCM, one key per file). The server stores and relays ciphertext.                                                                     |
| File names and types | Sealed metadata, padded so the length of a name does not show.                                                                                                         |
| Thumbnails           | Made and sealed in the sender's browser (AES-256-GCM, one key per file) and padded to 4 KiB. The server stores and relays ciphertext.                                  |
| The shared note      | Each edit sealed in the browser (AES-256-GCM) and padded to 256 bytes. The server stores and relays ciphertext.                                                        |
| Session key          | Generated in the creator's browser. Leaves it only wrapped: under a key from the password or the link secret, or, in a quick session, under a secret the server keeps. |
| Password             | Never sent. The server stores a verifier of a value derived from it with Argon2id.                                                                                     |
| Link secret          | Carried after `#` in the link. Browsers do not send that part of an address.                                                                                           |

## Adversaries

### Someone on the network

Sees TLS traffic to the service: when, how much, from which address. Sees no content, no names, no keys. Cannot modify a chunk without the recipient's browser rejecting it.

### The server, its operator, and its hosting provider

They store everything the service stores, so this is the adversary the design is built around, for password and end-to-end sessions.

In a **quick** session they can do what any participant can: they keep the open secret and the wrapped key, so they can derive the session key and read the files, their names and the shared text, add files, and, since the local-network signals are sealed with keys derived from it, read and forge those signals. (A direct connection still accepts local addresses only, so they cannot easily relay one from outside the network.) A leak of the blob store alone, without the session objects' records, reveals nothing: the secret is kept apart from the wrapped key.

In a session **with a password or end to end** they **cannot**:

- read file content, names or types, a file's thumbnail, or the shared note;
- obtain the session key, the password or the link secret;
- alter, reorder, swap or truncate a file without detection;
- weaken the password derivation below fixed minimums: a client refuses Argon2id parameters under 19 MiB and 2 passes. Sessions are created with 64 MiB and 3 passes, but the parameters and the salt a joining client uses come from the server, so a dishonest server could hand out the minimum and one salt to every joiner and spread the cost of a dictionary over all of them. Binding the salt to the session code is planned for the next protocol version.

They **can**:

- see sizes and timing: how many files a session has, the exact size of each (the sender declares it so that the session's limits can be enforced, and for a file that does not compress it also follows from the sealed chunks), how well it compressed, whether it has a thumbnail (as images, videos and PDFs do), when it was uploaded and downloaded, or looked at in the page, and from which addresses;
- see when the shared note is edited, by which device, and roughly how much: each batch of edits is padded to a multiple of 256 bytes, so a typed word and a pasted password look alike, but a long paste shows as long. Typing rhythm shows only coarsely, since edits are sent in batches. They can withhold or replay entries; a replayed edit changes nothing;
- see that devices of a session use the local-network view, when, and how many signalling messages they exchange and of what size. In a session with a password or end to end they cannot read those messages (they name local addresses and carry the fingerprints that authenticate the direct connection) nor change them unnoticed, so they cannot place themselves in the middle of a direct connection; in a quick session they can do both, as said above, though the connection still accepts local addresses only. What goes over that connection never reaches the server;
- refuse service, serve stale data, or delete data (availability is not protected);
- try passwords offline against a password slot's verifier. Argon2id (64 MiB, 3 passes) makes each guess expensive, but a short or common password can still be found. This is why the app requires at least 8 characters and offers a generated 80-bit password. A link slot has a 256-bit secret and cannot be guessed;
- **serve different JavaScript.** This is the fundamental limit of every web application that encrypts in the browser: whoever serves the code can serve code that leaks keys. onesend narrows it (a session opened by its address loads no third-party script, and its Content-Security-Policy allows scripts from its own origin only; the build is reproducible from public source; the public pages of onesend.click also load Google's tag, see "Google Analytics") but cannot remove it. People who cannot trust the operator of an instance should run their own.

### A visitor who knows or guesses a session code

A code is eight digits. For a quick session, knowing it is enough to enter: that is the point of such a session, and the code should be shared like a key. For a session with a password it gives nothing without the password, and for an end-to-end one nothing without the link.

Guessing the code of someone else's open session is what the limits are for. There are 90 million codes; with `n` open sessions live, a random guess hits one with chance `n` in 90 million. Every failed entry (a code with no session, a wrong password or link) counts against the caller's network (per /64 for IPv6), and a network with 30 in the last hour (`max_entry_misses_per_ip_per_hour`) is refused until its count drops. A network that fails faster is blocked: 10 failures within 10 minutes (`entry_burst_misses`, `entry_burst_seconds`) keep it out of every session for an hour (`entry_block_seconds`), and attempts refused meanwhile are not counted, so they do not lengthen the block. One network that paces itself can therefore try about 720 codes a day: with 1,000 open sessions live, that finds one about every 125 days. Attempts sent all at once gain it little: the count is read again before each one is answered, so past the limit even a right code is refused. Many networks together find more, which is what the bot check is for. Session codes also live only as long as their sessions, a day by default.

- The answer to "how is this session entered?" for a code that has no session is made up, and stable for that code: open for most codes (as most sessions are), and by password or by link for a tenth each, a password answer with the same cost parameters a real password session has. Only entering tells an open session from an unused code, and that is counted.
- A wrong password or link, a code without a session, and a session where entry is paused all give the same refusal.
- Wrong attempts are counted by the session itself: five in a row pause entry for a minute, ten for fifteen minutes, and twenty in total close entry until the owner reopens it. The owner sees the count.
- Anonymous requests are rate-limited per address (per /64 for IPv6, whose last 64 bits a device chooses itself), and a bot check can be required.
- Requests that a page of another site makes a visitor's browser send are refused: the API reads JSON only when it is declared as JSON, which a page of another site cannot do without the API's consent, and refuses any change the browser marks as coming from another origin, the pages on onesend's own subdomains (the chat, the bot check, the PDF viewer) included.

Known gaps:

- After several wrong attempts an attacker can tell a real password or end-to-end session from an unused code by observing that even later attempts keep being refused in a pattern. This reveals that the session exists, not anything in it.
- The answer for a live session takes a little longer than a made-up one, since it is read from the session itself. Someone who measures many answers carefully may tell live codes from unused ones, and spend the twenty wrong attempts that close a session's entry until its owner reopens it. That reveals nothing in the session.
- When an owner sets or removes a password, the answer to "how is this session entered?" changes, which a made-up answer never does. Someone who asks about a code before and after learns that it is live, and nothing in the session.

### Another participant

Anyone who entered a session holds the session key. They can read every file in it and its text. Whether they can also add files, delete the files they added and change the text is the owner's choice, made when the session is created and changed at any time; by default they cannot, and the server refuses those requests from every device but the owner's. The protocol does not prove which participant sent a file.

- Recipients are warned before their first download, and file types that run code are marked.
- File names from other participants are sanitised. A file is saved, or shown in the page if it is of a kind that runs nothing ("Files shown in the page").
- A file's thumbnail is drawn by whoever sent it, so it can show something the file is not. The list gives the name and the warning beside it all the same, and a picture is no reason to trust a file.
- A participant can keep what they downloaded after the session ends. Nothing can prevent that.
- Setting or changing a password puts every device out but the owner's: from that moment the server refuses it everything, until it enters with the new password. That takes nothing back. A device that is out still holds the session key and what it had downloaded.
- Any participant allowed to change the shared note can also empty it, and the note does not record who wrote what. It is shown as plain text in a text field, never as markup, and links in it are not made clickable.
- On the local network, the other devices of the session learn this device's local address or its mDNS name, and what it calls itself (such as "Chrome · macOS"). Every session page joins on its own.
- A participant on the same network could offer, as the copy of a stored file, bytes that are not that file: every participant holds the session key, so such bytes would open. A downloading device therefore takes a copy only from the device that uploaded the file, as the server tells it (it knows which device uploaded each file and which device each connection of the view belongs to), and only when the copy's sealed name and size match the stored record; otherwise it downloads from the server. A participant alone cannot pass off its bytes as another's file this way. The server could, together with a participant, as it already could for stored chunks.

### Someone who holds a plan key

A key is a bearer secret for the paid plan only. It opens no session and decrypts nothing. Whoever has it can use the plan on up to its number of devices, see the devices it is on (their names, such as "Chrome · macOS", and when they were last used), and sign them out. The database keeps hashes of keys and device tokens, so a copy of the database cannot be used as either.

What the operator learns from the plan: which sessions were created with the same key, and how much space they use together. Sessions created without a key stay unlinkable to each other, as before. Paying by bank transfer also tells the operator's bank and SePay, and through them the operator, who paid for a key: a transfer usually shows the payer's name and account beside its content, which is the order's reference. The service reads only the amount and the content and stores nothing about the payer, but the operator can match an order to the bank's record. A buyer who does not want to be known to the operator can have someone else pay.

Payment notices are trusted only when signed with the SePay webhook's secret (HMAC-SHA256 over the timestamp and the body, within five minutes), so a forged notice settles nothing. A notice settles an order only for its exact amount, and a repeated one adds nothing. Someone who learned the secret could settle orders without paying; it is a Worker secret, kept like the signing key.

The simulated payment confirms orders without money. It works only when the instance is configured for it and only for requests to a local host name, so a public instance deployed with it by mistake still gives nothing away.

### Someone with the device

A browser profile that is in a session holds a ticket and a session key usable by script on the app's origin. The key is stored non-extractable and can only derive other non-extractable keys, which stops its bytes and theirs from being read, but not their use. For a quick session, the code in the address bar and the history is enough to enter it from elsewhere until it ends. For an end-to-end session, the profile also keeps the link secret itself, readable, so that the page can show the share link again; whoever copies it can enter the session from elsewhere until it ends. After entering, the page removes the link secret from the address bar and from that history entry. Anyone with access to the unlocked profile is in the session until it ends. A profile that uses a plan key also holds the key and its device token; signing the device out from another device ends that. While one of its uploads is unfinished, the profile also keeps the file's name, size and type and the SHA-256 of each chunk's plaintext sent so far ("Resuming uploads" in `ARCHITECTURE.md`), readable: whoever reads them can tell whether a file they hold is the one being sent, as the file itself on the device would tell them.

## Deletion

"Deleted" means the following, in this order, when a session expires, is destroyed by its owner, or reaches the number of downloads its owner set it to end after:

1. Every request is refused from that moment. This does not wait for any deletion: the session object checks the clock and its state on each request.
2. At that moment the session object forgets the session's devices, files and shared-note records, and drops an open slot's secret. The deletion of what the session stored then goes to a queue, whose consumer (a separate Worker with no address of its own) deletes the key slot first, then every sealed file record, thumbnail, chunk and entry of the shared note, normally within seconds.
3. About fifteen minutes later, once the last upload grant issued before the end has expired, the session's storage prefix is listed again; anything that still arrived is deleted. Only an empty listing at that point is recorded as "purged".
4. Scheduled sweeps repeat this for any session whose deletion stalled, and remove stored objects that belong to no live session, through the same queue. A deletion that fails is retried, first within minutes and then every three hours, and one still waiting after a day is reported. A storage lifecycle rule is the last net.

What that guarantees and what it does not:

- **Object storage (content, keys, names).** The store keeps no earlier versions of an object, and a delete is visible to every later read at once. The provider's documentation does not say how soon the underlying disk blocks are overwritten. What could remain there is ciphertext whose wrapped key was deleted with it.
- **Session state and database.** The provider keeps a restore history of up to 30 days for both, and does not document that wiping a session's state clears it. For that reason nothing secret-bearing is kept there: no key slot, no sealed record, no note entry, no password-derived value. What a restore could bring back is counters, limits, timestamps, the names and sizes of stored blobs, hashed device tickets and hashed addresses.
- **The note on the local network**, and the text of P2P mode, are never stored anywhere but in the open pages of the devices; they are gone when the last of them closes.
- **Other devices.** Files already downloaded stay where they were saved.

## What abuse can cost

Uploads are what the service pays for: each stored chunk is a write to the object store, then storage until the session ends. Downloads cost little, and the store charges nothing for outgoing traffic.

- **A daily allowance for free sessions.** Sessions created without a key share one: all of them together may upload `max_free_upload_bytes_per_day` in a UTC day, and one network (an IPv4 address, or an IPv6 /64) at most `max_free_upload_bytes_per_network_per_day` of it. A file counts when it is declared, by the space it reserves; a refused file counts nothing, and deleting a file does not give its share back. Past either ceiling, free sessions take no new files until the next UTC day; text keeps working. Whatever the number of sessions, devices or networks, this bounds what free sessions can make the service store in a day.
- **Sessions created with a key** are bounded by what the key was bought with instead: together they may send the key's space once (a deleted file still counts), and they keep files until the key ends, at least a day. So the most a key can make the service store is its space for its days and a day more, which its price is set from.
- **Rate limits and the bot check** bound how fast sessions are created and entered, and how often one network stores something in them; the allowance bounds what they can cost.
- **P2P mode** stores nothing. One network holds at most 24 streams in it, each passes on at most 120 small messages a minute, and opening them is rate-limited.

The provider's own spending limits cover only some products and apply to a whole account, so the ceiling that bounds this instance's costs is the allowance above.

## P2P mode

Two devices on one network share directly, with no session (`PROTOCOL.md` §12). Files and text go over an encrypted (DTLS) connection between the two, and never reach the server.

- **The server** learns that a network has devices in P2P mode, how many and when, and which of them connect. It reads the messages by which they do: local addresses or mDNS names, and the fingerprints of their connection. It learns neither what a device is called nor anything that is sent, and it stores none of it.
- **It is not end-to-end encryption**, and the app does not say it is. The devices share no secret to begin with, so a dishonest server could change those fingerprints and sit in the middle of a connection, if it also had a machine on their network: a connection accepts local addresses only. Whoever wants the server kept out can send with a password or end to end.
- **Others on the network** who are in P2P mode see this device's name (made up, until its person types another), its browser and system, and its local address or mDNS name, and can ask to connect. They see nothing more unless the person accepts. A device calls itself what it likes, so a name proves nothing, and the page says to accept only a device whose owner one knows.
- **The device connected to** can offer files and change the text the two share. A file is saved only when the person takes it; its name is sanitised, and a type that runs code is marked, as in a session.

## Bot check

When enabled, the Turnstile widget runs on a page of its own origin (`apps/ui/src/modules/bot-check/plugins/cloudflare`, on check.onesend.click), which the app shows in a frame. The widget's script comes from Cloudflare and is not part of this repository's build, so it is kept where it can reach nothing that matters:

- Being another origin, the check page cannot read what the app stores (tickets, link secrets, plan keys, session keys) nor anything of the app's page. Its policy lets only the app frame it, which the chat does in turn with the app's pay page; its token goes to the app's origin alone, so a page that frames it otherwise learns nothing.
- The app's page never navigates to it: a visitor entering by link keeps the link secret in the app's page, and the action that needed the check runs again once it has passed.
- The check page talks to no API. It hands the widget's token to the app, and only to the app's origin. The app checks the message came from the frame it opened, on the check page's origin, and exchanges the token for the cookie itself.
- The API accepts a token only if Turnstile says it was produced on the check page's host. The HttpOnly cookie it sets names the network it was earned from (the hash used for limits), holds for an hour, and can be set by the app's own origin alone (`__Host-`).

The check is on at onesend.click. An instance without it (`BOT_CHECK` `none`) relies on rate limits.

## Files shown in the page

Images, PDFs, videos and sound can be looked at in the session's page, and each has been sent by somebody who may mean harm. What shows them is kept away from what the page holds:

- **Nothing that runs is shown.** What a file is shown as follows from the end of its name, and its bytes reach the browser as that type, whatever they are: a page of HTML called `photo.jpg` is a broken picture. SVG, which can carry script, is drawn by an `<img>`, which runs none.
- **The browser's own decoders** meet images, videos and sound, as they do on any site. A flaw in one of them is a flaw in the browser, and the remaining risk. Thumbnails, which are opened without anybody asking for them, are JPEG and nothing else, and small.
- **PDFs are drawn on another origin**, view.onesend.click (`apps/ui/src/modules/pdf-viewer/plugins/pdfjs`), because the library that draws them, pdf.js, has had a flaw that let a PDF run script (CVE-2024-4367), and may have another. A PDF that takes over the page it is drawn in finds itself in a sandboxed frame that holds no key, no ticket and no storage of the app's, and cannot read the app's page, being of another origin. It was handed that one PDF. It may tell the app that PDF's page number and zoom, ask for its bytes and say that it is done; the app believes nothing else. The frame's policy lets it connect to its own origin only, where there is nothing but the viewer, so it has nowhere to send what it read. Only the app may frame it.
- **A PDF runs nothing**: the viewer leaves out the engine for a PDF's own script, makes no link clickable and sends no form. A PDF's password is typed into the viewer's page, and opens that PDF alone.
- **The viewer's page is part of what the operator serves**, built from this repository like the app, and the app's policy names its origin. It loads nothing from anyone else.

Looking at a file is a download to the server, which sees no more of it than of any other.

## Chat

The puppy in the corner of every page opens a chat that StepX (stepx.vn) runs. The chat's script comes from StepX and is not part of this repository's build, so, like the bot check's widget, it runs on a page of its own origin (`apps/ui/src/modules/chat/plugins/stepx`, on chat.onesend.click), which the app shows in a frame:

- **Nothing before it is asked for.** The puppy and everything it says are the app's own code. The frame, and with it the first request to anyone else, comes when a visitor presses the puppy; the browser tests check that a page with the puppy makes no outside request.
- **Another origin.** The chat's page cannot read what the app stores (tickets, link secrets, plan keys, session keys) nor anything of the app's page, and the frame's sandbox keeps it from moving the tab elsewhere. Its policy lets only the app frame it, runs no script but its own and StepX's, and lets that connect to StepX's API only.
- **The page is told nothing.** The app and the page have three words for each other: open, opened and closed. The app listens only to the frame it opened, on the chat's origin. The frame is loaded without a referrer, so StepX does not learn which page, or which session, the chat was opened on.
- **Paying is the app's.** What is paid in the chat is paid on a page of the app's, `/pay`, which the chat's page shows in a frame of its own: it is the one page of the app that another origin may frame, and the chat's origin only. The chat's page can neither read nor change it, and is told its height, so the account, the amount and the key are never the chat's to see. A chat that had gone bad could lay something over it and have a visitor press through it: such a press could place an order, drop one that waits for its money, or sign the device out of its key. Anybody can write a pay link with the code of a conversation of their own; if someone pays by it, that conversation is told what the next point says.
- **StepX is told what was paid.** When a payment made from the chat arrives, the server tells StepX, in a request signed with a secret: the conversation's code, the amount, and for the plan the order's reference, its days and its space. It is never told the key, nor who paid, which the service does not keep.
- **Within its frame it can show anything.** A chat that had gone bad could ask for a password there, and a visitor could type it, or show an account to pay that is not the operator's. The frame is drawn as a chat, over the puppy, and nothing of the app's is ever asked for in it.

What a visitor writes in the chat is read by StepX, by the provider of the model that answers, and by the operator. None of it is protected as a session is, and the privacy policy says so.

## Sponsor slot

The pages that hold keys also show the sponsor slot, so it is built to add nothing that could reach a key:

- **No code of the sponsor's.** The slot is a link, a name and an image. No advertising network, no script, no frame, no font, no request to another origin; the Content-Security-Policy is the same with or without a sponsor, and the browser tests check that a page with the slot makes no outside request and has no policy violation.
- **The logo comes from this origin.** It is stored in the database and served by the Worker, so showing it tells the sponsor nothing: not the visitor's address, not the page, not the session. Only PNG, JPEG, WebP and AVIF are served, and only when the bytes really are that format. SVG and HTML, which are documents that can carry script, are refused when the row is written and again when it is read, and the response has `Content-Security-Policy: default-src 'none'; sandbox`, so opened on its own it is a document with no rights.
- **The link is https only**, checked by the database and by the wire schema, so a sponsor row cannot carry a `javascript:` or `data:` address. It opens in a new tab with `noopener noreferrer`: the sponsor's page gets no handle on the onesend tab and no referrer. The key after `#` is never part of a request in any case.
- **The support dialog adds nothing either.** It shows the same sponsor, the instance's own bank account for gifts and a VietQR code that the browser draws, all from the instance's own configuration, so opening it makes no outside request; the browser tests check that too. Its invitation to sponsors links only to an https or `mailto:` address, checked by the wire schema.
- **The operator can still** put anything they like on their own instance, as with any code they serve (see "The server, its operator, and its hosting provider").

## Visit counter

Every page also shows the visit counter, so it too adds nothing that could reach a key:

- **No code of anyone else's.** The numbers come over a WebSocket to this origin's `/api/stats/live`. The counter involves no analytics script, pixel, cookie or fingerprint, and needs nothing in the Content-Security-Policy; Google Analytics, below, is separate from it.
- **Nothing about a visitor is kept.** The counter stores totals per day only. The keyed hash of the caller's network rides with an open stream as a tag, to cap streams per network, and is gone when the page closes. The browser keeps the date it was last counted, which is the same for everyone counted that day.
- **The numbers can be inflated**, within limits: streams from another site's pages are refused by `Origin`, opening streams is rate-limited per network, and a network holds at most 20 open. A script that is not a browser can still be counted as a new browser as often as the rate limit lets it. The counter measures use; nothing depends on it.

## Google Analytics

A build can measure its public pages (the start page, the page of P2P mode, the guides and the policies) with Google Analytics 4, when it names a property (`VITE_GA_MEASUREMENT_ID`, see `README.md`). A build that names none has none of it, and the strict policy on every page. onesend.click names one, and its privacy policy says what Google receives. It is the one script of another company's that an instance runs in the app's own pages, so it is bounded as follows.

- **Only a document that opens on a public page loads it**, and where the visitor's country asks for consent (the EEA, the UK and Switzerland, or a country the edge cannot tell), only once the visitor allows it. A document that opens on a session's address never loads it: the app does not ask for it there, and the server sends `/s/*` a second Content-Security-Policy without Google, which the browser enforces together with the first.
- **Nothing of a session is sent to it.** Before the app moves from a public page to any other page, it sets Google's documented switch (`ga-disable-<id>`), and the tag sends nothing more from that document: no session address or code, file name, text, password or key. It sets it too, ahead of the tag, when the browser's Back or Forward shows a session, and when two devices connect in P2P mode. The events the app sends carry counts and no content (`apps/ui/src/shared/lib/analytics.ts`).
- **But its script stays in the page.** In a document where it loaded, the tag runs with the page's full rights until the tab is closed or reloaded. The page of P2P mode is such a document; so is the start page, where files are picked, a password is typed, and a session key and an end-to-end session's link secret are made; a session created or joined there goes on in the same document. A compromised or dishonest tag could therefore read what is picked or typed there and the link secret, which is kept readable so the page can show the link, and use the session's keys, though not extract them (they are non-extractable). This is the trust any site that loads Google's tag places in Google, added here to the trust placed in the operator (see "The server, its operator, and its hosting provider").
- **What it collects is also set at Google**, in the property and its tag: whoever takes over the Google account that holds them can change it. The public pages' policy still keeps other code out (no inline script, no `eval`, none from elsewhere) and lets data go to Google Analytics only.
- **Avoiding it** takes any one of: declining in the banner, turning it off on the privacy page, blocking Google Analytics in the browser, or opening a session's link in a new tab (a document that opens on `/s/…` never has the tag).

## Not addressed

- Malware on a participant's device.
- Traffic analysis beyond what TLS hides.
- Legal compulsion of the operator: the operator can be made to hand over what is stored (ciphertext, metadata listed above) or to shut a session down, and cannot be made to hand over what it does not have.
- Post-quantum attackers recording traffic today: file encryption is symmetric (AES-256), and the protocol has no key exchange to break, but TLS is outside its control.
