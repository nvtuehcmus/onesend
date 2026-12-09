# Privacy Policy

> Draft. This document has not been reviewed by a lawyer. It also exists in Vietnamese; if the two differ, the Vietnamese version applies.

This policy describes what onesend at onesend.click, operated by Tue Nguyen, an individual, stores about you and for how long. It describes what the software does; the source code is public and can be checked against it.

## What the service cannot see, and when it can

Files and text are encrypted in your browser before they leave your device. What the service is able to read depends on how the session is entered: with its code alone (quick, the default), with a password, or end to end, with its link.

**A session created with a password** and **an end-to-end session** are end-to-end encrypted. The service never receives:

- the content of your files, or the session's text;
- their names and types;
- your session password, or the key an end-to-end session's link carries;
- any key that could decrypt the session.

An end-to-end session carries its key after the `#` sign in its link, the part of an address that browsers do not send to servers. Whoever has the link can enter, so share it like a key.

**A quick session**, the default, opens with its 8-digit code alone. Its files and text are still encrypted before they leave your device and are stored encrypted, but the service also keeps the secret that unlocks the session's key, so that anyone who enters with the code can read the session. The service is therefore able to decrypt such a session. If what you send must stay unreadable to the service, choose a password or end to end under Options before you send it.

**The owner of a session can set, change or remove its password** while it runs. A password set on a quick session keeps out everyone who does not know it, but the service has already held the secret, so treat it as a session the service is able to decrypt. Removing the password of a session makes it a quick one.

## What the service stores while a session exists

- **Encrypted file data**, in chunks, and an encrypted record of each file's name, size and type.
- **A small picture of each image, video and PDF**, for the list of files, made and encrypted on the device that sends the file. The service can tell which files have one, and so that they are of those kinds.
- **The encrypted text box** of a session: each edit typed or pasted into it, encrypted on your device. The service knows when the text was edited, from which device, and roughly how much, not what it says.
- **A key slot:** the session key, encrypted. With a password, it is encrypted under a key derived from the password, together with the public parameters and a verifier needed to check a visitor's password, none of which reveals the password or the key. End to end, it is encrypted under a key derived from the link's key, together with a verifier needed to check a visitor's link, neither of which reveals the key. In a quick session, it is encrypted under a secret the service keeps, apart from it, and hands to every device that enters with the code.
- **Session state:** the session code, its limits and counters (devices, files, bytes, downloads), whether the other devices may make changes, the time it expires, the number of wrong passwords or links tried, and a hash of each device's random ticket.
- **A directory entry:** the session's code and random identifier, when it was created and when it expires, and a keyed hash of the internet address that created it.

The service can see how large the encrypted data is and when it was sent. For a session with a password or end to end, it cannot see what it is.

## Looking at files

Images, videos, sound and PDFs can be looked at in the page. Your device fetches and decrypts the file as it does for a download, and keeps no copy of it. The service counts it as a download.

A PDF is drawn by a page of onesend's own on a separate site, view.onesend.click. Your browser hands the PDF to that page on your device; the page sends it nowhere, and being another site it has no access to your sessions, your other files or your keys.

## Sending on the same network

When devices of a session are on the same network, they connect to each other directly, on their own, and a device takes a file straight from the one that sent it instead of from the service (the file is stored on the service as well, as always). To connect the devices, the service passes encrypted messages between them, which it does not keep and, in a session with a password or end to end, cannot read, and knows which of the session's connections have the session page open while they do. The other devices of the session learn your device's local network address, or a random name standing for it, and what your browser calls your device (such as "Chrome · macOS").

**In P2P mode** ("Nearby · P2P"), two devices on the same network send each other files and text directly, without a session, and none of it goes through the service. So that devices find each other, the service groups the ones that have P2P mode open by a keyed hash of their internet address, and passes between them the messages they need to connect. It can read these messages, which hold a device's local network address or a random name standing for it, and keeps none of them. The devices on your network that have P2P mode open see the name your device goes by there, which you can change, and what your browser calls your device.

## If you buy the paid plan

The paid plan comes as a key. The service keeps:

- **a hash of the key**, never the key itself, with when it was bought and when it ends;
- **the devices it is used on:** the name the device gave itself (such as "Chrome · macOS"), when it was added and last used, and a hash of its random token;
- **which sessions were created with the key**, and how much they have sent together, so that the key's space can be counted;
- **the orders:** the plan, the number of days and the space chosen, the amount, a short order reference, and when it was paid; for an order placed from the chat, until it is paid, also which conversation it came from.

The plan is paid by bank transfer to the operator's bank account, with the order's reference as the transfer's content. Like any bank transfer, it shows the operator's bank, and SePay (sepay.vn), which tells the service that the transfer arrived, the amount, the content, the time, and usually your name and account. The service reads only the amount and the content and stores nothing about you as a payer; its logs keep SePay's number for the transaction for a few days, so that a payment can be found again. The operator can still see in the bank's records who paid an order. If you do not want the operator to know, someone else can pay for you. Until the money arrives, your browser keeps the order and the key it buys, so that the key can start working there.

