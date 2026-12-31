# Changelog

## 3.2.0
- Prefer pinned Trystero 0.27.0 (Nostr) for cross-device chat and signed contact presence.
- Keep PeerJS compatibility fallback and same-browser temporary channels.
- Preserve ECDSA identity verification, consent, recovery, native binary transfers, TURN configuration and relay file budgets.
- Bundle Trystero locally; update offline shell and add transport regression tests.
- Reuse short-lived discovery rooms; only explicitly selected contacts open new chats. Existing sessions reconnect only after authenticated online presence of the original peer.
- Subtle CRT phosphor transitions for controls, messages, panels, and activity indicators, with reduced-motion support.

## 3.1.0 (development)
- Mobile-only collapsible Connection heading; active messages and transfers continue when minimized.
- Private, in-memory Metered TURN configuration for testing; direct ICE preferred.
- Shared 20 MB cumulative file budget for relayed or unverified routes; reservations survive automatic reconnection. Direct-only connections retain 200 MB per file.
- Bounded automatic recovery of previously accepted sessions with fresh transport-bound HMAC proofs and permanent identity re-verification.
- Independent signaling retry, heartbeat detection, explicit disconnect and cancel.
- Opt-in private notifications for incoming requests, messages, incoming file offers, completed file transfers and successful reconnections while open.
- Reconnecting status and immediate recovery on failed ICE; suppress duplicate file progress alerts.

## 3.0.0
- Modular HTML, styles, JavaScript, vendor libraries and assets; offline shell service worker.
- Dedicated negotiated WebRTC file channel, raw binary chunks, batched acknowledgements, adaptive bounded flow control and throttled progress.
- Legacy clients retain the previous protocol.

## 2.1.0
- Consent-based 200 MB peer-to-peer file transfers, with chunked sending, progress, cancellation and explicit downloads.
- Paperclip inside message input; incoming file consent above the composer and progress below Peer RTT (in the message channel on mobile).
- Temporary Disconnect fills the connection row while linked; permanent ID has a Copy button, visible truncation, and a full-width My QR action on desktop.
- Permanent public-key copying falls back to selection copying and offers a manual copy dialog if clipboard access is blocked.

## 2.0.0
- Temporary and permanent QR identity modes.
- Non-extractable browser-local P-256 signing keys.
- Contact links, saved contact names, and one-click connection attempts.
- Mutual identity proofs bound to WebRTC DTLS fingerprints.
- Contacts below Network on desktop and mobile; both sections collapsible.
- External QR contact links, explicit contact import consent, and public-code copying.
- Save verified incoming contacts before accepting; incoming messages show the saved name or peer code.
- Signed presence probes on contact expansion, refreshed every 30 seconds while expanded; no database or chat request required.
- Git feature branch, release workflow and regression tests.

## Previous stable
- Temporary PeerJS connection codes, one-to-one chat, CRT terminal styling,
  mobile diagnostics and installable web app manifest.
