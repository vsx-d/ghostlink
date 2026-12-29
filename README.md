# GHOSTLINK

A two-person browser chat with a retro terminal interface, animated CRT grain, and live connection diagnostics. GHOSTLINK uses PeerJS and WebRTC for connections between devices.

## Preview

![GHOSTLINK desktop interface](screenshot.webp)

## Features

- Two-person text chat with connection codes and an incoming request prompt
- CRT-inspired grain, flicker, scanlines, and phosphor glow
- Server status, connection route, and round-trip latency
- Responsive layouts for desktop, tablets, and phones
- No persistent chat history in the app

## Identity modes

- **Temporary:** Share a short code for the current session; reloading creates a new code.
- **Permanent QR:** Select Permanent QR, then My QR. Another person scans the QR with their phone camera or copies the contact link, enters a name and saves it. Select a saved contact to connect; both browsers need to be online in Permanent QR mode. Accept incoming requests before chatting.
- The permanent identity uses a non-extractable ECDSA P-256 private key in IndexedDB; only the public key is shared. Contacts and mode preference are stored in localStorage. Deleting site data can erase the identity and contacts.
- Permanent connections verify possession of the expected private key and bind proofs to WebRTC DTLS fingerprints. This protocol is experimental and not independently audited. No offline messaging or guaranteed signaling ID reservation is provided.

## Start chatting

1. Open GHOSTLINK in a browser on both devices.
2. Share one person's local code privately with the other person.
3. Enter that code in **Remote code** and select **Connect**.
4. Accept the incoming request on the other device and start chatting.

The temporary code changes when the page is refreshed. The permanent identity is retained in browser storage. Refreshing also clears the displayed messages.

## Run locally

Save the project HTML as `index.html` and serve it from a local web server. For example, with Python installed, run this command in the folder containing `index.html`:

```bash
python -m http.server 8000
```

Open `http://localhost:8000` in your browser. An internet connection is needed for the public signaling service when connecting across devices.

## Deploy on GitHub Pages

1. Add `index.html` to the root of a GitHub repository.
2. In **Settings > Pages**, choose **Deploy from a branch**.
3. Select `main` and `/ (root)`, then save.
4. Open the published URL shown in the Pages settings.

## Privacy and limitations

WebRTC data channels encrypt traffic in transit. Connection codes are short and do not verify a person's identity. Accept requests only from people you expect and avoid sharing sensitive information. Peers may be able to discover each other's network-facing IP addresses. Same-browser sessions use a local browser channel.

The app depends on a public PeerJS signaling service for connections across devices. Some networks may prevent a connection, and cross-network reliability has not been verified. GHOSTLINK is a prototype and has not undergone a comprehensive security audit.

## Development and releases

See [VERSIONING.md](VERSIONING.md) and [CHANGELOG.md](CHANGELOG.md). This branch is an unreleased candidate; the existing `main` remains the stable Pages deployment.

Run `node --test tests/identity.test.cjs` for cryptographic and QR tests. Browser integration tests require Playwright, aiohttp and Chromium.

## Built with

HTML, CSS, JavaScript, PeerJS, WebRTC, and the Canvas API.
