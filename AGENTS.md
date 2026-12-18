# mojify local agent notes

## Build / reload

No build step — `extension/{content.js, popup.js, background.js}` are loaded
raw by `extension/manifest.json`. After any edit (bump `version` patch in the
same edit), reload with `pwsh tools/reload-extension.ps1` — it opens
`extension/reload.html`, which messages bg to blank its tab + call
`chrome.runtime.reload()`, so manifest bumps are picked up too. Extensions
Reloader (`start msedge http://reload.extensions`) is JS-only and never
re-reads the manifest; the manual button on `edge://extensions` is fallback.

## Test channels — these only, never random DMs

Every insert / auto-replace / send-path test runs in the dedicated test
chats below. The real URLs live in `.env` at the repo root — gitignored,
with `.env.example` documenting the variable names — because this is a
public repo: thread IDs, channel IDs and phone numbers never go into
tracked files.

| platform | variable | state |
|---|---|---|
| messenger | `MOJIFY_TEST_MESSENGER_URL` | set |
| facebook | `MOJIFY_TEST_FACEBOOK_URL` | empty — ask the user for a target before any facebook test |
| discord | `MOJIFY_TEST_DISCORD_URL` | set (test server / channel) |
| telegram | `MOJIFY_TEST_TELEGRAM_URL` | empty — ask the user for a target before any telegram test |
| whatsapp | `MOJIFY_TEST_WHATSAPP_URL` | set (own contact, "Fahad Bin Hussain") |
| instagram | `MOJIFY_TEST_INSTAGRAM_URL` | set (own thread) |

Read them with `Get-Content .env` before any test run (the env-sync
restore flow may also materialize `.env.local` with the same vars — it
overrides). WhatsApp links use international digits:
`web.whatsapp.com/send?phone=` + number — a BD local `019…` drops the
leading `0` and takes the `880` country prefix. facebook.com and
messenger.com are separate detection branches (same for discordapp.com =
discord), so passing a messenger test does not cover facebook.

Never press Enter / Send outside these chats, and never invent another
conversation to test in — if a platform's variable is empty, ask.

## Messenger double-insert gotcha

When an emote is clicked in the popup on `messenger.com` / `facebook.com`,
the flow is:

1. `popup.js` injects `insertEmoteFromBase64` into the page via
   `chrome.scripting.executeScript`.
