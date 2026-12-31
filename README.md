# GHOSTLINK

A two-person browser chat and peer-to-peer file sharing app with a retro terminal interface, animated CRT grain, subtle phosphor interface motion, and live connection diagnostics. GHOSTLINK prefers Trystero 0.27.0 with Nostr relay discovery and uses PeerJS as a compatibility fallback. Both transports establish WebRTC data channels.

## Preview

![GHOSTLINK desktop interface](screenshot.webp)

## Features

- Two-person text chat with connection codes and an incoming request prompt
- CRT-inspired grain, flicker, scanlines, and phosphor glow
- Server status, connection route, and round-trip latency
- Trystero-first discovery for temporary codes, permanent contacts, signed presence and session recovery
- Responsive layouts for desktop, tablets, and phones
- Raw binary file transfers up to 200 MB per file, after explicit acceptance
- Dedicated WebRTC file channel with batched acknowledgements; legacy protocol negotiated with old clients
- Installable app and offline interface shell (peer communication still requires connectivity)
- No persistent chat history in the app

## Identity modes

- **Temporary:** Share a short code for the current session; reloading creates a new code.
- **Permanent QR:** Select Permanent, then My QR. Another person scans the QR with their phone camera or copies the contact link, enters a name and saves it. Select a saved contact to connect; both browsers need to be online in Permanent mode. Accept incoming requests before chatting.
- The permanent identity uses a non-extractable ECDSA P-256 private key in IndexedDB; only the public key is shared. Contacts and mode preference are stored in localStorage. Deleting site data can erase the identity and contacts.
- Permanent connections verify possession of the expected private key and bind proofs to WebRTC DTLS fingerprints. This protocol is experimental and not independently audited. No offline messaging or guaranteed signaling ID reservation is provided.

## Start chatting

On mobile, tap the Connection heading to collapse or expand its controls without interrupting your active chat. The desktop panel remains expanded.

1. Open GHOSTLINK in a browser on both devices.
2. Share one person's local code privately with the other person.
3. Enter that code in **Remote code** and select **Connect**.
4. Accept the incoming request on the other device and start chatting.

The temporary code changes when the page is refreshed. The permanent identity is retained in browser storage. Refreshing also clears the displayed messages.

## TURN testing (dev)
In both dev browsers, open Help → TURN setup (dev). Enter your Metered TURN username and password (not the account API secret), select your credential's region, and apply. The page registers again using the same mode; wait for Server Online. The credentials live only in page memory and are cleared on reload or by Clear. Never commit credentials to this repository.

The selected WebRTC route is shown in Network. Direct and local routes allow up to 200 MB per file; a relayed or unverified route uses a combined 20 MB (decimal) file budget across both directions, with no file-count limit. A file's full declared size is reserved when accepted, including cancelled transfers. Declined offers do not consume the budget. The budget is retained during automatic session recovery, and once a relay has been used the session remains restricted. Earlier accepted files in that same session count toward the budget if the route later becomes relayed or unknown. A new manually established chat starts a new session. These client-side limits do not enforce a provider-wide quota or protect against credential abuse. Use the dev setup only for controlled testing.

## Run locally

Clone or download the complete project and serve its root from a local web server. For example, with Python installed, run this command in the folder containing `index.html`:

```bash
python -m http.server 8000
```

Open `http://localhost:8000` in your browser. An internet connection is needed for public signaling when connecting across devices. The static distribution includes a pinned Trystero bundle; no Node.js or build step is needed to serve it.

## Deploy on GitHub Pages

1. Keep the complete static directory tree in the repository root.
2. In **Settings > Pages**, choose **Deploy from a branch**.
3. Select `main` and `/ (root)`, then save.
4. Open the published URL shown in the Pages settings.

## Privacy and limitations

WebRTC data channels encrypt traffic in transit. Connection codes are short and do not verify a person's identity. Accept requests only from people you expect and avoid sharing sensitive information. Peers may be able to discover each other's network-facing IP addresses. Same-browser sessions use a local browser channel.

### Signaling and route selection (v3.2 development)

