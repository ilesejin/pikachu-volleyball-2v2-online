# Pikachu Volleyball 2v2 Online

[한국어](README.ko.md) · [Firebase and deployment setup](ONLINE_SETUP.md)

The current offline 2v2 game, playable through WebRTC rooms. Choose four browsers with one player each, or two browsers with two local players each. English, Korean, and Traditional Chinese pages are included.

By default, every browser runs the preserved offline physics and AI in deterministic lockstep. Four-browser rooms default to a full mesh: six WebRTC connections, with each browser sending its own numbered inputs directly to the other three. Active browsers and the host coordinator wait for every active participant’s inputs before simulating the frame with the same seeded randomness. The host can select a three-connection star instead, collecting inputs and relaying complete frames. A host-controlled setting also supports host-only physics, where guests send controls and display snapshots without simulating. Local-pair matches use one connection between their two browsers. The connection layout and physics mode are separate settings; host-only physics uses the host links even when mesh links are present. Firebase Anonymous Authentication identifies participants, and Firestore handles only room discovery and temporary guest-to-host signaling. The host manages lobby state over WebRTC and relays guest-to-guest mesh signaling over its existing connections. Gameplay inputs and snapshots do not pass through Firestore. Neither layout needs a dedicated game server.

Protocol v5 reduces Firestore usage: lobby changes do not write documents, Quick Match waiting does not poll Firestore, and successful connection setup deletes its temporary signaling. Starting removes the join entry; returning to the lobby recreates the same room code. Deploy the updated rules and Quick Match backend before the frontend; see [upgrade steps](ONLINE_SETUP.md#signaling-only-update-protocol-v5). The v4 Firestore lobby is retired: `/rooms` access is denied and `/v1/match` returns HTTP 410 with a reload message. Older clients must reload and create or join a new room.

## Active room counts

The entry page shows **All active rooms**, **Public waiting**, and **Public playing**. All active rooms includes public/private lobbies and matches, including a lobby with only its host. Public waiting includes full lobbies; it is not a count of joinable rooms. Guests and AI players do not create additional rooms. Private room codes, names, rosters and individual room records are never returned by the statistics API.

Counts refresh every 60 seconds while the entry page is visible. Private/playing hosts report every 30 seconds; public waiting rooms reuse their existing matchmaking publications instead of sending an additional periodic statistics request. Reports expire after 90 seconds. Visibility/status changes and host changes trigger immediate reports. Counts are approximate and include recently reporting, updated clients. Unreachable or invalid responses show **Unavailable**, not zero. Server restarts temporarily clear the totals until hosts report again.

Deploy the updated Quick Match server **before** this website. Both statistics endpoints use the configured `quickMatchServerURL`; no Firestore rules or Firebase configuration changes are needed, and the feature makes no Firestore reads or writes. Existing public-lobby matchmaking advertisements retain their two-second refresh and 15-second expiry. Run `npm run test:rooms` for muted, local browser tests against the sibling server (`PIKA_QUICK_MATCH_SERVER` may select another checkout); no production Firebase is used.

## Playing

1. Configure your new Firebase project using [ONLINE_SETUP.md](ONLINE_SETUP.md), install dependencies, then run `npm start`.
2. Open `/en/` or `/ko/`, enter player names and choose the browser arrangement. Choose **With your friends → create room**, or use **Quick Match**.
3. Share the invitation link. Guests join the lobby without selecting a position.
4. Each browser selects an empty slot (solo) or an entire team (pairs) in the lobby. Selection can be cancelled or switched to another empty position. The host can press **Randomize positions** to reassign everyone in the lobby: solo players shuffle across P1–P4; local pairs take either P1+P2 or P3+P4 while keeping their local player order. Names and connections are preserved; remaining seats stay open for AI.
5. The host starts from **Game → Start / restart** once every joined human is assigned and connected. Remaining empty positions may use AI.

The host controls start/restart, pause, return to lobby, court width, serve mode, synchronization mode, game speed, and winning score. The interface uses the original P2P page, menu bar, Options submenus, theme switch, and chat bar. In the lobby, match options apply on the next start. During a match, the host confirms shared option changes in the original-style dialog. Speed and Practice mode apply immediately while preserving scores, serving rotation, the current rally and pause state. Changes to court width, serve mode, winning score or synchronization restart the match. In solo-browser rooms, departing guests are replaced with AI while at least two participants remain. If everyone else leaves during a match, the match stops and the final participant returns to the lobby. If the last opponent was the host, the remaining player becomes host under the same room code, keeping their name, slot and settings. Solo rooms automatically transfer hosting to the designated backup when the host leaves or disconnects, including with three or four people and in the lobby. Solo-browser matches require at least two connected human participants to start, including after host promotion. Duo matches require two connected clients. If either duo leaves or disconnects during a match, the match ends and the remaining duo returns to the lobby. If the departing duo was the host, the remaining duo becomes host under the same room code, preserving its names, team and settings. This is lobby takeover, not migration of an ongoing match. Solo rooms also admit spectators during a match; duo rooms admit new participants only in the lobby.

The default court width is 340 per side. Fixed starting positions run P1–P2–P3–P4 from left to right; P4 serves first on the right. Teammates pass through one another. Computers use front/back midpoint zones determined by their round-start positions. The shared 2v2 AI forecasts attacks with the real collision rules, avoids net/own-side failures when a safe shot exists, and aims away from both defenders. Unsafe low smashes fall back to upward returns; original movement and collision helpers remain unchanged.

Serve choices:

1. Ball at the back; teammates alternate positions.
2. Fixed player positions; ball alternates above teammates (default).
3. Fixed player positions and ball above the back player.

## Controls

By default, one local player can use both arrows/Enter and R/D/F/G/V/Z (jump/left/down+toward-net/right/down/hit). Both key sets work simultaneously for the same player. For two local players, the first uses R/D/F/G/V/Z (jump/left/down+toward-net/right/down/hit), and the second uses arrows and Enter. The local controls panel can instead use the original slot-specific bindings:

| Slot | Jump | Left | Down      | Right | Hit   | Down-right   |
| ---- | ---- | ---- | --------- | ----- | ----- | ------------ |
| P1   | W    | A    | X         | D     | Z     | S            |
| P2   | Y    | G    | B         | J     | V     | H            |
| P3   | P    | L    | Semicolon | Quote | Comma | Down + Right |
| P4   | Up   | Left | Down      | Right | Enter | Down + Right |

Use the physical punctuation keys without Shift.

Lockstep inputs use host-aligned deadlines after a short readiness and clock-probe handshake. Each browser measures the existing peer links; the shared input lead adapts to those round-trip times and stays within the three-frame maximum. This prevents an earlier sampler from building a persistently deeper queue, including after a missed timer deadline. Pause/resume and live speed changes establish a fresh common cadence without restarting the rally. Clock/control messages use WebRTC only and are omitted from replay files; the physics and replay format remain unchanged. Network jitter, asymmetric routes, and browser throttling can still cause delays.

Room creation shows a centered progress screen until the lobby is ready. Room joins show a centered connecting screen during lookup and the WebRTC handshake, including Quick Match joins. It closes on success or failure. Successful invitation-link and room-code copies briefly show a green animated checkmark without resizing the buttons, which match the invitation field height; failed copies retain manual text selection. These animations respect reduced-motion preferences.

## Chat and in-game options

Press **Space** or click **Chat** to type a room-wide message. Press **Enter** to send, **Escape** to close, or **Disable chat** to suppress chat on this browser. All connected browsers receive messages in both the lobby and during play. In local pairs, each player has an editable name. Choose which local player speaks using **Chat as**. Names can be edited by their own browser in the lobby and follow local player order when switching teams. Messages use reliable WebRTC through the host; they are not stored in Firestore. The browser keeps the latest 100 messages while the room is open and displays temporary messages over the court. Solo-browser rooms split the court into four equal horizontal chat areas in P1–P2–P3–P4 order. Each assigned player’s message appears at a random position within their own quarter, with responsive wrapping and sizing to keep the bubble inside its area. The full message remains available in the chat log. Local pairs keep the original random side-based placement; unassigned players remain centered. Each message replaces that player’s previous message and uses a speech bubble only in menus/dialogs. The host sends the chosen coordinates so every browser sees the same placement; this randomness never uses the physics RNG.

**Options** restores Graphic (sharp/soft), BGM (on/off), SFX (stereo/mono/off), Speed, Winning score, and Practice mode submenus, plus Reset to defaults. Court / serve opens a matching dialog for width, serving rules, connection layout (six-link mesh by default or three-link star for four browsers), and physics synchronization: **All browsers (lockstep)** (default) or **Host only (snapshots)**. Switching synchronization during play requires confirmation and restarts the same lineup. Match options are host-only; graphics, sound, theme, and controls are local to each browser. During a match, shared option changes ask for confirmation. Speed and Practice mode keep the current match. Court/serve/score/physics changes restart the same lineup; connection-layout changes return everyone to the lobby. Mesh pauses, live changes and AI takeover use a host checkpoint containing complete simulation state and RNG state. This can make a small position correction; normal frame inputs are still exchanged directly. Star mode uses ordered frame-boundary controls. **Game** contains start/restart, pause/resume, and return to lobby; **Exit** leaves the room. Escape hides/shows the menu bar when no dialog is open. Practice mode uses the existing offline behavior: scoreboards are hidden and winning-score termination is disabled. Reset restores options while keeping player names and slot assignments.

## Replays

Both websites' replay viewers now open online and offline recordings, including earlier offline files and original P2P files. New offline files use the same room replay container/checksum with visual events; they omit room identity, player names, chat and IPs. Online recordings retain their existing format, engine checks, names, chat and costumes. Visual recordings require no physics simulation or engine-version match. The offline website includes a standalone copy of this viewer with no Firebase or room connections.

Use **Save replay** to download a `.txt` file (the original P2P extension; existing `.pvreplay` files are still supported) containing the whole current room session, including rematches and restarts. Saving does not reset the recording. **Auto-save on leaving** is enabled by default and its saved preference survives reopening the site; browser-close downloads are best effort. The last recording remains manually savable after disconnection until joining/creating another room.

Downloads use the original P2P FileSaver path without a site-provided save dialog. Browser-level download-location prompts still follow the browser settings. The viewer link is in the introduction and replay instructions, as in the original P2P page. The auto-save checkbox is in the pre-game Options section, and Save replay is beside Options above the court.

The host records the authoritative simulation. A guest can obtain that full recording with Save while the host is paused, finished, or in the lobby. The download uses a separate, buffered WebRTC data channel and stops if play resumes. During play or after losing the host, Save exports the guest's available local recording instead, clearly marked **partial**. Lockstep guests retain their local simulation; host-only guests retain received visual states. Joining late cannot recover earlier frames without the host copy. Guest auto-save uses the local recording.

The viewer uses four original-style arrow/Enter keypads with pressed-key highlighting and preserves the original controls: file selection/drag-and-drop, play/pause, seeking, 5 FPS / half / normal / double speed, custom FPS, input display, chat/name toggles, graphics and audio. English, Korean and Traditional Chinese are at `/en/replay/`, `/ko/replay/`, and `/zh/replay/`. The `/replay/` shortcut redirects to the English viewer. Slashless language URLs are normalized so relative viewer links resolve correctly; restart `npm start` after webpack configuration changes. Existing original P2P `.txt` replays keep their original 1v1 playback path, including their original IP-display option. New recordings contain no IP addresses.

2v2 playback records actual consumed inputs and random draws, settings, human/AI roles, chat positions, and state checkpoints every 150 simulated steps or at control/match boundaries. Seeking restores a nearby checkpoint and simulates the remaining inputs without sound. Lobby waits, network stalls, and real-time pauses are omitted from playback duration; their ordered settings/roster events remain in the file. Chat bubbles use recorded coordinates and assigned areas; older recordings without area metadata retain their original placement. Bubbles follow the live five-second fade in replay time, freeze while paused, and replace the previous message from the same local player. Seeking restores the same visible messages and fade progress as continuous playback. This does not change the shared physics or RNG outcomes and adds no Firestore operations.

The format includes an engine fingerprint and corruption checksum. A different shared-engine version is rejected rather than silently playing inaccurate physics; retain a matching viewer build for long-term archival. The checksum detects accidental damage, not proof of authorship. The file/transfer limit is 128 MiB. Seeking and replay downloads do not publish files to any server.

Run `npm run test:replay` to build the development viewer and run muted browser checks for exact lockstep/host-only states, intermediate seeking, multiple matches, both player arrangements, guest transfer/fallback, chat placement, auto-save and original 1v1 compatibility. `npm test` also checks the codec and that recording preserves RNG and input behavior.

## Implementation and physics preservation

- `src/resources/js/offline_2v2/`: copied offline game, rendering, audio, and physics.
- `src/resources/js/online_2v2/`: original P2P UI integration, lobby, authenticated Firestore signaling, WebRTC mesh/star connections, validated numbered frame inputs, deterministic lockstep, optional snapshot rendering, and room-wide chat.
- `src/resources/js/main_online_2v2.js`: current entry point.
- `src/resources/js/replay/`: current 2v2 playback and compatible original 1v1 playback; `legacy_chat.js` renders old-file chat without networking or recording.
- `src/resources/js/offline_version_js/`: original engine and helpers retained for 1v1 replay compatibility.
- `firestore.2v2.rules`: rules for the new Firebase project, with no public room listing and per-participant signaling access.

The retired live 1v1 game, regional matchmaking, IP blocking, NAT test, old settings-agreement UI and recorder, and unused iframe notice are removed. Old 1v1 replay files still support their original physics, seeded chat positions, nicknames, and recorded partial-IP display. Only the current 2v2 code performs online matchmaking and signaling. The deny rules for retired `/rooms` remain in place.

The original `physics.js` is unchanged in the copied core. The separate `doubles_physics.js` retains movement, ball collisions, and their existing quirks, adapting court geometry and four-player orchestration. Hits are processed in P1/P2/P3/P4 order with individual collision latches. This can make simultaneous overlapping hits order-dependent; it is intentionally preserved. The ball advances once per simulation step. Neither synchronization mode changes these physics rules. Lockstep uses the existing custom-RNG hook; no physics code is modified.

Lockstep never predicts missing inputs: slow or backgrounded browsers can stall the match until their input arrives or they disconnect. At most three input frames are pipelined; a disconnected guest’s players become AI with a synchronized checkpoint in mesh mode while at least two participants remain. The last participant instead returns to the lobby. Pause/resume discards queued inputs using a new generation number. In host-only mode, guests have no prediction or interpolation: a remote control must reach the host before its result returns in a snapshot. Internet latency and the selected simulation rate determine responsiveness; completion within one frame is not guaranteed. Existing STUN configuration may not connect every network; configure TURN for restrictive networks (see setup).

## Validation

- `npm test`: preservation, 2v2 behavior, lobby ownership, input validation, lockstep ordering/stalls/pause/disconnects, and snapshot tests.
- `npx webpack --config webpack.dev.js` then `npm run test:browser`: local real-WebRTC tests with four isolated browsers and two-browser local pairs. Requires Chrome and Node 22; optionally set `PIKA_CHROME` to its executable. Uses a local signaling fixture, not a live Firebase project.
- Firebase emulator tests and production/deployment steps are in [ONLINE_SETUP.md](ONLINE_SETUP.md).
- `npm run build`: production output in `dist/`. Building does not publish it.

## Credits

Original Windows game (1997): SACHI SOFT / SAWAYAKAN Programmers and Satoshi Takenouchi. JavaScript reverse engineering and original web/P2P implementation: [Kyutae Lee (gorisanson)](https://github.com/gorisanson/pikachu-volleyball), [original P2P project](https://github.com/gorisanson/pikachu-volleyball-p2p-online). This repository extends the offline 2v2 adaptation.

## Quick Match server

The sibling `pikachu-volleyball-2v2-online-quick-match-server-main` project now supports the new 2v2 lobby. Configure it with the same new Firebase project, then set `quickMatchServerURL` in `src/resources/js/online_2v2/quick_match_config.js` to its HTTPS origin. Quick Match is disabled while that URL is empty. No service-account JSON or Admin credentials are required; token verification uses Google's public keys. See the server README for project configuration, CORS, local running, and deployment.

Choose an arrangement, then press **Quick Match**. All countries share one queue per arrangement; no IP or country restrictions apply. The first browser creates and advertises a room; later searches reserve browser capacity in that lobby. Everyone arrives unassigned and chooses a free slot or whole team there. Empty positions always use AI. The host can start once at least two people are connected, everyone has a slot or Spectator role, and at least one person controls a Pikachu; duo matches require two connected duo clients. Solo searches can enable **Allow spectating**: they prefer public lobbies, then public ongoing matches with capacity, then create a room. Joining during play always assigns Spectator; the default unchecked search still finds lobbies only. Quick Match rooms default to public; friend rooms default to private. The host can change **Room visibility** in the lobby or Options menu without restarting. Public lobbies are advertised automatically, including public friend rooms and promoted hosts. Every match returns everyone to the same lobby after its game-over animation, preserving room visibility. Public rooms become discoverable again; private rooms stay private. Public playing solo rooms are discoverable only by searches that allow spectating; private rooms remain invitation-only. Invitation rooms continue to work without this server. Deploy the updated Quick Match server before this frontend so legacy region values also use the shared queue.

## Updating an existing deployment

The current protocol is `pikavolley-2v2-v5`. Publish the updated `firestore.2v2.rules`, deploy the Quick Match server, then deploy the frontend. Previous clients must reload and create or join fresh rooms. No live Firebase rules or server changes are published by the build or tests.

Separate tabs/windows in the same browser profile can join independently. Authentication uses a private in-memory anonymous session per page; reloading leaves the match and creates a new participant session. The duplicate-entry check only prevents joining twice from the same tab.

## Connection layout

For four solo browsers, the host selects **Full mesh · 6 connections** (default) or **Through host · 3 connections** in Options → Court / serve. With fewer browsers, only the necessary links are created; AI has no connection. Pair matches always need one link. All required links must be ready before starting. Changing layout during a match returns everyone to the lobby, preserving names and slots, and rebuilds connections after all browsers acknowledge the transition.

If a guest-to-guest link fails while both browsers still reach the host, everyone returns to the lobby; neither player is removed. The host can press **Retry connections** or select the three-link layout. An actual guest departure still replaces its players with AI. Solo host departure starts automatic migration. Signaling documents include both endpoints and a network revision, so obsolete offers and ICE candidates cannot be used after a layout change.

## Keeping the offline engine synchronized

The sibling `../pikachu-volleyball-2v2` project is the source of truth for the shared engine. Online `npm start`, `npm run build` (including deploy), and `npm test` synchronize it automatically. The development server also watches the offline source and rebuilds when it changes. Direct webpack commands use the same synchronization plugin.

`npm run sync:offline` synchronizes immediately. `npm run check:offline` checks without changing files and fails if the copy has drifted. To use another checkout, set `PIKA_OFFLINE_ROOT` to its project directory before running these commands. Shared entry points and their relative imports are copied into `src/resources/js/offline_2v2/`; new imported helper modules are included automatically. Edit shared behavior in the offline project, since edits to the online copy are replaced by the next synchronization. Online entry points, lobby, networking and settings integration remain in their own files.

Commit the synchronized files and `offline-engine.manifest.json` together. If the default sibling checkout is absent, builds verify and use that bundled snapshot, so the online repository can build independently. A missing explicitly configured checkout, incomplete source, or a modified bundled snapshot fails instead of silently using stale code. Hashes ignore checkout line-ending differences. Published games get offline changes after rebuilding and deploying the frontend; they cannot read files from your local offline checkout.

Automated browser tests launch Chrome with audio muted.

During a match, the court, menu, ping indicator and chat input fit inside the visible browser viewport. Room details and page notices return when the lobby opens. Chat history stays open in a bounded sidebar on wide screens; on smaller screens its summary opens an overlay. History, expanded diagnostics and settings dialogs scroll internally without moving the court. The layout also follows visual-viewport changes such as an on-screen keyboard; physics coordinates and renderer resolution stay unchanged. `npm run test:layout` checks muted local WebRTC matches across desktop and phone-sized viewports, solo/pair chat, spectators, settings dialogs, court widths and restoration of lobby scrolling.

Submitting an empty or whitespace-only chat closes the chat input without sending a message. Player position labels hide with the Game start! message by default. Use **Options → Player position labels → Always show** to keep them visible; this preference is saved locally and does not affect other players or restart the match. Clouds travel across the full configured court width.

The active page templates are `src/en/index.html`, `src/ko/index.html`, and `src/zh/index.html`. The build publishes them as `/en/`, `/ko/`, and `/zh/`; the old duplicate templates have been removed. Credits, related-version links, source links, release placeholders, and update-history pages match the offline 2v2 edition.

The default game speed is **Fast (30 FPS)**. Each browser remembers its first nickname using the original P2P `myNickname` localStorage key and its second local-player name using `mySecondNickname`. Names restore after reopening, including names saved in the lobby. Room membership and per-tab identity are not restored.

## Client updates and compatibility

Each build emits `version.json` and embeds the same build ID, protocol, and SHA-256 engine fingerprint in the client. The ID includes the Git revision and a content hash, so uncommitted source changes also produce a different build. The small build label appears below the connection status; its tooltip includes the engine fingerprint.

The client checks the deployed manifest at startup, periodically while visible, when returning to the tab, and before creating/joining rooms or starting/restarting a match. Checks bypass browser caching and use a unique query string. An outdated client shows **Reload to update** and blocks new admission/start; if the manifest cannot be checked, the attempted action fails with a retry message. Existing matches continue. Reloading from a room requires confirmation, leaves the room, and requests a fresh page without deleting saved names/settings.

WebRTC admission requires matching build, protocol and engine metadata, including all human participants before match start. Missing metadata from older v5 clients is rejected in both directions. Compatibility is a client consistency check, not anti-cheat protection. Already-open clients from before this feature cannot gain the check until reloaded. Publish the complete frontend build, including `version.json`, and ask everyone to reload and create/join fresh rooms for this upgrade. No server redeployment or Firestore rule changes are required; these checks add no Firestore operations.

Run the muted version integration checks after a development build with `$env:PIKA_VERSION_ONLY='1'; node tests/browser-online.cjs`. They use local signaling and version fixtures only.

## Ping and connection diagnostics

The lobby opens an original-style black diagnostics panel without a mandatory countdown. During play it collapses to a clickable ping indicator near the game menu. Five initial probes are spaced one second apart; later probes run every two seconds. Each connection retains up to ten RTT samples. The table shows their average and range, Direct/TURN/Unknown route, UDP/TCP when available, and missing/stale measurement status. Names and player positions identify browsers; local pairs share one link.

Four-browser mesh rooms report all six links, using small WebRTC summaries through the host for links this browser cannot measure itself. Star guest-to-guest paths are labelled Via host and are not assigned invented direct RTT values. In host-only physics, unused guest-to-guest links remain visible but do not affect the slowest-required-link indicator. Missing responses are not treated as zero ping or packet-loss percentages. Selected ICE statistics determine route labels; IP addresses are not displayed or shared.

Ping is an application round trip, including channel queues and browser scheduling, not exact keyboard-to-screen delay. A separate observer reports sustained missing-input waits (sampled every 100 ms, excluding pauses and ordinary pacing); star guests can identify waiting for a host frame, not which remote input the host lacks. Background tabs may respond slowly. Diagnostics do not affect physics/RNG, are excluded from replay recordings, and add no Firestore or Quick Match operations.

For muted local WebRTC checks, build development assets, set `$env:PIKA_DIAGNOSTICS_ONLY='1'`, and run `node tests/browser-online.cjs`.

## Handing over the host

In the lobby, the host can click **Make host** beside a connected participant. All participants must be connected. The former host stays in the room; its code, player names/slots, settings, visibility, chat, and authoritative replay history are retained. Star connections are rebuilt around the new host; mesh and duo lobbies also support handoff. Matchmaking advertising follows the new host. Handoff is disabled during a match and while lobby connections are being rebuilt.

Publish the updated `firestore.2v2.rules` before deploying the frontend. The ownership transaction changes only `hostId` on the existing rendezvous document; the previous owner loses write access. If the ownership write is rejected, the handoff is cancelled and the original host remains in control. This feature requires no Quick Match server update beyond the existing public-room support. See [setup](ONLINE_SETUP.md#manual-host-handoff).

## Player costumes

Choose **Costume** on the main page before creating/joining a room or using Quick Match. Local pairs have two independent choices. Choices persist in the browser, and can also be changed in the lobby through the costume controls or by clicking your assigned avatar. Selection is locked during a match. Duplicate costumes are allowed; small permanent P1–P4 color markers below players distinguish them without recoloring their outfits. Position text labels keep their existing visibility preference.

The picker has independent **Skin** (Pikachu/Cyborg Pikachu), **Head** (None/Cap/Headband/Crown/Headphones), **Neck** (None/Scarf/Bow Tie), and **Eyewear** (None/Sunglasses/Round Glasses/Triangular Sunglasses/Star Sunglasses) sections. The cyborg skin replaces the body artwork while preserving the original Pikachu outline in all 28 animation poses; every accessory combination works with either skin. Switching skin preserves head/neck/eyewear choices. Empty AI positions still use Classic for now. Select accessories independently and press **Apply** to wear sunglasses together with a cap or headband and a scarf. Closing without applying discards changes. Earlier single-accessory preferences and replay files remain compatible.

Artwork is saved as editable transparent PNGs in [`src/resources/assets/images/costumes/`](src/resources/assets/images/costumes/README.md). Each sheet is **476 × 262**, cropped to the complete Pikachu frame region. Shared metadata preserves the original atlas coordinates with a **Y offset of 266**, so all 28 frames remain aligned. These PNGs, rather than procedural drawing code, are the artwork source. Each requested outfit’s 28 frames are composed once on first use and cached; unused catalog combinations are not prebuilt; no compositing is added to the gameplay loop. Webpack gives the loaded sheets content-hashed URLs so edited artwork updates on the next build. The shared offline physics and original atlas remain unchanged. Skin IDs are sent with lobby/match metadata, not per-frame inputs; choices add no recurring Firestore writes.

A costume follows its local player when slots change or are randomized. Empty AI slots use Classic; an AI replacing a disconnected participant keeps the existing costume for that match. Host handoff preserves selections. New replays retain their costumes through playback and seeking, including guest snapshot recordings. Older files retain the original colored sprites; unknown cosmetic IDs fall back to Classic. Keep existing catalog IDs stable when adding future designs.


The [cyborg skin PNG and attachment guide](src/resources/assets/images/skins/README.md) explains how to edit or add body skins. The cyborg is a direct pixel edit of the original sprite sheet; its optional artwork helper is in `art/cyborg-skin/`. The separate generated computer artwork is preserved in `art/computer-skin/` for future use and is not loaded by the game. Body skins change rendering only; collision geometry and the shared offline engine are unchanged.


Round Glasses have genuinely transparent lens interiors, so the eyes and skin show through. Triangular Sunglasses use pointed black lenses with silver diagonal reflections, based on the supplied reference. Both use the reviewed eye coordinates for all 28 poses, including stationary glasses during the dizzy-eye loop, and work with both skins, headwear and scarves. Existing appearance IDs and saved choices remain compatible.


The costume preview shows only the current selection; hovering or keyboard focus alone does not preview unselected items. Every category uses the same three-column grid, including Eyewear.


Crown, Headphones, Star Sunglasses, and Bow Tie are independent choices in their existing categories. The headband now follows per-pose forehead paths, including tilted winning/losing poses, and is clipped to the head silhouette with tied ends attached at the back. The [fit/export guide](art/accessories/README.md) documents the editable assets and reviewed attachment data. Existing IDs and replays remain compatible; one item per category gives 150 valid outfits across both skins without prebuilding every outfit at startup.


## Deferred SEO improvements

Saved on 2026-11-22 for later implementation. These are proposed improvements, not completed website changes. The goal is to improve discovery for `피카츄 배구`, especially the more specific `피카츄 배구 2대2` and `피카츄 배구 온라인` queries. No ranking is guaranteed.

First implementation priorities:

- [ ] Improve the Korean title to `피카츄 배구 2대2 온라인 | 친구와 4인 플레이` and use `피카츄 배구 2대2 온라인` as the main heading.
- [ ] Expand the visible introduction near the top. Suggested text: “피카츄 배구를 친구들과 2대2 온라인으로 즐겨보세요. 설치 없이 브라우저에서 4명이 각자 접속하거나, 두 컴퓨터에서 2명씩 팀을 이루어 플레이할 수 있습니다.”
- [ ] Add a short, useful playing guide covering room creation, joining friends, solo/pair matching, controls, and replay saving. Keep the game easy to reach and avoid repeating keywords merely for SEO.
- [ ] Replace the original 1v1 screenshot with an actual 2v2 screenshot and an accurate caption/alternative text.

Follow-up actions:

- [ ] Check that the repository About field and README clearly link to the playable site. Share a helpful demonstration with relevant gaming communities where their rules allow it. Do not buy links or post repetitive promotional comments; preserve existing credits.
- [ ] Once pages are indexed, monitor Search Console queries, impressions, clicks, and average position, then use those observations to refine the content. Repeated indexing requests do not improve rankings.

The multilingual sitemap and Google verification-file deployment are already configured. The sitemap helps discovery; it does not guarantee indexing or higher rankings. Keep this plan separate from any future game, physics, networking, or background changes.

References: [Google SEO Starter Guide](https://developers.google.com/search/docs/fundamentals/seo-starter-guide), [Google Search spam policies](https://developers.google.com/search/docs/essentials/spam-policies).

## Solo spectators

Solo rooms support up to four connected people total, including spectators. Choose **Spectator** in the lobby instead of a position; cancel it to become unassigned, or select an empty position to play. Randomize positions preserves spectators. Duo rooms do not support spectators. One active player plus one spectator can start with three AI; all-spectator starts are blocked. If the last active player departs, everyone returns to the lobby.

Spectators keep room-wide chat, replay downloads, and the host's settings controls when applicable. Non-host spectators receive host snapshots at the game's frame rate, send no gameplay inputs, and do not participate in lockstep input readiness. They use only their host connection even in mesh rooms. A spectating host still runs physics and coordinates lockstep, without controlling a Pikachu. Late arrivals receive the current match state without restarting it and can select a position after returning to the lobby. Joining by room code or invitation link during a solo match automatically spectates, including in private rooms; the Quick Match **Allow spectating** preference is not required. Private rooms remain hidden from Quick Match. Their local replay is partial; downloading the host recording works as before.

Solo rooms retain their minimal Firestore rendezvous entry during play to admit spectators; its `lobby` status indicates signaling availability, while actual match phase stays authoritative over WebRTC. Duo rooms still remove that entry on start. Existing Firestore rules remain valid, and no periodic Firestore writes are added. Public ongoing discovery reuses the existing 30-second activity report with a browser roster and 90-second expiry; membership and visibility changes update it immediately. The server validates capacity reservations, and the WebRTC host makes the final admission decision.

Deploy the updated Quick Match server before this frontend. All browsers should reload for the matching build; no new rules are required for this feature. `npm run test:spectator` tests late joins, capacity, role changes, input isolation, live settings, chat, and replay capture using muted Chrome and local signaling fixtures, including both physics modes and connection layouts. It does not contact live Firebase.

## Automatic solo host migration and membership notices

Solo rooms keep the same room code when the host leaves from the lobby or during a match. A designated backup (the first remaining browser ID in sorted order) is authorized in the rendezvous entry. It can be a spectator. Admission and departure update that small roster; connection-readiness heartbeats do not write it. Every browser listens for ownership changes. Firestore transactions increment an ownership term; the former owner loses its permissions and stale takeover attempts cannot replace a newer owner. This authorizes the backup, not arbitrary authenticated outsiders. Failure detection uses the WebRTC link; as elsewhere in this peer-to-peer game, joined participants are trusted.

During a match, the host sends the backup a recovery checkpoint every five frames and on relevant state changes, with incremental authoritative replay events, over reliable WebRTC. Transfers are bounded, chunked, acknowledged, and respect channel backpressure. Slow backup transfers never wait inside the physics/input frame barrier. A normal Leave waits for the final recovery acknowledgement before ownership changes. An abrupt exit uses the latest received checkpoint, so it can rewind a few frames plus delivery delay. Everyone pauses, rebuilds links for the selected topology, restores one common checkpoint under a fresh match epoch, acknowledges it, then resumes. Scores, serve rotation, settings, costumes and player slots remain; the departed player's slots become AI. Physics and AI code are unchanged. If fewer than two people or no active player remain, the room returns to the lobby. Duo departure rules remain unchanged.

The backup keeps the host's replay history through the acknowledged checkpoint, and continues recording after promotion. Other browsers retain their own local logs/recordings. Join and departure notices appear in the chat log for each named player (including both duo names); changing slots, names, readiness, or the host does not generate false joins. These local system notices do not create chat bubbles or new Firestore traffic.

A designated backup that also disappears, a missing current checkpoint, another participant disconnecting during recovery, or an unrecoverable reconnection causes a visible recovery failure rather than a fresh or divergent match. No automatic cloud resource or deployment is created. Publish the updated **firestore.2v2.rules first**, then deploy the Quick Match server and client, and reload all clients. The server uses ownership terms to suppress stale advertisements and replaces the old host listing without duplicate room counts. Existing heartbeat intervals remain unchanged.

Run `npm run test:migration` for muted, local-fixture Chrome tests of lobby/match recovery, three/four people, graceful/abrupt exits, a spectating host or backup, repeated migrations, replay continuity, and membership notices. Run the local Auth/Firestore emulator tests in `ONLINE_SETUP.md` to verify backup authorization and ownership generations. No tests modify production Firebase data.