2. That function dispatches `dragenter` / `dragover` / `drop` with the file
   → composer attaches the image (file #1).
3. `withOptionalNameResult` then calls `insertNameText`, which types
   `:name:` into the contenteditable via `execCommand('insertText')`.
4. The typed `:` triggers `background.js`'s injected `mojifyInputListener`
   (fires on `event.data === ':'`), which sends `checkForEmotes` →
   `detectAndReplaceEmotes` matches `/:name:/` in the last 50 chars → calls
   `insertEmoteIntoMessenger` → a SECOND drag/drop file gets attached
   (file #2).

The fix keeps the name insert (Messenger UI actually expects the `:name:`
text next to the image — removing it was reverted) and instead gates the
background listener:

- `popup.js`'s `insertEmoteFromBase64` sets `window.__mojifyLastUpload =
  Date.now()` right before returning `withOptionalNameResult`, i.e. just
  before `insertNameText` types the text.
- `background.js`'s injected `mojifyInputListener` checks
  `window.__mojifyLastUpload` and skips `checkForEmotes` for 1000ms after
  that timestamp, so the synthetic `:` characters from `insertNameText`
  don't trigger a second auto-replace drop.

Real user typing is unaffected — the marker is only set by the popup
insert path.

If a similar "doubles" bug shows up on a new platform, first check whether
`background.js`'s `mojifyInputListener` + `detectAndReplaceEmotes` would
fire from the synthetically-typed `:name:` text, and gate the listener
using the same `__mojifyLastUpload` window.

## Discord pending-name lost after unsent emote (fixed 2026-08-13, v1.0.1)

Reported: popup-insert emote A, don't send it, then insert emote B and send
→ B's name never appended. Two independent causes, both fixed in v1.0.1:

1. `mojify-discord-send.js` `isMessageSend` regex had NO `$` anchor, so
   `POST /api/v9/channels/{id}/messages/{id}/ack` (read receipts — Discord
   fires these constantly) also matched and `getPending()` CONSUMED the
   pending name into the ack body. The slot was empty by the time the user
   pressed Enter. Fixed with `.../messages$` — only exact message-send POSTs
   consume pending. Verified: real send matches, ack/reaction/edit don't.
2. `popup.js` `insertFileOnDiscord` only called `withOptionalNameResult`
   (which sets `#mojify-pending-content`) AFTER
   `waitForDiscordAttachment` proved a visibleCount increase. With emote A
   still attached, B's insert can replace-in-place (count never increases) →
   all three routes time out → name never set. Fixed by setting the pending
   name up front, right after `findDiscordComposer`, before the route
   attempts.

Known trade-off of fix 2: if every insert route truly fails, the pending
name leaks into the next message send (previously it could leak stale too).
Keep the early-set + signal-check combo if this is ever revisited.

Format inconsistency (intentional, unchanged): popup.js sets pending WITH
colons (`:pepe:`), content.js `setPendingEmoteNameForDiscord` (~line 1603)
sets it WITHOUT colons (`.replace(/^:+|:+$/g, '')`), and
`insertEmoteNameViaEditor` sets WITH colons. The XHR interceptor appends
whatever is in the slot verbatim.

## WhatsApp send path + wa-js bundle (updated 2026-08-13, v1.0.2)

WhatsApp is NOT the drag/drop path — popup click → `sendWhatsAppInternalMedia`
(popup.js) → `ensureWhatsAppInternalBridge` injects
`extension/vendor/wppconnect-wa.js` into the page MAIN world (the wppconnect
wa-js bundle that probes WhatsApp Web's webpack module store), waits up to 30s
for `WPP.isReady` + `WPP.chat.sendFileMessage` + `getActiveChat`, then calls
`WPP.chat.sendFileMessage(chatId, base64DataUrl, {type, filename, mimetype,
caption, waitForAck: false})` with a 30s timeout. Animated GIFs are converted
to MP4 first and sent with `isGif: true`.

`waitForAck: false` means wa-js resolves as soon as the message is created in
the store — the actual upload runs async inside WhatsApp's own pipeline, so
the popup shows success while the bubble may still be spinning.

Known breakage signature (reported 2026-08-13): every emote send "succeeds",
bubble spins forever → "something went wrong / your message was not sent" →
try again keeps failing → reload page → try again works. That = wa-js built a
message incompatible with current WhatsApp Web internals; the store keeps a
wedged media upload state until reload rebuilds it from IndexedDB. Fix =
update `vendor/wppconnect-wa.js` from
https://github.com/wppconnect-team/wa-js/releases (bumped 2026-07-01 build
→ v4.5.0 on 2026-08-13). WA changes internals constantly, so the bundle WILL
break again — when it does, first try a fresh wa-js release, then flip
`waitForAck` to `true` for honest failure surfaced in the popup (it was kept
`false` deliberately for speed).

Second breakage signature (2026-12-18, v1.3.15): insertion fails outright
with the generic "WhatsApp internal send failed" — `sendFileMessage` throws
because WhatsApp moved its media-prep internals (`prepRawMedia`/
`uploadProductImage`; wa-js fixed the bindings in 4.7.1, media upload in
4.6.1). Live state then: WhatsApp Web 2.3000.1059812059, bundled WPP 4.5.0
`isReady` with chat API present and `getActiveChat()` fine — only the send
path was dead, so "bridge ready" does NOT prove sending works. Bundle bumped
v4.5.0 → **v4.8.6**. Two code lessons from the same fix:

- The injected async send func must catch its own throws and return
  `{success: false, error}`: a rejected injected func makes
  `chrome.scripting.executeScript` resolve with `undefined`, and the popup
  can only show a generic failure — the real reason is lost.
- `ensureWhatsAppInternalBridge` re-injects when the page's `WPP.version`
  is older than `WHATSAPP_WAJS_VERSION` (popup.js const, bump it together
  with the vendor file), so an already-open WhatsApp tab does not keep the
  broken bundle until reload.

## Instagram send path (v1.2.0)

Instagram DMs (`instagram.com/direct`) attach media through a **hidden file
input** (`input[type=file]`, `accept="audio/*,.mp4,.mov,.png,.jpg,.jpeg"`,
`multiple` — class names are obfuscated and change, filter by accept, not
class). That is the same input the composer's "Add Photo or Video" button
feeds after the system picker. The proven insert route:

1. find the input (accept contains an image extension; there is usually a
   decoy `.json` input on the page — accept filtering skips it);
2. `assignFilesToInput` = `value=''` + `HTMLInputElement.prototype.files`
   setter + synthetic `input` + `change` events (React needs both);
3. **verify** before reporting success: the attachment signal is
   `aria-label="Remove attachment: <filename>"` (label includes the exact
   filename) plus the count of `blob:`-src preview images. No route reports
   success blindly — if all three routes (file input → paste event →
   drag/drop on the composer) time out (~4.5s each), the popup shows
   "Instagram did not accept the media". The wait loop ends with one final
   post-timeout signal check: in a hidden tab Chromium clamps `sleep(120)`
   to ~60s, so a poll-only loop would exit blind and falsely fail (observed
   as the paste route getting credit for the file-input route's attachment).

The composer itself is `div[contenteditable="true"][role="textbox"].notranslate`
and stays present after attaching (its placeholder says "Type message or
paste image..." — paste is a real Instagram feature, hence route 2). No
separate caption input exists in the DOM; emote name text (the
`sendEmoteNameWithMedia` setting, on by default) is typed into the same
composer, so it rides along as the image caption if Instagram sends it that
way.

Three copies of this logic exist, deliberately (same pattern as Discord):
`content.js` `insertFileOnInstagram` (insertEmote flow),
`popup.js` `insertFileOnInstagram` inside `insertEmoteFromBase64` (the
popup-click flow, uses the shared `assignFilesToInput`/`isVisible`/`sleep`
helpers), and `background.js`'s `insertEmoteWithDragDrop` which has the
Instagram branch **fully inlined** — `chrome.scripting.executeScript`
serializes only the function it is given, so no top-level helper references
are allowed inside it. When changing the signal or routes, change all three.

The `:name:` auto-replace path is the shared machinery (background
`startMonitoringTab` site list → `mojifyInputListener` on `event.data === ':'`
→ `detectAndReplaceEmotes` → `insertEmoteWithDragDrop`), and the popup path
sets `window.__mojifyLastUpload` before `insertNameText` so the synthetic
colons don't double-insert (same Messenger gate).

Key resolution (v1.2.1): `emoteMapping`/auto-replace passes trigger-style
keys (`:pepe:`), but IndexedDB keys are storage keys (`7tv:7tv-set:...`).
`insertEmoteIntoMessenger` now falls back to `triggerToStorageKey` when the
direct `getEmote(trigger)` misses — without it the auto-replace deleted the
typed text and inserted nothing on every platform. Keep that resolution if
this function is ever rewritten; the `getEmote` message handler
(`request.action === 'getEmote'`) resolves the same way.

### Testing Instagram insert without sending anything

- Never press Enter in a DM composer during automated tests — Enter sends.
  Typing text and attaching media are both local until the user hits Send.
- Auto-replace test (real machinery end to end): focus the composer, type
  `:emote_name:` **character by character** (CDP per-char input events, or
  `Input.insertText` per char) — a single insertText of the whole string
  produces one `input` event whose `data` is the whole string, which the
  `event.data === ':'` gate ignores. Then check the Remove-attachment label
  appeared and the `:name:` text is gone. Two environment gotchas found
  2026-10-10: CDP `Input.dispatchKeyEvent` is **dropped entirely** on a
  `visibilityState: 'hidden'` tab (no events fire at all), and
  `execCommand('insertText')` inserts but Instagram's controlled editor
  synchronously wipes the text. Workaround that works hidden: write the
  `:name:` text into the composer directly, then dispatch the trigger
  `InputEvent('input', {data: ':'})` from a throwaway dummy element outside
  the React tree — the document-level `mojifyInputListener` sees it while
  Instagram's handlers (target-based, no state change) leave the text alone.
- The harness's `cdp(method, **params)` takes keyword params only — passing
  a dict positionally lands in `session_id` and fails with "Message may
  have string 'sessionId' property".
- Two Instagram-specific test facts: a real typing insert persists the
  attachment as an unsent **draft**, so a page reload RESTORES it (a
  "clean reload" does not clear test attachments — remove them via the
  control instead), and that remove control is a bare 9×9
  `svg[aria-label="Remove attachment"]` with no `click()` method and no
  button ancestor — dispatch a `pointerdown/mousedown/pointerup/mouseup/
  click` sequence on it. The bare label resolves to the svg; the
  `Remove attachment: <filename>` labels are the preview images.
- The popup cannot be end-to-end tested when it is open as a TAB (its own
  chrome-extension URL is the active tab, so the "unsupported platform"
  gate trips by design). The injected `insertEmoteFromBase64` can be
  extracted from popup.js source and evaluated directly in the Instagram
  page to test the exact code the toolbar popup would run.

## Count vs grid consistency + empty IndexedDB (v1.0.5)

Symptom reported 2026-10-09: popup showed `2530` in the counter while the
Emotes grid was blank.

Two compounding causes:

1. `updateEmoteCount()` fell back to `Object.keys(allEmotes).length`
   (`emoteMapping` in chrome.storage) when the channel-derived count was 0.
   The listing survives independently of IndexedDB, so it kept reporting the
   old total after the media was gone.
2. `ensureEmoteLibraryLoaded()` finishes with `renderEmoteGrid(true)`, which
   overwrote the empty-state message from `filterAndDisplayEmotes()` with a
   bare `.channel-section` containing zero items.

Fix: the count only reflects channel entries that have IndexedDB assets, and
`renderLibraryEmptyState()` is the single place that renders "nothing to
show" — including a loud branch when `emoteMapping` is non-empty but
`emoteDataMap` is empty ("N items listed, but the media files are missing…
Run Refresh All").

Diagnosis when this recurs (any extension page, e.g. popup opened as a tab):

```js
indexedDB.databases()                                   // expect MojifyEmotes@v5
// then count stores emoteBlobs + emoteMetadata
chrome.storage.local.get(['emoteMapping','channels'])   // the listing side
```

blobs 0 + mapping > 0 = the media is gone, the listing isn't → recovery is
Refresh All (re-downloads from saved sources), not a re-import.

Related: the master backup/restore used to touch `EmoteExtensionDB`/`emotes`,
a database nothing else reads — that is why restores never brought media back.
Fixed in v1.0.7, see "Master backup is a listing, not a media archive" below.

## Master backup is a listing, not a media archive (v1.0.7)

`options.js` no longer touches any IndexedDB. Backup v3.0 = apiKeys +
`chrome.storage.local` (which holds `channels` with per-emote source URLs,
`emoteMapping`, `triggerToStorageKey`) + localStorage, plus a `data.media`
block that says `included: false`.

Media is deliberately not embedded: `MojifyEmotes.emoteBlobs` was measured at
**1.83 GB / 4264 files** (1985 png, 2279 gif). A JSON file cannot carry that
(base64 → ~2.4 GB string, and `JSON.parse` would blow the page up).

So a restore's contract is: storage back instantly, then `startMediaRedownload()`
sets the one-shot `manualRefresh` flag and messages `redownloadMissingMedia`,
which is a background action that maps the stored `channels` listing into
source objects (`buildDownloadSourcesFromStoredChannels`) and hands them to
`downloadEmotes({ sources })`. It must go through that action — bare
`downloadEmotes` only knows `channelIds` (Twitch), which most setups leave
empty, so it would bail with "No 7TV sources configured". The pipeline only
fetches media missing from IndexedDB, so restoring onto a profile that already
has the files costs nothing. Discord/Telegram media still needs the popup's
Refresh All with those sites open, and the restore status message says exactly
that.

Restore also deletes `skipNextDownload` / `lastRestoreTime` / `manualRefresh` /
`downloadInProgress` out of the incoming payload, because those flags gate the
re-download and a backup taken mid-download must not trip them.

v2.0 backups (with the `indexedDBEmotes` array) still restore fine: that array
was always empty, so it is ignored with a console warning, never written.

If a future change makes the library small again (say, <100 MB of media),
embedding blobs becomes possible — until then, do not "fix" this by adding
them to the JSON.

## 7tv media CDN needs cookies (v1.0.6)

`fetchBlobWithTimeout()` in `background.js` defaults to
`credentials: 'include'`. Without it, `cdn.7tv.app` (Cloudflare) answers
HEAD requests normally but never sends the body of a cookie-less GET from the
extension — the request sits there until the abort fires. That is what showed
up as hundreds of `Timed out after 30000ms` failures on Refresh All while a
normal web page could download the very same file.

One-line check from any extension page:

```js
await fetch(url, { credentials: 'include' }) // resolves, 200
await fetch(url)                              // hangs until abort
```

If a future provider starts timing out like this, test both forms before
blaming rate limits — HEAD success + GET hang is the cookie stall signature.
Individual emotes are also large (7TV `4x.gif` is routinely 2-3 MB), so keep
media timeouts at 30s+ even with cookies on.

## Media-tab toolbar visibility (v1.0.4)

`updateSortToolbarVisibility()` (popup.js) used to hide the whole
`#workspace-controls` wrapper whenever `isLocalLibraryTab()` was false, i.e.
on Giphy/Klipy/Pixabay. That wrapper also contains the `.media-tabs` source
chips (All/Twitch/Discord/Telegram/Giphy/Klipy/Pixabay), so selecting an
external provider made every chip disappear and there was no way back short
of reopening the popup.

Rule: the chips row is never hidden — only `.sort-toolbar` and
`#scope-toggle` are toggled by `isLocalLibraryTab()`, and
`.emote-stats-compact` is hidden by the CSS attribute selectors on
`#emotes-tab[data-media-tab="giphy|klipy|pixabay"]`. If a new provider tab
needs extra controls hidden, add a control, not its container.

## Active Channels tree (v1.1.0)

`updateChannelManagement()` (popup.js) renders `source > channel/server >
emote set` with branch lines. Grouping is display-only — storage is never
rewritten:

- a record is a **child** when `is7TVSetChannel()` or its `parentChannelId`
  differs from its own id → bucketed under `normalize(parentChannelId ||
  platformChannelId)`;
- plain records are **parent nodes**, keyed by `platformChannelId || id`;
- a bucket with no plain record gets a synthesized parent (xQc's five sets
  have no standalone xQc record — node name is derived from the children's
  shared username prefix, single child splits on `" - "`);
- **a node's source group comes from its children, not its own record**: the
  six Discord server parent records carry `sourceType: 'twitch'` in storage
  (import-time default). Trusting them would park every Discord branch under
  Twitch. If that storage default is ever fixed at the source, keep the
  children-first rule anyway — it also survives orphans.

Branch geometry lives in popup.css under "Branch lines" and depends on
`--tree-row-h: 38px` (elbow at row center, last child's column stops at
`calc(var(--tree-row-h) / 2)`). Keep new row heights on that var instead of
raw px, or the connector lines drift off-center.

Level geometry (v1.1.1): level 1 draws a 1px column at `row.left - 16` (=
the source row's 20px padding minus 4, matching the root stub at `left:3px`
+ its 1px border). Level 2 is NOT lines-only — it is a bordered box
(`.channel-tree-children`: `margin-left:10px`, `border-left:2px`, `padding
20px`) so sets can't read as siblings of their channel; the parent row's
`::after` stub is `left:10px; width:2px` and must stay flush with that
border. Both stay aligned only if margin, border, and stub move together.

Collapse state = the `collapsedChannelTreeNodes` Set in popup.js — in-memory
on purpose (resets open when the popup closes; nothing to migrate).

## Verifying popup UI via browser-use screenshots (learned v1.1.1)

The popup opened as a tab is usually a BACKGROUND tab → Chromium pauses its
rendering → `capture_screenshot()` returns a stale frame (byte-identical PNG,
old version badge) even though `js()` probes show the new DOM. `switch_tab()`
alone only moves the harness marker; call `activate_tab(targetId)` to actually
foreground the tab, then confirm freshness before trusting the image (file
length/timestamp of `~\.config\browser-harness\tmp\shot.png` changed, or the
DOM probe printed right before the capture matches the expected version).
`document.hasFocus()` can read true while `visibilityState` is still `'hidden'`
for a beat after activation — re-probe rather than assuming.

## Discord records can carry a stale `sourceType` (fixed 2026-11-02, v1.3.1)

Reported: refreshing Discord showed
`7TV lookup failed: 1369768442663800993: HTTP error! status: 404`.

A Discord server is stored as three records — parent (`id` = guild snowflake,
`discordGuildId`/`discordGuildName`), `discord:<id>:emojis`, and
`discord:<id>:stickers` — and only the two set records kept
`sourceType: 'discord'`. Two compounding causes:

1. `downloadEmotes()` writes every resolved source back as
   `sourceType: 'twitch'` (the `channelsById.set(storageChannelId, …)` in the
   `channelResults.forEach`). A stale guild snowflake in `channelIds` resolves
   to a 404 error result with no `channelId`, so `storageChannelId` fell back
   to the snowflake and the write replaced the guild **parent** with a
   twitch-shaped record — dropping `discordGuildId`/`discordGuildName` and
   replacing `username` with the raw id. `channelIds` itself got the snowflakes
   from the same runs (they were merged in by the refresh/restore funnel).
2. `getRefreshSourceForChannel` trusted `sourceType`, so the parent classified
   as Twitch → `get7TVEmotes(<snowflake>)` → `7tv.io/v3/users/twitch/<id>` → 404.

Fix shape — keep all four parts if this is ever revisited:

- `resolveChannelSourceType(channel, listing)` (both files, same name): a
  record whose own type is `twitch` but which has `discordGuildId` /
  `discordGuildName` / `telegramStickerSetName`, or has a non-Twitch child
  pointing at it via `parentChannelId`/`platformChannelId`, is that platform.
  Ids alone can't decide — a Discord guild id is a bare snowflake, exactly like
  a Twitch id.
- `healMisclassifiedChannelRecords()` (background, runs on `onInstalled` and
  `onStartup`): rewrites the parents, backfills guild name/id, and drops
  non-Twitch-owned ids from `channelIds`. Idempotent — second run is a no-op.
  Safe to re-run; it never touches real Twitch/7TV records.
- `downloadEmotes()` refuses to overwrite an existing non-Twitch record, and
  filters non-Twitch-owned ids out of the Twitch auto-download list.
- `applySourceBackupSources()` (the funnel for refresh-all, refresh-source,
  refresh-channel, and restore) filters those ids out of the merged
  `channelIds` so the leak can't be re-amplified.

Do not "simplify" this back to a bare `sourceType` read. Also note the popup
must pass its fresh listing explicitly (`getRefreshSourceForChannel(channel,
channelList)`) — resolving against the module-scope `channels` throws
`channels is not defined` when the listing came straight from storage.

Related trap found in the same pass: `handleChannelIdsChanged` wiped the whole
library (IndexedDB + `channels` + `emoteMapping`) whenever `channelIds` became
empty. Discord/Telegram/7TV sets do not live in `channelIds`, so deleting the
last Discord server — or this heal shrinking the list — triggered a full wipe.
It now requires the channel listing to be empty as well.

Also deduped: a guild's three records all resolve to one server id, so Refresh
All used to import each server three times (`batchRefreshDiscordServers` now
dedupes server-side too, and Telegram sets dedupe by `setName`).

## Discord refresh auto-opens the server (v1.3.2, false positives fixed v1.3.3)

The per-row refresh button used to demand an already-open, ACTIVE Discord tab
matching the guild, and otherwise threw
`Open <server> in Discord first, then refresh this row`. The batch path
(`batchRefreshDiscordServers`, used by Refresh All) had always auto-opened, so
the two behaved differently. Both now go through the same helpers:

- `resolveDiscordGuildTab(serverId, serverName)` — picks the tab to run the
  import in, in this order: (1) a tab already on the exact guild, (2) **ANY
  booted Discord tab** — Discord's client can read any guild by id with its
  session token, so opening a second tab is pointless, (3) no Discord tab at
  all → open one in the background and wait for boot. Background tabs are fine;
  the active tab is irrelevant. Every failure path closes a tab only if we
  opened it.

### "Use my already open Discord tab" — the v1.3.4 fix

v1.3.2/v1.3.3 only reused a tab already sitting on the **target guild**. With
any other Discord tab open (say FMHY) and the target being GAZA GUILD, it opened
a FRESH background tab for the target. A brand-new tab has not booted Discord's
client yet, so `readDiscordToken()` came back empty and the API answered 401 —
surfacing as "the session token was unavailable and the page had no guild data
yet". The user's reaction: "use my already open discord tab".

The correct model: **one booted Discord tab can serve every guild.** Step 2
above is the whole fix. Do not "optimise" it back to an exact-URL match.

Verified live with browser-use against the user's real Edge: clicked refresh on
PEAK (a guild in their list) from the popup opened as a tab; Discord tab count
stayed 1 before and after, and the row went to 71 items. GAZA GUILD still
reports 404 — that is correct, it is genuinely not in the account's server list
(confirmed from the guild rail DOM).

### The v1.3.2 false positives — read this before touching the URL checks

v1.3.2 sampled the tab URL ONCE after a fixed 2.5s wait and inferred the outcome
from that single sample. That produced false failures for signed-in members: a
freshly opened BACKGROUND Discord tab boots its SPA after the load event and
parks on `/channels/@me` first. The user hit exactly this ("but im logged in").

Rules that came out of it:

- **Never derive the guild id from the URL when the caller knows it.** The id
  comes in as `expectedGuildId` and is passed to the injected function through
  `chrome.scripting.executeScript`'s `args` (the `func` is serialized, so it has
  no closure access). The URL path is only a fallback for the "import whatever
  server I'm looking at" flow, which has no id to pass.
- **Poll for the expected state, never single-sample.** One URL read after a
  fixed delay is a race with Discord's boot.
- **A 403 is not "not found".** The API status is mapped to the real cause:
  403 → signed in but not a member, 401 → session expired, 404 → server deleted
  / wrong id. The old code reported a bare `Discord API responded with 403`.
- **`waitForTabLoaded` needs the already-complete fast path** and is now
  `async`. `chrome.tabs.create` resolves before navigation finishes, so a cached
  Discord page can fire `status: 'complete'` BEFORE the `onUpdated` listener
  attaches — the wait then times out and reports a load failure for a healthy
  tab. It checks `tab.status === 'complete'` first.
- **Do not gate the import on `/channels/<id>` in the tab URL.**
  `importDiscordServerEmojis` only rejects non-Discord pages now; a hydrating tab
  sitting on `/channels/@me` is fine because the guild is resolved from the
  passed id.

Two supporting fixes, keep both:

- `refreshDiscordServer` records its failure into `discordImportProgress`
  (`inProgress: false, completed: false, error`). Without it the popup's polling
  loop would keep running and could surface a stale success toast over the error.
- `refreshDiscordChannelSource` (popup) stops polling, resets the import UI, and
  sets `discordImportCompletionHandled = true` before throwing, for the same
  reason. `showToast` now holds errors for 10s instead of 3s so the message is
  actually readable.

Not changed on purpose: the popup's "Import Open Server" button still targets
the active tab only — it is explicitly the "import what I'm looking at" action,
not the refresh path.

## Git identity

The repo's local `user.email` was the `your-email@example.com` placeholder
before any agent touched it (workaround: pass `-c user.email=...` per
command). Other repos in `Downloads/` use `fahadbinhussain001@gmail.com`
consistent with the GitHub account `FahadBinHussain`.

## Storage persistence & eviction prevention (v1.3.5)

Chromium marks all extension IndexedDB databases (`MojifyEmotes`) as "best-effort" (temporary) by default. Under low host disk space or quota pressure, Chromium's Quota Manager evicts best-effort IndexedDB data to free storage.

To prevent eviction:
1. `extension/manifest.json` declares the `"unlimitedStorage"` permission, which exempts the extension origin from Chromium's storage quota and low-space eviction policies.
2. `extension/background.js` and `extension/options.js` call `navigator.storage.persist()`, explicitly locking the origin storage mode to `persistent`.

## Restore merges recents, it never overwrites them (v1.3.7)

`restoreBackup` (`extension/options.js`) writes the backup's whole
`chrome.storage.local` snapshot with one `set()`. That is correct for the
library (`channels`, `emoteMapping`, `triggerToStorageKey`) — a restore is
supposed to replace those — but `recentItems` is per-profile usage history,
not config. A backup exported when recents were empty carried
`recentItems: []`, and restoring it wiped the live recents screen. Both
restore entries hit it (paste & restore and upload JSON share
`restoreBackup`).

The fix: before the `set()`, `mergeRecentItems()` reads the live list and
merges — live entries first, then backup entries not already present
(matched by `dedupeKey`, derived the same way as `addRecentItem()` in
`popup.js` for entries that lack one), capped at 150. A fresh profile still
gets the backup's recents, since the live list is empty there. Keep
`RECENT_ITEMS_LIMIT` and the dedupeKey shape in `options.js` in sync with
`popup.js`.

Audit done with this fix (same stale-overwrite hazard, other keys):
`favoriteEmotes` had it too — favorites added after the backup export got
wiped the same way. Fixed in v1.3.8 (#3) with the same shape:
`mergeFavoriteEmotes()` unions live + backup keys, live first, no cap
(favorites have none in `popup.js`). `emoteSortMode` /
`sendEmoteNameWithMedia` are settings, backup winning is intended.
`failedEmotes` / `downloadProgress` are transient and the background
overwrites them on the next run, so a stale restore is harmless. The
re-download gate flags were already deleted on restore.

## Search bar focuses on popup open (v1.3.9)

The popup opens on the recents tab, but nothing focused `#search-recent`,
so the first keystroke after opening did nothing until the user clicked the
search bar. The emotes tab already had the pattern: `focusSearchInputIfVisible`
ran on the emotes-tab switch (via `requestAnimationFrame`), but it only knew
about `#search-emotes` and nothing called it at startup.

The helper now focuses whichever search input belongs to the visible tab
(recents or emotes), it runs at the end of `init()`, and the recents-tab
switch calls it too. Keep new tabs' search inputs in the helper's tab check,
or they will silently open unfocused the same way.

## Discord refresh names the real failure: frozen tab vs blocked storage (v1.3.10)

The open Discord tab looked logged in while every fresh tab showed logged
out, and refresh just said "logged out". Measured on the user's real Edge
2026-11-15, the two halves have different causes:

- The open tab's session lives only in memory — its token sits in the js
  heap, and the guild api call with the webpack token returns 200 once the
  tab is awake. A fresh tab has no memory yet: it must read the session from
  localStorage, but `localStorage` and `sessionStorage` are both `undefined`
  on discord.com in that browser (`window.prototype` has no accessors at
  all; other sites are fine), so every fresh tab lands on `/login` and
  signing in again cannot stick — there is nowhere to save the token.
  (Cleared as suspects: Mojify itself, Vencord, Violentmonkey, Edge content
  settings and policies. Prime remaining suspect is a uBlock Origin
  scriptlet or list rule — unproven.)
- The open tab was frozen (Edge Memory Saver): sync js worked, but
  `setTimeout` and `fetch` callbacks never fired until the tab was woken.

Three fixes, keep all of them:

- `probeDiscordTabAlive` runs a `setTimeout(0)` round-trip in the tab,
  raced against a worker-side timeout, before the import. A frozen tab
  reports "your Discord tab is asleep — click it once to wake it up" instead
  of hanging. The isolated world is fine for the probe: timers share the
  page's event loop across worlds.
- `isDiscordStorageMissing` checks both storage apis in the tab. It runs
  where the 401/no-token error is produced and on the `/login` redirect in
  `resolveDiscordGuildTab`: when storage is missing the error says Discord
  cannot save its session in this browser and signing in again will not
  stick. The old "open that server once" / "not signed in" messages only
  appear when storage exists.
  (CORRECTED in v1.3.11 — see the next section. The storage premise was
  wrong: Discord itself removes the apis, so the check proved nothing.)
- The whole `extractDiscordGuildFromTab` call is raced against a 20s
  timeout in `importDiscordServerEmojis`, so a tab that freezes mid-import
  surfaces an error. The timeout MUST live in the service worker: an
  in-page `AbortController` timer freezes with the tab and can never fire.

Harness note: `chrome.tabs.create` in `resolveDiscordGuildTab` is awaited
callback-style (`new Promise((resolve) => chrome.tabs.create(..., resolve))`),
so a test stub that only returns a promise hangs the call silently — the
stub must invoke the callback. Verified 12/12 in
`~/workspace/mojify-board/repro-discord-errors.js` (probe live/frozen,
storage both ways, frozen import fails fast, extract 401 branches with and
without storage, 200 happy path, `/login` redirect both ways).

## Discord refresh correction: the storage check was wrong (v1.3.11)

The v1.3.10 storage branch blamed extensions for "blocking Discord's
storage". That premise was wrong, proven the same day:

- A clean headless Edge with a fresh profile and ZERO extensions still
  shows `typeof localStorage === 'undefined'` on discord.com, while
  example.com in the same profile works fine. It is Discord, not any
  extension, profile setting, flag, or policy.
- The apis exist at document_start and disappear ~2.3s in, when the
  client boots — Discord's own client strips them from the main world
  (anti-token-theft). An isolated world in the same tab still has
  working storage (set/get/remove round-trip OK).
- uBO's logger showed no scriptlet or block on discord.com; Vencord's
  bundle only reads localStorage (3 refs, no deletion); Violentmonkey
  has no discord userscript and no @inject-into; Mojify runs isolated
  only. No other extension runs MAIN-world code on discord.com.
- The session is not stored as a localStorage `token` key at all (128
  keys listed, no `token`, yet fresh tabs boot logged in) — Discord
  keeps it elsewhere. So "no token in localStorage" is normal, not a
  diagnosis.

What changed in 1.3.11: `isDiscordStorageMissing` is deleted. The
401/no-token branch now says "Discord has no session — sign in to
Discord in this browser"; the `/login` redirect still says "not signed
in". The frozen-tab probe and the 20s worker timeout are unchanged —
those findings stand.

Probe lessons, keep them:

- `#app-mount` exists on the login page too — it does NOT prove
  logged-in. The real signals are the login form
  (`input[name=email]` present = logged out) and the `/channels/` path.
- A fresh tab that lands on `/login` is not proof the session is gone:
  a stale session (old tab frozen for hours) made early probes land on
  `/login`, then 4/4 fresh tabs booted logged-in after the old tab woke
  and the store refreshed. Re-test before concluding.
- Never print a Discord token or password, and never read localStorage
  VALUES through the isolated world — key names only.

Verified 11/11 in `~/workspace/mojify-board/repro-discord-errors.js`
(probe live/frozen, storage check removed, frozen import fails fast,
401 no-session error names no extension, 200 happy path, `/login`
redirect names no extension).

## Scope drawer: server names for parent-less groups (v1.3.12)

Discord servers store their parent record with EMPTY emotes
(`importDiscordServerEmojis` puts every emote in the Emojis/Stickers set
records). `getVisibleChannelsForSource` drops channels with no emote keys
in `emoteDataMap`, so the parent never reaches the drawer, the sets group
with `parent: null`, and `renderChannelFilterBar` only rendered the
parent header when `group.parent` existed — the drawer showed bare
"Emojis"/"Stickers" rows with no server name. The fix renders the header
for parent-less groups with children: `createScopeParentHeader` already
falls back to the first child (`group.parent || group.children[0]`) and
the set records carry the guild name (`baseUsername`, `discordGuildName`),
so no data change was needed. The same fix covers the 7TV edge case (a
set group whose parent has no visible emotes — 7TV sets also carry
`baseUsername`).

Two related fixes in the same commit: discord set rows showed the
generic "n emotes | saved" meta because the discord branch only fired on
`isDiscordMediaScope`, which nothing sets (`shouldRenderDiscordMediaTree`
returns false) — the check now also accepts `sourceType === 'discord'`.
And the scope tree CSS is compact (34px rows, 9px radius, transparent
borders, dividers between server groups) instead of a stack of chunky
cards.

Harness note: the scope functions live inside popup.js's
`DOMContentLoaded` callback, so `repro-scope-tree.js` slices them out by
source position (2-space-indented `function NAME(` declarations) and
evals them with a minimal DOM stub. Verified 16/16 (discord headers +
metas, twitch regression, 7tv orphan set). Live check: open
`chrome-extension://<id>/popup.html` in a tab, Discord chip, open the
drawer — every Emojis/Stickers row must sit under its server name.

## Compact layout: the popup is already at max size, so stack tighter (v1.3.13)

The popup is 800x600 and that IS the browser maximum for extension
popups (Chrome/Edge cap) — it cannot grow. When the user asked for a
bigger popup, the answer was compaction, not a bigger window. He also
rejected the two alternatives offered (drawer as overlay, full-tab
pop-out), so the fix is pure CSS tightening.

Measure first, then compact precisely that much — live numbers with
real data (3 Discord servers, 775 items, 30 per page), before the fix:

- Default view (drawer closed): pane 518px tall, content 590px —
  72px overflow, the "little scroll" the user felt.
- Drawer open: drawer content 486px against a 238px cap — 250px of
  internal scroll; pane overflow 320px.

What changed: header padding 8->6, tab buttons 36->32px, pane padding
10/16->8/8, deck padding 10->8, toolbar margin 8->6, emote preview
48->38px, card padding 5->4, grid gap 5->4. The drawer rows went
single-line (`.scope-row-main` is now a flex row: title left, meta
right, no second line) and the drawer cap went 238->360px so the full
tree fits. After: closed pane scrollH == clientH (526 == 526, exactly
0 overflow), drawer scrollH == clientH (336 == 336, 0 internal
scroll), all three servers visible in one screenshot.

Two things to remember:

- The drawer-open pane STILL scrolls (drawer 336 + results 398 cannot
  both fit in a 526px pane) — that is expected, not a bug: the drawer
  is a picker, results are browsed after it closes. Do not "fix" it by
  shrinking the drawer back down; the drawer showing every server
  without its own scrollbar is the point.
- Budget from live measurement, not from CSS reading: the first pass
  landed 2px short (528 vs 526) because the search box measured 42px
  against a 36px min-height and no rule explains the extra 6px. The
  padding shave (5->4px on `.emote-item`, -10px over 5 rows) closed
  it. Always re-measure after a compaction pass; never trust the
  arithmetic alone.

## Telegram TGS: a missing native host must degrade, not fail (v1.3.14)

`Rndomxts_by_fStikBot` (animated custom-emoji pack) imported 0 items
with "could not convert them with the native helper". Root cause: the
native host `com.mojify.tgs_host` was never installed on the laptop —
no registry keys under Chrome/Edge `NativeMessagingHosts`, even though
the host files sit in the clone and node 24 + ffmpeg 9 are both on
PATH. `connectNative` fails, every sticker skips.

Two code gaps made a missing host a total failure:

- The TGS catch path in `fetchTelegramStickerBlob` returned
  `{skipped: true, reason: 'animated'}` without trying the thumbnail
  fallback (`fetchTelegramThumbnailFallback`) that the non-TGS path
  already uses. Now it tries the static preview first and only skips
  when there is no thumbnail either.
- The per-sticker `conversionError` was dropped in the import loop's
  skipped branch, so the final toast could not name the reason. Now
  the first conversion error is kept, and when the import ends with 0
  items and all skipped animated, a host-not-found error says the
  helper is not installed and points at
  `native/telegram-tgs-host/install-native-host.ps1`.

Harness note: `~/workspace/mojify-board/repro-tgs-fallback.js` loads
the real background.js in a vm (same pattern as
repro-discord-errors.js) with stubbed fetch, `chrome.runtime.
connectNative` (host missing = disconnect with lastError "Specified
native messaging host not found", host present = chunk + complete),
Blob and FileReader. Verified 14/14: preview fallback with and
without thumbnail, conversion happy path, full import both ways, and
the error naming the installer.

Installer note: `install-native-host.ps1 -Browser Both` builds a C#
`.exe` launcher with Add-Type; on this laptop that build fails
("assembly types 'ConsoleApplication' ... not currently supported")
and it falls back to the `.cmd` shim — the registration still works
and the self-test (`node mojify-native-host.js --self-test`) renders
60 frames to lossless WebM. The `.cmd` fallback is an accepted path,
not a broken install — verify with the self-test and a real import
instead of re-running the installer.
