# Contributing

Thank you for helping. Report bugs and ideas as issues. Report security problems privately, as [SECURITY.md](SECURITY.md) says, never in a public issue.

## A pull request

- Run `npm run ci` first, and `npm run ci -- --e2e` when you change what the browser does. A pull request runs `npm run ci` again; the browser tests run only on your machine.
- Keep to the layout that `scripts/check-structure.mjs` checks and to the style that ESLint and Prettier check.
- Write code and comments in English.

Only the maintainer merges into `main`, and every merge into `main` is deployed to onesend.click.

## The licence of a contribution

onesend is offered under the [PolyForm Noncommercial License 1.0.0](LICENSE) and, to businesses, under commercial licences ([LICENSING.md](LICENSING.md)). So that both stay possible, by submitting a contribution you:

1. confirm that you wrote it, or otherwise have the right to submit it under these terms;
2. license it to everyone under the PolyForm Noncommercial License 1.0.0, as the rest of onesend;
3. grant nvtuehcmus, the licensor, a perpetual, worldwide, non-exclusive, royalty-free and irrevocable licence to use, copy, change, distribute and sublicense it, commercial licences included, and the same licence under any patent claims of yours that it practises.

You keep the copyright in your contribution. If you cannot agree to these terms, open an issue instead of a pull request.
