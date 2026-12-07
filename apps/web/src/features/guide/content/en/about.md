---
title: About onesend – send files and text with an 8-digit code
description: onesend sends files, photos, videos and text between any two devices with an 8-digit code, in the browser. Encrypted before it leaves, no account, no app.
label: About
published: 2026-12-05
updated: 2026-12-07
---

# About onesend

onesend is a website for moving files and text from one device to another: phone to computer, iPhone to Android, a home laptop to a work PC. Nothing to install, no account to create. The sending device creates a session and gets an 8-digit code; the receiving device types that code at [onesend.click](/en) and is in.

## How it works

1. On the sending device, open onesend.click, choose files or type text, and press **Send**. A session is created on the spot, with a code like `1234 5678`.
2. On the receiving device, open onesend.click, go to **Receive**, type the code and press **Receive**. On a phone you can scan the QR code under **Invite a device** instead.
3. The files show up on both devices. The receiver can download right away, even while the sender is still uploading. Photos, PDFs, videos and sound open right in the page with **View**, with nothing to download.

A session is a temporary place for files: it deletes itself when its time is up, after 3 hours for a free session. Whoever created it can delete it at any time.

## How your files are protected

- **Encrypted in your browser.** Files are cut into 8 MiB chunks, compressed when that helps, and sealed with AES-256-GCM before they leave your device. Storage only ever holds encrypted data.
- **End-to-end with a password.** The session key is derived from the password on your device (Argon2id). The server never learns the password and cannot read the files, their names or the text.
- **End-to-end with a link.** The key travels after the `#` in the session's link, a part of an address browsers never send to a server. Only someone with the link or its QR code can enter, the code alone opens nothing, and the server cannot read the files, their names or the text.
- **Quick, the default: the 8-digit code is enough.** The server then keeps the secret that unlocks the session for anyone with the code, so the server can open it too. For anything sensitive, choose a password or end to end under **Options** before sending.
- **Deleted when the session ends.** Files, keys and the list of devices are deleted from the server. Files that another device already downloaded stay on that device.

What is stored, and for how long, is set out in full in the [Privacy Policy](/en/policy/privacy).

## Same Wi-Fi, straight across

When the devices of a session have its page open on the same network, they connect to each other directly over WebRTC, using local addresses only. The receiver takes a file straight from the sender at the speed of your local network, without the detour through the server. There is nothing to switch on. The file is still stored on the server as usual, so a device on another network can get it too.

## Free, and Plus

The free plan covers most everyday sending:

- up to 2 GB in a session;
- a session deletes itself after 3 hours;
- up to 20 GB of files a day from one network.

Downloads are not limited.

To send more or keep files longer there is **Plus**: a key for up to 3 of your devices, with the days (1 to 30) and the space (100 GB to 2 TB) you choose, at a price that follows the choice, paid by Vietnamese bank transfer (VietQR). Sessions created with the key keep their files until the key ends. Receivers need no key.

## Who makes onesend

onesend is open-source software, built and run by one person. The core works and is tested, and it has had an internal security review, but no independent audit yet. Until it has one, do not rely on onesend for anything truly sensitive.

Feedback, bug reports and questions: [contact@onesend.click](mailto:contact@onesend.click).

## Guides

- [Send files from phone to PC](/en/send-files-from-phone-to-pc) without a cable
- [Send large files](/en/send-large-files) when email and chat apps refuse them
- [Share files between iPhone and Android](/en/share-files-between-iphone-and-android), which AirDrop cannot do
- [Send text from phone to PC](/en/send-text-from-phone-to-pc): links, notes, passwords

## Frequently asked questions

### Is onesend free?

Yes. A free session holds up to 2 GB and deletes itself after 3 hours. Plus is optional, for those who need to send more or keep files longer.

### Do I need an account or an app?

No. onesend runs in the browser on phones and computers, such as Chrome, Safari, Edge or Firefox. There is no account and nothing to sign in to.

### Can the server read my files?

Not in a session with a password or end to end: files and text are end-to-end encrypted, and only devices that know the password, or have the link, can decrypt them. In a quick session the 8-digit code alone opens it, so the server can open it too.

### How long are files kept?

A free session deletes itself after 3 hours. A session created with a Plus key keeps its files until the key ends. Whoever created a session can delete it sooner at any time.

### Can someone guess my 8-digit code?

There are 100 million possible codes, and the server limits how many wrong attempts one network can make. To be sure, choose a password or end to end: the code alone is then not enough to get in.
