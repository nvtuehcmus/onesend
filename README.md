# onesend

Send files between devices through a short-lived session: type its 8-digit code on the other device and you are in.

Create a session, give the other device its 8-digit code, and move files, or share text (a document, code, a password) that every device of the session can edit. Everything is encrypted in the browser before it leaves, and the server deletes a session's data when the session ends. By default the code alone opens a session, so the server can open it too; choose a password or end to end (a key in the share link) under the options and the session is end-to-end encrypted: only the devices that know the password, or have the link, can read it. Devices on the same network can also find each other and send directly, with no session and nothing stored at all.

> **Status: phase 1, first deployment at [onesend.click](https://onesend.click).** The core works and is tested. It has had an internal security review before the deployment, not an independent one, and the policy documents are unreviewed drafts. Do not rely on it for anything sensitive yet. See [What is not done](#what-is-not-done).

## How it works

- **The start page** has two tabs: send, and receive. Sending gathers files and text, then sends them with one button, which creates a session; receiving takes a session's code. The session page that follows shows the code to give the other device, the files and the text, and nothing else. Where the screen has room it is 85% of the window's height whatever it holds, and the list of files and the text scroll inside it.
- **A session** has a code like `1234 5678`, which identifies it. The server knows the code.
- **Getting in** is one of three ways, chosen by the sender. **Quick**, the default, takes the code alone: the session key is wrapped under a secret the server keeps and hands to every device that enters. Files are still sealed in the browser, so the blob store never holds anything readable, but the server can open such a session. Guessing codes is slowed by a limit on failed entries per network (30 an hour by default) and by the bot check.
- **Password** and **End to end** are chosen under the options, and each makes a session end-to-end encrypted. With a password, the key is derived from it in the browser (Argon2id), the server keeps only a verifier, and others need the code and the password. End to end puts a random key after `#` in the share link, which browsers never send to a server: others need the link or its QR code, and the code alone opens nothing.
- **Files** are cut into 8 MiB chunks. Each chunk is compressed when that helps, sealed with AES-256-GCM, and uploaded; several chunks move at once, as many as the device's memory allows (fewer on a phone with little memory), and all the transfers of a device share that memory. The receiver can start downloading while the sender is still uploading.
- **Looking at a file** needs no saving: images, PDFs, videos and sound open in the session page, decrypted there. A video starts and jumps at once, since only the parts being watched are fetched. The list shows a small picture of each image, video and PDF, which the sender's browser makes and seals. Looking at a file counts as downloading it.
- **Text** is a box on the session page for anything you would copy and paste: a document, code, a password, a link. Every device of the session sees it; those allowed to change it do so with no send button. What one device types shows on the others within about a second, and two people typing at once both keep what they typed (it is a CRDT, [Yjs](https://github.com/yjs/yjs)). Each edit is sealed in the browser before it leaves; the box holds up to 64 KB of text and is kept until the session ends. (In the code and the protocol it is called the shared note.)
- **On the same network** it happens on its own. Devices of a session that have its page open connect to each other directly over WebRTC, using local addresses only (no STUN, no TURN). A file is always stored on the server as well, so a device elsewhere still gets it; but a device on the same network as the one that sent it takes it straight from there, at the speed of the network, and the server is not asked for it. Nobody chooses a route. The server only tells the devices about each other and passes their connection messages, which are sealed with the session key, so in a password or end-to-end session it can neither read nor change them. (In a quick session the server holds the key; the direct connection still accepts local addresses only.)
- **P2P mode** ("Nearby · P2P" at the top of the start page) needs no session. It lists the devices on your network that have it open too; press one, and once its person accepts, the two send each other files and text directly. Nothing goes through the server, which only introduces them, so it is free and has no size limit. Both pages stay open while files move.
- **Who may change things** is the sender's choice. By default whoever enters only downloads the files and reads the text; ticking "Let others edit" before sending lets them add files, delete the ones they added and edit the text. The server enforces it: it refuses those requests from any device but the owner's when the sender did not allow them.
- **The owner can change both later**, with the link under the session's code: set, change or remove a password, and let the others edit or not. A new password puts every other device out until it is entered there. On a quick session it keeps people out but not the server, which has already held the key; to keep the server out too, choose before sending.
- **Deleting files** goes one at a time, or by ticking several, or all, and deleting them together once confirmed. The page asks for them in one request per 500 files, and the server deletes all of a request's files, or none if the device may not delete one of them.
- **The owner** can delete the session: every file and key is deleted from the server at once.
- **A session expires** after 3 hours without a key and after a day with one. Expiry, destruction and the owner's "destroy after N downloads" all end in the same deletion, which is checked by three independent layers.
- **The paid plan, Plus,** comes as a **key**, bought for the days and the space its buyer sets on two dials (1 to 30 days, 100 GB to 2 TB), at a price that follows the choice. The key works on up to three of the buyer's devices; to use it on another, one of them is signed out. Every session those devices create gets Plus: it may send as much as the key's space, which all of the key's sessions share and a deleted file still counts against, and it keeps its files until the key ends (at least a day) instead of 3 hours. A plan is its space and its lifetime and nothing else: any session, free or not, may be entered by any number of devices and downloaded from any number of times. It is paid by Vietnamese bank transfer (VietQR, confirmed by SePay); see [The paid plan](#the-paid-plan).

Read more: [protocol](docs/PROTOCOL.md) · [threat model](docs/THREAT-MODEL.md) · [architecture](docs/ARCHITECTURE.md)

## Run it locally

Needs Node.js 24.7 or newer. No Cloudflare account is needed for local work: both Workers (the app and the jobs) run under `wrangler dev` with local simulations of R2, D1, Durable Objects and Queues.

```bash
npm install
npm run setup              # writes apps/server/.dev.vars with local secrets
npm run build -w @onesend/ui
npm run dev -w @onesend/server
```

Then open http://localhost:8787. To work on the interface with hot reload, also run `npm run dev -w @onesend/ui` and open http://localhost:5173 (it proxies `/api` to the Worker).

PDFs are shown by a page of another origin (`apps/ui/src/modules/pdf-viewer/plugins/pdfjs`). To have it locally too, build the app for it and start it beside the app:

```bash
VITE_VIEW_ORIGIN=http://localhost:8786 npm run build -w @onesend/ui
npm run dev:pdf-viewer -w @onesend/ui
```

To try sending on the same network with Firefox, open http://127.0.0.1:8787 instead: Firefox gathers no network address for a page on `localhost`, so it cannot connect from there. To use a phone, open the computer's own address on the network (for example `http://192.168.1.20:8787`); the dev server must listen on it (`npm run dev -w @onesend/server -- --ip 0.0.0.0`).

On your own machine every request comes from one address, so a busy day of testing reaches the limit of 50 new sessions per address per day ("Too many requests"). Limits are rows; raise this one in the local database:

```bash
npx wrangler d1 execute onesend --local --command "UPDATE settings SET value = '100000' WHERE key = 'max_sessions_per_ip_per_day'"
```

Run it from `apps/server`.

## Check it

```bash
npm run ci                 # format, structure gate, lint, types, tests, builds, dependency audits, package signatures
npm run ci -- --e2e        # the above, then browser tests
```

- Unit and API tests run with Vitest. The API tests run inside the Workers runtime against local bindings.
- Browser tests use Playwright against the real Workers, the app and the jobs on port 8788 and the PDF viewer on 8789. They build the app for themselves (`e2e/.tmp/build`) and start from empty storage (`e2e/.tmp/state`), so a development server can stay up, its data is not touched, and `apps/ui/dist` stays what it was. Install the browsers once with `npx playwright install`.

## Deploy to your own Cloudflare account

1. Create the resources:

   ```bash
   npx wrangler r2 bucket create onesend-blobs
   npx wrangler d1 create onesend
   npx wrangler queues create onesend-purge --message-retention-period-secs 1209600
   npx wrangler queues create onesend-purge-dlq --message-retention-period-secs 1209600
   ```

   The two queues carry every deletion of stored blobs: the session objects send what an ended session or a deleted file stored, the sweeps what they find, and the jobs Worker deletes it. A failed one is retried three times a minute apart, then every three hours from the dead-letter queue (see ARCHITECTURE, "Deletion, three layers"). They keep a message 14 days, the most Workers Paid allows, so the dead letters' 100 retries (about 12.5 days) run out before the message would expire. On the free plan a message lives 24 hours at most: lower `RESEND_AFTER_MS` in `apps/server/src/features/retention/purge.service.ts` to match, so a lost one is sent again sooner.

   Put the database id that the second command prints into `apps/server/wrangler.jsonc` and `apps/server/wrangler.jobs.jsonc`, and your own domain in the first one's `routes` (this repository's file names onesend.click). The Worker is served on that domain only: its workers.dev address and preview addresses are turned off, so no second origin serves the app. Local runs keep their own database and act as `localhost` (`--infer-origin-from-routes=false` in the dev scripts).

2. Keep the bucket private, and add the last-resort lifecycle rule: delete anything older than the longest a session may live, plus a day. That is 31 days with the default `max_session_days` setting of 30; onesend.click uses 32:

   ```bash
   npx wrangler r2 bucket lifecycle add onesend-blobs
   ```

   Do **not** connect a public domain or a cache to the bucket, and do not add a bucket lock: a cached or locked object would outlive its session.

3. Set the secrets, each to its own random value (`openssl rand -base64 32`):

   ```bash
   npx wrangler secret put SIGNING_KEY
   npx wrangler secret put IP_HASH_KEY
   ```

4. Apply the schema and deploy:

   ```bash
   npx wrangler d1 migrations apply onesend --remote
   npm run build -w @onesend/ui
   npx wrangler deploy
   npx wrangler deploy -c wrangler.jobs.jsonc
   ```

   Run the four `wrangler` commands of this step from `apps/server`. The app Worker goes first: the jobs Worker reaches its session objects, and a deletion sent before the jobs Worker is up waits in the queue.

   On the first deploy of the jobs Worker, attaching the consumer of `onesend-purge` (with its dead-letter queue) has failed with Cloudflare API error 10013 when `onesend-purge-dlq` already had its consumer. If that happens, remove the dead letters' consumer, attach the main queue's consumer first, then the rest from the configuration:

   ```bash
   npx wrangler queues consumer remove onesend-purge-dlq onesend-jobs
   npx wrangler queues consumer add onesend-purge onesend-jobs --dead-letter-queue onesend-purge-dlq --batch-size 10 --batch-timeout 5 --message-retries 3 --retry-delay-secs 60
   npx wrangler triggers deploy -c wrangler.jobs.jsonc
   ```

   `npx wrangler queues info onesend-purge` and `… onesend-purge-dlq` should then each name `onesend-jobs` as consumer.

5. Optional: the PDF viewer, without which PDFs are downloaded instead of shown. Its page is a Worker of its own (`apps/ui/src/modules/pdf-viewer/plugins/pdfjs`), served on another origin so that the library that draws PDFs can reach nothing the app holds (see the threat model, "Files shown in the page"):

   - In that folder's `wrangler.jsonc`, set your viewer's domain in `routes` and the app's origin in `APP_ORIGIN`.
   - Build the app for it, as in `VITE_VIEW_ORIGIN=https://view.example.org npm run build -w @onesend/ui`; the build writes the viewer's page into `apps/ui/dist-frames/pdf-viewer` too. Built without naming a viewer, the app has one on onesend.click only, view.onesend.click.
   - Deploy it from `apps/ui` with `npx wrangler deploy -c src/modules/pdf-viewer/plugins/pdfjs/wrangler.jsonc`, then the app.

6. Optional, recommended for a public instance: the bot check. Its page is a Worker of its own (`apps/ui/src/modules/bot-check/plugins/cloudflare`), served on another origin so that the widget's script can reach nothing the app stores (see the threat model, "Bot check"):

   - Create a Turnstile widget for the check page's host (check.onesend.click here).
   - In that folder's `wrangler.jsonc`, set your check domain in `routes`, the app's origin in `APP_ORIGIN`, and the widget's site key in `TURNSTILE_SITE_KEY`; deploy it from `apps/ui` with `npx wrangler deploy -c src/modules/bot-check/plugins/cloudflare/wrangler.jsonc` (after `npm run build -w @onesend/ui`, which builds the page into `apps/ui/dist-frames/bot-check`).
   - In `apps/server/wrangler.jsonc`, set `BOT_CHECK` to `turnstile`, the same `TURNSTILE_SITE_KEY`, and `BOT_CHECK_PAGE` to the check page's address; set the `TURNSTILE_SECRET_KEY` secret; deploy the API Worker.
   - In `apps/ui/src/config/origins.ts`, put the check page's origin in `CHECK_ORIGIN`: the build writes it into the app's policy (`frame-src`, in the `_headers` file).

7. Optional: the chat that the puppy in the corner opens. Its page is a Worker of its own (`apps/ui/src/modules/chat/plugins/stepx`), served on another origin for the same reason as the bot check's (see the threat model, "Chat"):

   - In that folder's `wrangler.jsonc`, set your chat domain in `routes`, the app's origin in `APP_ORIGIN`, and your assistant on StepX in `STEPX_AGENT` and `STEPX_CHANNEL`; deploy it from `apps/ui` with `npx wrangler deploy -c src/modules/chat/plugins/stepx/wrangler.jsonc` (after `npm run build -w @onesend/ui`, which builds the page into `apps/ui/dist-frames/chat`).
   - On StepX, add the chat domain to the domains the assistant allows.
   - Build the app with `VITE_CHAT_ORIGIN` naming the chat page's origin. Without it the app shows the chat of onesend.click, which answers nobody else's app; set empty, there is no puppy and no chat.

The build writes the site's address into the public pages (canonical links, the sitemap, robots.txt and link previews): onesend.click, unless `SITE_ORIGIN` names yours, as in `SITE_ORIGIN=https://send.example.org npm run build -w @onesend/ui`. It measures them with Google Analytics only if `VITE_GA_MEASUREMENT_ID` names a property (see "Google Analytics"); otherwise it loads nothing from Google.

Limits are rows in the `plans` and `settings` tables of the database: a plan's space (`max_session_bytes`) and lifetime (`ttl_seconds`), and settings such as lockout steps and retention. Change the rows, not the code. The plans table's older columns `max_file_bytes`, `max_files`, `max_devices` and `max_downloads` are no longer read. Two safety ceilings that no real session reaches (10,000 files and 1,000 devices in one session) are constants in `apps/server/src/features/session/session.rules.ts`. If you raise `max_session_days`, lengthen the bucket's lifecycle rule first.

What free sessions may upload is capped per UTC day, and this is what bounds their cost: `max_free_upload_bytes_per_day` for all of them together (1 TiB by default) and `max_free_upload_bytes_per_network_per_day` for one network (20 GiB). A change applies at once, without a deploy:

```bash
npx wrangler d1 execute onesend --remote --command "UPDATE settings SET value = '3298534883328' WHERE key = 'max_free_upload_bytes_per_day'"
```

## How onesend.click is deployed

onesend.click is deployed from GitHub. Only the maintainer can merge or push into `main`. Each push there runs CI (`npm run ci`: formatting, lint, types, unit tests, builds and audits), and once it passes, `.github/workflows/deploy.yml` runs `scripts/deploy.mjs`, which deploys in the order above: the migrations, the pages shown in frames, the app, then the jobs Worker. It first reads which version of each Worker is live, stops at the first failure, and ends the run's summary with each Worker's previous version and the `wrangler rollback` command that puts it back.

- The Cloudflare token (`CLOUDFLARE_API_TOKEN`) and the Google Analytics property (`VITE_GA_MEASUREMENT_ID`) are kept in the repository's `production` environment, which admits only `main`.
- Nothing is deployed unless the repository variable `DEPLOY_ENABLED` is `true`, so a fork only runs the checks.
- The browser tests are not part of CI. Before merging a change to what the browser does, run them locally: `npm run ci -- --e2e`.
- A pull request also gets a dependency review, which fails on a new or changed package with a known high or critical vulnerability or a licence `.github/dependency-review-config.yml` does not allow, and CodeQL code scanning, which blocks the merge on a high or critical finding. Dependabot proposes package and action updates each week (`.github/dependabot.yml`).
- To see what a deploy would do without changing anything, run the workflow by hand with "Dry run" ticked, or `node scripts/deploy.mjs --dry-run` after `npm run build`: it lists the migrations that would run and bundles every Worker.

## The paid plan

What it costs and what it gives are rows too:

- **Settings `plus_days` and `plus_storage_gib`**: what a buyer may choose, whole days from `min` to `max` (1 to 30) and the amounts of space in GiB, smallest first (100, 200, 300, 500, 750, 1024, 1536, 2048; the app shows them as GB and TB).
- **Setting `plus_price`**: how the price in dong follows the choice, `(perDayVnd + perGibDayVnd × GiB) × days ^ dayExponent`, rounded up to `roundVnd`. With the defaults (10,000, 50, 0.8, 1,000) 100 GB costs 15,000 for a day and 72,000 for a week, and 500 GB for a week 167,000; an exponent below 1 makes each further day a little cheaper.
- **Setting `paid_plan`** names the `plans` row that is sold (`plus`): its `ttl_seconds` is the least a key's session lives (a day), and `pass_devices` is how many devices one key works on, copied into the key when it is bought.

How a purchase works: the buyer sets the dials and sees the price. The order records the choice and the amount the server computes from the settings, so a later change of price does not change an order already placed; it creates the key at once but leaves it unpaid. A payment settles the order only for exactly its amount, through the provider the order was placed with; the key then works for its days, with its space. A key is bought once: for more days or more space the buyer buys another key, and the device switches to it. The database keeps hashes of keys and device tokens, never the values.

A key's space is what all its sessions may send together. A file counts when it is declared; deleting it does not give the space back, except the part of it that was never uploaded, which also goes back when a session ends with the file unfinished. A key's sessions keep their files until the key ends, at least a day, and never longer than `max_session_days`. The `offers` table and the plans' `pass_storage_bytes` column are no longer read.

**Payment.** The `PAYMENT` variable in `wrangler.jsonc` is `none` by default: the plan and its prices are shown, nothing is sold. `npm run dev` and the browser tests run with `simulated`, which confirms an order without money when you press "Simulate payment", and only on a local address (`localhost`, `127.0.0.1`, or a `.localhost` or `.test` name), so a server deployed with it by mistake still sells nothing for free.

With `sepay`, the buyer pays by bank transfer. The checkout shows a VietQR code, built in the page, that fills in the account, the exact amount and the order's reference as the transfer's content; banking apps and MoMo scan it. [SePay](https://sepay.vn) watches the account and posts each transfer to `POST /api/payments/sepay`, signed with the webhook's secret. A transfer of exactly the order's amount whose content holds the order's reference settles the order, and the page waiting for it makes the key active. The browser also keeps the order, so the key becomes active there when the buyer comes back later. A transfer that settles nothing (another amount, no reference, an order already paid) is logged as `order.payment_mismatch`, `order.paid_again` or `payment.unmatched` with SePay's transaction number, for the operator to pay back. To sell with SePay:

1. In SePay, link the bank account the money goes to, and add a webhook: URL `https://<your domain>/api/payments/sepay`, money in only, JSON, that bank account only, authentication HMAC-SHA256, sent again on error.
2. In `wrangler.jsonc`, set `PAYMENT` to `sepay`, `SEPAY_BANK_BIN` (the bank's six-digit BIN, 970422 for MB) and `SEPAY_BANK_NAME`.
3. Set three secrets with `npx wrangler secret put`: `SEPAY_ACCOUNT_NUMBER`, `SEPAY_ACCOUNT_NAME` (the holder's name as the bank shows it) and `SEPAY_WEBHOOK_SECRET` (the webhook's secret key). The account is a secret only so that it is not published with the code; every buyer is shown it. Then deploy.

Another provider plugs in as a folder of its own in `apps/server/src/modules/payment/plugins/`, named in `apps/server/src/bootstrap/plugins.ts`.

**In the chat.** On an instance with the chat (step 7 above), a visitor can buy the plan, or give the gift below, without leaving it. The assistant on StepX answers one who wants to pay with a pay link, and under that message the chat shows the page it leads to: the app's own, with the dials and the VietQR code. When the money has come, the app tells the conversation, and the assistant says so there. To set it up:

1. On StepX, give the assistant two links to answer with: `https://<your domain>/pay#plus={{stepx_ref}}` for the plan and `https://<your domain>/pay#gift={{stepx_ref}}` for a gift. StepX puts the conversation's code where `{{stepx_ref}}` is.
2. Create a callback key there, and set its address and its secret with `npx wrangler secret put STEPX_CALLBACK_URL` and `npx wrangler secret put STEPX_CALLBACK_SECRET` in `apps/server`. Without the two, visitors pay all the same; the conversation is not told.
3. On the assistant, say what it answers to each event: `payment.succeeded` (with `{{data.order}}`, `{{data.amount}}`, `{{data.days}}` and `{{data.space}}`), `payment.mismatch` (`{{data.order}}`, `{{data.amount}}`, `{{data.paid}}`) and `donation.received` (`{{data.amount}}`).

## Sponsor slot

A sponsor can pay for the free sessions. For as long as its period lasts, every page shows a "Postage paid" box under the sheet with its name, its logo and a link to its site, and the support box shows the same. A device with an active Plus key sees no box under the sheet. The logo is served by onesend itself, so the box loads nothing from the sponsor and the page runs no one else's code (see `docs/ARCHITECTURE.md`, "Sponsor slot").

Sponsors are rows in the database, managed with one command from the repository root. It works on the local database; add `--remote` for the deployed one.

```bash
npm run sponsor -- add --id acme-2027-01 --name "ACME" \
  --url "https://acme.example/?utm_source=onesend&utm_medium=sponsor" \
  --logo ./acme.png --from 2027-01-01T00:00+07:00 --to 2027-02-01T00:00+07:00
npm run sponsor -- list              # every sponsor, and which one is shown now
npm run sponsor -- views acme-2027-01  # how many times its logo was shown, per UTC day
npm run sponsor -- end acme-2027-01    # stop showing it now; its row and counts stay
npm run sponsor -- remove acme-2027-01 # delete it and its counts
npm run sponsor -- contact mailto:sponsor@example.com  # where the support box invites sponsors; "none" leaves it out
```

- The logo must be PNG, JPEG, WebP or AVIF (no SVG), at most 100 KB. It is shown at most 160 × 40 CSS pixels; give it 320 × 80 for sharp screens.
- One sponsor is shown at a time. If periods overlap, the one that started last is shown.
- A bare date such as `2027-01-01` means midnight UTC; add a time and an offset for another zone.
- Views are daily totals, nothing more: no address or device is recorded. Clicks are not counted by onesend. Put the sponsor's own campaign tags in `--url` so they can measure visits themselves.
- While no sponsor is shown, nothing is drawn under the sheet. The support box says there is none yet, and invites one if `contact` is set.

## Support button

A puppy, Cún Nâu, peeks over the top edge of the sheet on every page and every device, a Plus device included, and begs in rhyme now and then. Pressed, it jumps out onto the support box and sits in its corner, wagging its tail. The box asks for a spoon of kibble for it: a gift by bank transfer, then the sponsor of the moment, and the paid plan. Closed, it jumps home and says thanks. The box loads nothing from another site; its VietQR code is drawn in the browser. The puppy is left out where the instance offers none of these.

Gifts go to the account the paid plan is paid to, so they need the SePay setup above. The box offers a transfer once the content that marks a gift is set:

```bash
npm run sponsor -- donate "NUOI CUN NAU"  # the transfer content of a gift; "none" offers no transfer
```

- The content is 1 to 25 letters without accents, digits and spaces. A new instance has none, so it offers no transfer.
- A transfer that pays no order and whose content holds it, whatever the bank did to its case, spaces and accents, is logged as `payment.donation` with SePay's number for the transaction and the amount. Nothing else is stored or done; the money stays in the account.
- The terms say a gift buys nothing and that one sent by mistake is paid back on request, and the privacy policy says what a gift shows to whom. Keep them in step if gifts change.

The policies ([English](apps/ui/src/shared/locale/en/policies), [Vietnamese](apps/ui/src/shared/locale/vi/policies)) and the contact in [`SECURITY.md`](SECURITY.md) name the operator of onesend.click. Anyone who offers another instance to the public must put their own name, contact and jurisdiction there, and have the policies reviewed by a lawyer.

## Visit counter

Every page shows how many onesend pages are open now, how many browsers opened onesend today (Vietnam time) and the total since counting began. onesend counts this itself: no analytics script, no cookie, and only daily totals are stored (see `docs/ARCHITECTURE.md`, "Visit counter"). Google Analytics, below, is separate from it. The daily history is one command away; add `--remote` for the deployed site.

```bash
npm run stats                 # the last 30 days: pages opened, browsers, most pages open at once
npm run stats -- --days 90
```

## Guides and search engines

The start page, five guides and the three policies are rendered to HTML at build time, in Vietnamese at the bare address and in English under `/en`, with their titles, descriptions, link previews and structured data, plus a sitemap and robots.txt (see `docs/ARCHITECTURE.md`, "Public pages and search engines").

- A guide is a Markdown file in `apps/ui/src/features/guide/content/<language>/`, starting with its fields: `title` (at most 60 characters), `description` (110 to 160), `published` and `updated` (YYYY-MM-DD). Its short name, for the links to it, is `guide.label.*` in `apps/ui/src/shared/lib/i18n.ts`. Change `updated` when the substance changes; the sitemap passes it on.
- A guide's address is in `GUIDE_SLUGS` (`apps/ui/src/shared/lib/router.ts`). Never change one that is published: search engines know it.
- The guides state the limits (2 GB per session for 3 hours, 20 GB per network a day, Plus from 100 GB to 2 TB for 1 to 30 days). Change the guides when you change the limits.
- After changing a guide's heading, draw its link preview again: `node apps/ui/scripts/share-images.mjs`.
- `npm test` checks each guide's fields, lengths, links and questions.

To have an instance found, verify its domain in Google Search Console (a Domain property, verified by a DNS TXT record), submit `https://<your domain>/sitemap.xml` there, and import the site into Bing Webmaster Tools from Search Console.

## Google Analytics

The public pages (the start page, P2P mode, the guides and the policies) can be measured with Google Analytics 4, as onesend.click's are. Nothing of it is built unless a property is named, in a file git ignores:

```bash
echo "VITE_GA_MEASUREMENT_ID=G-XXXXXXXXXX" >> apps/ui/.env.production.local
```

**Every checkout you deploy from needs that file: a deploy without it turns the measuring off.** Before an instance turns it on, its privacy policy must say what Google receives, which cookies it sets, where visitors are asked first and how to turn it off. Then build and deploy as above. The build adds Google's addresses to the public pages' Content-Security-Policy and gives `/s/*` a second policy without them; the browser tests build without a property. A session's page never loads the tag, the app silences it before moving into a session, and visitors from the EEA, the UK and Switzerland are asked first (see `docs/ARCHITECTURE.md`, "Google Analytics"; the threat model says what it costs).

In the property's settings, keep what the privacy policy says true:

- Data retention: 14 months.
- Google signals: off; data sharing with other Google products: off.
- The data processing terms accepted (Admin → Account settings).
- Enhanced measurement: page views, with "Page changes based on browser history events" on, since the app moves between pages without reloading, and scrolls. The rest off: outbound clicks would track who follows a sponsor's link.
- User-provided data: off, both in the property and in its tag, where Google turns it on by itself. It looks for email addresses, phone numbers and names in the page.
- Cookies: 13 months, counted from the first visit.

The tag's own settings (the last three) are in a Tag Manager container that Google makes with the property (Admin → Data streams → Configure tag settings), and a change there counts once it is published. The app loads `gtag/js` with the property's ID; the container's `gtm.js` snippet is not used.

## What is not done

- **First deployment, at onesend.click.** Measured once, on 03/12/2026, from one Mac whose line moves about 20 MB/s up and 24 MB/s down, with a 2 GB file that does not compress: uploaded in 103 s and downloaded through the server in 84 s, each the full speed of the line, and taken by a second browser on the same network in 172 s (below). Every copy matched byte for byte. While it uploads 2 GB, the page uses 0.5–0.7 GB of memory. A lost connection is waited out for two minutes before a transfer gives up.
- **A signed-out plan device's sessions keep their space** until they end: signing a device out stops new sessions only. It matters once keys are sold.
- **Protocol version 2** is planned: a password's salt bound to the session code and a higher minimum cost on joining devices (see the threat model), and frozen test vectors for local-network signals.
- **Browsers.** End-to-end tests pass in Chromium, Firefox and WebKit (the engine of Safari) as driven by Playwright on a desktop. Real Safari, phones (looking at videos and PDFs there included), and downloads of many gigabytes on iOS are untested.
- **Sending over the internet without storing anything** (peer to peer through a relay) is not planned for now; on this network, devices connect directly or not at all.
- **Sending on the same network**, in a session and in P2P mode, is tested between browsers on one computer. Two real devices on a home network, guest networks that keep devices apart, and phones are untested. Between two browsers on one computer it moves about 12 MB/s, which is what a WebRTC data channel in Chromium carries there with no onesend code at all; larger frames, buffers and acknowledgement windows did not raise it. On a fast internet line the server can therefore be the quicker route, and the page does not yet choose between them by speed.
- **Payment** for the paid plan is a Vietnamese bank transfer (VietQR, confirmed by SePay) only; cards and payment from abroad are not wired. A key applies to sessions created after it is active; it cannot yet upgrade a session that already exists.
- **Zstandard** is defined in the protocol and decoded where the browser supports it; senders use DEFLATE until every supported browser can decode Zstandard.
- **The transfer engine runs on the page's thread.** It is written to move to a Web Worker unchanged.
- **No independent security review**, and the policy documents are unreviewed drafts.

## Repository map

```
apps/server     the app Worker and the jobs Worker
apps/ui         the web app, the guides (src/features/guide/content), the policies
                (src/shared/locale), and the pages the app shows in a frame: the chat, the bot
                check and the PDF viewer, each with its own Worker
  src/          the same five folders in both packages:
    bootstrap/  puts the rest together; plugins.ts names the vendor behind each module
    features/   what it does, a folder per feature
    modules/    what it is built on (storage, queue, database, payment, chat, …); in one:
                core/, our rules; ports/, the contract; plugins/, a folder per vendor
    shared/     what features share; on the server also what the ui takes from it, the
                contract and the protocol
    config/     the bindings, the domains and the like
.github/        CI on pull requests; on main, CI then the deploy to onesend.click
docs/           protocol, threat model, architecture
e2e/            browser tests
scripts/        CI gate, deploy, local setup, the sponsor tool (npm run sponsor), visit totals
                (npm run stats)
```

## Licence

onesend's code is under the [PolyForm Noncommercial License 1.0.0](LICENSE): free for personal and other noncommercial use, while a business needs a commercial licence. [LICENSING.md](LICENSING.md) says who needs which and how to get one; [CONTRIBUTING.md](CONTRIBUTING.md) sets the terms of a pull request.

## Credits

The interface is set in [Archivo](https://github.com/Omnibus-Type/Archivo) and [IBM Plex Mono](https://github.com/IBM/plex), both under the SIL Open Font License 1.1. They are bundled from the Fontsource packages and served by the app itself; their licence texts ship with it under `/licenses/`.

The shared note is built on [Yjs](https://github.com/yjs/yjs) (MIT licence). PDFs are drawn by [pdf.js](https://github.com/mozilla/pdf.js) (Apache License 2.0).