The operator can therefore see which sessions belong to the same key. It still cannot see what is in them.

## If you donate

The support box shows the operator's bank account and the transfer content that marks a gift, with a VietQR code. Your browser draws the code itself; showing it sends nothing to anyone. A gift is an ordinary bank transfer, so the operator's bank and SePay see it as they see a payment for the paid plan, usually with your name and account. The service reads only the amount and the content, to tell a gift from the payment of an order, and stores nothing about you; its logs keep SePay's number for the transaction and the amount for a few days. The operator can still see in the bank's records who sent a gift.

## Internet addresses

Your address is processed by the service's hosting provider to deliver pages and files. onesend itself keeps it only as a keyed, one-way hash, in these places: on the directory entry of a session you create, until the session ends; with the time of each session your network creates (kept for one day); with the day's total of files your network sent to sessions without a key (kept for two days at most); on an abuse report you send; and on a failed attempt to enter a session (kept for one day). For an IPv6 address, only its first half is hashed, which names your network rather than your device. The hash is used to limit how many sessions, and how many free files, one network creates and sends, to slow down the guessing of session codes, and to handle abuse.

While a onesend page is open, its connection to the visit counter (see "Counting visits") carries the same hash, only so that one network cannot hold more than 20 such connections at once. It is not stored, and it is gone when the page closes. The same holds for the hash that brings the devices of a network together in P2P mode.

## Cookies and storage on your device

- No advertising cookies. The public pages (the start page, P2P mode, the guides and these policies) may load Google Analytics, which sets cookies of its own: see "Google Analytics". Apart from it, the application loads no script from any other company.
- Before you create or enter a session, report one or buy a plan, a bot check may run. Passing it sets one cookie that proves it for one hour, from the network you passed it on. The check runs on a separate site, check.onesend.click, shown inside onesend. It loads a third-party script (Cloudflare Turnstile), and being another site it has no access to your sessions.
- If you open the chat, its site (see "The chat") stores in your browser which conversation is yours, so that it can go on for half an hour after you leave.
- Your browser stores, for each session you are in, a ticket and a key that the page can use but not read. For a session you entered by link, it also keeps the link itself, so that the page can show it again. They are removed when the session ends. If you use the paid plan, it also stores your plan key and this device's token for it, until you sign the device out. Your language choice is stored too, and so is the name your device goes by in P2P mode, once you have opened it.
- While a file you send is not fully uploaded, your browser stores its name, size, type and last modified time, and a fingerprint (SHA-256 hash) of each part already sent, so that the upload can go on after the page is reloaded or closed. In Chrome and Edge it may also keep a reference to the file on your device, which lets the page read that file again only when you press Resume and the browser allows it. They are removed when the file is uploaded or deleted, or the session ends.
- Your browser stores the day it was last counted as a visitor. That is only a date, the same for every browser counted that day, so that each browser is counted once a day.
- If you answer the question about Google Analytics, or change it at the end of this page, your browser stores your answer.

## The chat

In the corner of every page is a puppy that opens a chat when you press it. Until then nothing of the chat is loaded and StepX receives nothing.

- The chat is run by StepX (stepx.vn). When you open it, your browser connects to StepX, which sees your internet address, as every site you visit does.
- What you write there goes to StepX, which keeps the conversation and has an AI model answer it; the provider of that model processes it too. The operator of onesend can read the conversations. If you ask for the operator, StepX tells the operator through Zalo.
- None of this is encrypted the way a session is. Do not write in the chat what others must not read, such as a session's password or link.
- The chat runs on a separate site, chat.onesend.click, shown inside onesend. Being another site, it has no access to your sessions, files or keys, and it is not told which page you are on.
- You can buy the paid plan, or donate, from the chat. onesend itself shows you how to pay, in a frame in the chat: StepX does not see the key you buy or your bank account. When the money arrives, the service tells StepX, so that the chat can tell you: the conversation, the amount, and for the plan the order's reference, the days and the space. The content of a transfer that donates from the chat holds the conversation's code, which the bank and SePay see too.

## Sponsors

The free sessions may be paid for by a sponsor, whose name, logo and link are shown under the page and in the support box. Devices that use the paid plan see them only in the support box.

- The logo is stored and served by onesend itself. Showing it sends nothing to the sponsor: not your address, not the page you are on, not your session.
- onesend counts how many times each sponsor's logo was shown, as one total per day. The count records no address, device, session or anything else that tells one visitor from another.
- onesend does not count or track clicks. If you follow the link, the sponsor's site opens in a new tab, without telling it which page you came from, and from then on that site's own privacy policy applies. The sponsor may see the campaign tags in the link, which name onesend and never you.