- First attempt: Trystero joins a destination-specific rendezvous room using three public Nostr relays. DAAK's targeted discovery handshake reuses an idle outgoing room for up to five seconds and bounds the room pool. Only a manually requested chat or interrupted session opens a logical chat channel. The room is an internal discovery detail, not a group chat. Relay discovery and the temporary code do not authenticate a person; permanent contacts still require GHOSTLINK's signed DTLS-bound identity proofs before consent.
- If discovery has not selected a remote host after 8 seconds (4 seconds for presence, 5 for recovery), the caller attempts PeerJS if it is available. No fallback is launched after a Trystero host is selected, avoiding duplicate consent requests. Existing PeerJS clients can still reach the registered fallback route. Same-browser temporary chat retains its local channel.
- The configured ICE servers, direct-vs-relayed route detection and 20 MB cumulative relay budget apply to both transports. Nostr relays exchange signaling, not chat messages or files; TURN may still be necessary when direct WebRTC is blocked.
- Public relays and peers can observe network metadata, including public-facing IP addresses. Destination rooms are not secret or an access-control mechanism. Presence probes may remain Unknown if a route cannot be verified. A relay connection alone does not guarantee that the peer is reachable.
- No offline delivery or independent security audit. Public relay availability and NAT/firewall conditions can still prevent connectivity.

## Development and releases

See [VERSIONING.md](VERSIONING.md) and [CHANGELOG.md](CHANGELOG.md). This branch is an unreleased candidate; the existing `main` remains the stable Pages deployment.

Run `npm test` for protocol, cryptographic, transport and QR tests. Rebuild the vendored Trystero library with `npm ci && npm run build:vendor`. Run `python -u tests/trystero_browser.py` for real Trystero/WebRTC integration with a test-local Nostr relay. The binary test reports a simulated in-memory throughput benchmark; browser integration tests also report WebRTC throughput. Browser integration tests require Playwright, aiohttp and Chromium.

## Source layout

- `css/`: base, CRT, layout and responsive rules.
- `js/`: application shell, connection, identity, contact and presence, messaging, telemetry, binary transfer, compatibility protocol, and native transport.
- `assets/`: fonts and application artwork; `vendor/`: bundled Trystero, PeerJS and QR encoder; license notices accompany the libraries.
- `sw.js`: offline shell only; never stores messages or transferred files.

The v3 file protocol opens a second ordered data channel on the existing authenticated WebRTC connection. It uses raw ArrayBuffer chunks with a small frame header, cumulative ACKs and bounded native buffering. File receipts remain in memory until downloaded or dismissed. Both peers must be online; a 200 MB receive can require significant memory on low-end mobile devices. There is no guaranteed transfer speed or resume support.

## Built with

HTML, CSS, JavaScript, Trystero (Nostr), PeerJS, WebRTC, and the Canvas API.

### CRT motion

The terminal uses short phosphor-style panel, message, and dialog reveals, responsive control transitions, and activity-driven connection and file-progress indicators. There are no added rapid flashes, artificial telemetry, or delayed controls. System reduced-motion preferences disable the animated effects and transitions.

### Session-only recovery and notifications

Contacts are never automatically connected, even when they are online. Open the Contacts dropdown manually to run quiet signed status checks; they share the modern Nostr inbox and do not create chats or show consent dialogs. The desktop list still appears expanded initially; close and reopen it to trigger a check. Checks pause when the page is hidden. Clicking Connect is required for a new chat.

An unexpected interruption of an accepted session enables recovery for at most two minutes. Only the original caller retries; both peers may join one private, password-protected rendezvous derived from the in-memory session secret. A fresh, mutual HMAC proof bound to the probe's DTLS fingerprints must establish that the other browser still holds the interrupted session before the caller opens a recovery chat. The recovered link repeats session authentication and, for permanent IDs, identity verification. No saved-contact warm rooms, offline chat retries, or automatic contact sessions are created. If the other peer is unavailable, only bounded silent discovery checks are attempted; the actual chat dial waits for proof. Cancel, explicit disconnect, decline, and page reload do not authorize recovery. Both clients need the updated recovery protocol for network automatic recovery; manual PeerJS calls remain compatible. Chat stays in the current tabs; interrupted files must be restarted. Signaling is repaired independently with backoff.

Enable private desktop/mobile alerts under the **?** help button. Background incoming messages, connection requests, file offers, completed transfers and successful reconnections produce generic notifications without names, message text or file names. Repeated file progress updates do not generate additional alerts. Requires a supported secure browser and permission. The terminal must remain open and able to run; there is no push service, offline delivery or reliable notification when the browser suspends/closes the app.
