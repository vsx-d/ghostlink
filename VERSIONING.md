# GHOSTLINK version control
Use GitHub as the canonical history. Keep GitHub Pages on `main` (root).
Do not merge feature code until the tests and manual browser checks pass.

| Branch | Purpose |
| --- | --- |
| main | Stable public release |
| feature/crypto-contacts | v2.0 candidate: persistent identities and contacts |
| persistent-custom-codes | Previous experiment (not part of v2) |

## Release flow
1. From an up-to-date `main`, create `feature/<name>`.
2. Commit coherent changes with descriptive messages.
3. Run `node --test tests/identity.test.cjs` and `node --check app.js`.
4. For end-to-end testing install Playwright, aiohttp and Chromium: `pip install playwright aiohttp; playwright install chromium`. Run `python tests/browser_test.py` (optionally set CHROMIUM_PATH).
5. Test two actual devices on different networks with the public PeerJS service,
   including reload, offline recipient, QR scan, and impersonation rejection.
6. Open a pull request, review, and merge into main only when ready.
7. Tag the reviewed release: `git tag -a v2.0.0 -m "GHOSTLINK 2.0"; git push origin v2.0.0`.
   Do not tag a candidate as stable.
8. To roll back, revert the merge commit on main via a new PR; do not force-push.

The new protocol is versioned independently (`GHOSTLINK-auth-v1`), so any
changes to its wire format must update that version deliberately.
