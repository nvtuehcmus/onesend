# Security Policy

onesend is end-to-end encrypted file sharing. A flaw here can expose people's files, so reports are welcome and are handled first.

## Reporting a vulnerability

Please report privately, not in a public issue: open [a private report on GitHub](https://github.com/nvtuehcmus/onesend/security/advisories/new) (the repository's Security tab, "Report a vulnerability"). Only you and the maintainer see it.

Include what you found, how to reproduce it, and what an attacker could do with it. You will get an answer within three working days. Please give us a reasonable time to fix the problem before you publish it.

## What is in scope

- The protocol: key derivation, chunk sealing, sealed metadata, key slots (`apps/server/src/shared/protocol`, described in `docs/PROTOCOL.md`).
- The API and the session object: access control, limits, lockout, deletion (`apps/server`).
- The web app: anything that leaks a key, a password, a link secret or plaintext, or that lets one session reach another (`apps/ui`).
- The claims in `docs/THREAT-MODEL.md`. If the software does not do what that document says, that is a finding.

## What is out of scope

- Attacks that need control of the victim's device or browser.
- Denial of service by sheer volume.
- A dishonest operator serving modified JavaScript: this is a known limit of every web application that encrypts in the browser, and it is discussed in the threat model.
- Reports from automated scanners without a demonstrated impact.

## Supported versions

Only the latest release is supported.