## Counting visits

Under every page are three numbers: how many onesend pages are open now, how many browsers opened onesend today, and the total since counting began.

- Every open page holds one connection to onesend. The number of connections is "online now". A page left hidden for more than five minutes lets its connection go, and reconnects when you come back to it.
- The first time a browser opens onesend on a day (Vietnam time), it is counted once for that day. No identifier, cookie or browser fingerprint is used for this.
- onesend keeps totals per day only: pages opened, browsers, the most pages open at the same time and when that was. Nothing records an address, a device, a session or anything else that tells one visitor from another. These totals are kept for good.
- These numbers are counted by onesend itself, with no script, analytics service or other party involved. Google Analytics, below, is separate from them.

## Google Analytics

To learn how people find onesend and which pages help them, the public pages (the start page, P2P mode, the guides and these policies) use Google Analytics, a service of Google.

- **Only on the public pages.** A session's page never loads it. Opened by its address, the page's security policy forbids it; when you go from a public page into a session in the same tab, it is told to stop before the session's page is shown, and it sends nothing more from that tab. It stops the same way once two devices connect in P2P mode. Session codes, file names, the text box, passwords and keys are never sent to it.
- **What it receives:** the public page's address and title, the address of the page you came from, how long the page was in front of you and whether you scrolled to its end, your browser, device, language and screen size, and a few events that carry counts and no content: a session was created (quick, with a password or end to end, how many files, with text or not), a code was entered, two devices connected in P2P mode, the paid plan's offer was opened, an order for it was started or paid, with its amount. Google uses your internet address to estimate your country and city, and does not store it.
- **Cookies:** `_ga` and `_ga_…` on onesend.click, holding a random identifier for your browser, for up to 13 months. Google signals and ad personalisation are off and advertising storage is denied: the data is not used for advertising.
- **Your choice.** In the European Economic Area, the United Kingdom and Switzerland, or when the country cannot be told from your connection, nothing loads until you allow it in the box at the bottom of the page. Elsewhere it is on unless you turn it off. You can turn it off, or on again, at the end of this page; turning it off deletes its cookies. A browser's tracking protection or a blocking extension stops it too, and breaks nothing.
- Google keeps the event data for 14 months and then deletes it; after that, only totals are left in the reports.

## When things are deleted

- **Files and keys** are deleted when the session expires, when its owner destroys it, or after the number of downloads its owner chose, if they chose one. Deletion starts within seconds and is checked again about 15 minutes later. After that the data cannot be restored by the operator or by the hosting provider's object storage, which keeps no earlier versions.
- **Nothing of an ended session is kept.** Its directory entry, and the lists of its devices and files, are deleted together with its files and keys.
- **Abuse reports** are kept for 180 days after they are closed.
- **Records of the cleanup jobs** are kept for 30 days.
- **An order that is never paid**, and the key it would have bought, are deleted after 7 days. **A key that was paid for** is deleted two years after it ends, together with its orders, its devices and the record of what its sessions sent. A device signed out of a key is deleted 30 days later. The bank and SePay keep their own records of a payment, under their own rules and the law.
- **Failed attempts to enter a session** are recorded with a keyed hash of the network they came from, to slow down anyone guessing codes, and deleted after one day.
- **Sessions created** are recorded with a keyed hash of the network that created them and the time, nothing else, to limit how many one network creates in a day, and deleted after one day.
- The hosting provider keeps a restore history of the database and of session state for up to 30 days. It contains the records listed above and never file content or names. For a quick session, the session state includes the secret that unlocked its key; once the session's files and encrypted key are deleted, that secret unlocks nothing.
- The hosting provider keeps request logs for a few days. They contain addresses and paths, never content or keys.

Files that other devices downloaded before a session ended stay on those devices. The service cannot delete them.

## Abuse reports

When you report a session, the service stores what you wrote, the session code, the contact details you chose to give, whether you proved access to the session, and a hash of your address.

## Who else processes data

- Cloudflare, Inc. hosts the application, stores the encrypted data and the records above, and provides the bot check.
- If you buy the paid plan or donate, the operator's bank receives your transfer, and SePay (sepay.vn) reads the account's incoming transfers to tell the service which orders are paid and which transfers are gifts.
- If you use the chat, StepX (stepx.vn) and the providers it uses process what you write in it, and StepX what you pay from it.
- If you write to the contact address, Cloudflare forwards your message to the operator's mailbox, which is hosted by Google.
- While Google Analytics is on, Google receives the data described under "Google Analytics" and processes it for onesend, possibly outside your country, including in the United States.

## Your rights and how to reach us

You can ask what is stored about a session you created and ask for its deletion: destroying the session does that immediately. For anything else, write to [contact@onesend.click](mailto:contact@onesend.click).

The operator may update this policy. The date of the last change: 8 December 2026.
