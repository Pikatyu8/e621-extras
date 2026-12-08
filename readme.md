# e621 extras (EN)

Browser extension and userscript for e621.net and e926.net. The toolkit automates routine cataloging and browsing tasks: protecting blacklist rules from accidental changes, visualizing post parent-child trees, previewing media on hover, analyzing image metadata for AI generation, managing advanced tag scripts with rate-limit protection, and inspecting user edit histories.

### Features

#### Blacklist Rule Protection
Locks selected blacklist rules against accidental toggling or deletion across the site interface. Right-clicking any rule in the sidebar or inline blacklist panel protects or unprotects it while preserving server order and its current enabled/disabled state. Protected rules are grouped visually in a bordered container, cannot be toggled via left-click, hotkeys, or `Disable/Enable All Filters`, and display a `protected blacklisted` overlay on hidden posts (while keeping click-to-reveal functional). In both the Quick Edit Blacklist dialog and User Settings (`/users/settings`), protected rules are separated from the editable textarea into a read-only `Protected` side panel and automatically restored at their original relative positions on save. Can be toggled globally in the popup `BLCK` tab (`Enable Tag Protection`).

#### Interactive Post Tree Viewer
Traverses parent-child relationships recursively up to the root ancestor and down through all child branches. The viewer opens in a modal window where posts are grouped by generation and linked by smooth vector paths that highlight on hover. The entire tree can be exported as structured JSON or as a standalone SVG file with preview images embedded by the background service worker. The modal can be launched directly from parent/child notices on post pages or via post ID lookup in the extension popup.

#### Media Hover Zoom
Displays enlarged images and videos (WebM, MP4) directly over thumbnails while holding Shift, eliminating the need to open post pages. Allows toggling between sample-grade previews and full-resolution files. A configurable frame-rate limiter (`Tracking FPS`) reduces cursor tracking overhead on low-end machines. Browser `title` tooltips are temporarily hidden while zoom is active to keep the view unobstructed.

#### Staff AI Heuristics
Inspects image headers on post pages (`/posts/:id`) by fetching up to the first 512 KB of supported files (`png`, `jpg`, `jpeg`, `gif`) through the background service worker. Parses PNG metadata chunks (`tEXt`, `zTXt`, `iTXt`, `caBX`, `eXIf`) and JPEG markers (comments, EXIF, XMP, and C2PA segments) to score signals from AI generators and generation parameter tokens while accounting for camera EXIF data. Displays the analysis result in the post information sidebar (`AI Check`), flags untagged posts with suspected AI metadata, and provides quick actions to add `ai_generated`, copy the detection reason, or inspect extracted prompt/metadata text.

#### Advanced Tag Scripts and Presets
Integrates into the native mode selection box (`mode-box`) across search and pool pages (`Tag Script (extension)`). Offers 9 independent script slots accessible via keyboard keys 1 through 9. Complete slot configurations can be saved, loaded, and deleted as named presets. Active script state is isolated per browser tab using `sessionStorage`, preventing conflicting overwrites across parallel windows.

#### Sticky Keys Mode
Combines multiple tag scripts into a single patch request. When enabled, number keys toggle slots on and off; clicking a post thumbnail applies the combined diff of all selected scripts at once. Pressing Escape deselects all active slots.

#### Tag Script Queue for Hourly Limits
Protects batch-editing workflows against the server limit of 150 edits per hour. If a rate limit (HTTP 429 or edit-related 403) is encountered, edits are redirected to a local queue and slot release times are calculated from `/post_versions.json`. Thumbnails display diagnostic outlines: yellow for queued posts, green for successfully updated posts, and red for locked or deleted items.

#### Queue Management Page (/posts/timeouted)
A dedicated interface accessible at `/posts/timeouted` on supported domains. Renders queued posts with diff previews, metadata, and a countdown timer indicating when the next edit slot becomes available. Includes controls for manual processing and queue clearing. A background service worker tracks timeouts and initiates queue processing once limits expire.

#### Ctrl Preview Tooltip
Renders a floating tooltip near the cursor showing all tag changes staged by the active script or combined sticky slots. Tag names are syntax-highlighted according to site categories (artists, characters, species, meta tags, and commands). Supports both hold-to-view and toggle (Sticky Preview) modes. The tooltip automatically shifts to the opposite side of the cursor when Hover Zoom is active to avoid interface overlap.

#### Specific Post Edits Filter
Embeds a query panel on user profile pages for granular revision tracking. Allows filtering an editor's history by tags present in the post, tags added, or tags removed, with support for standard search operators. Includes an automated counter that tallies matching revisions via the API in real time.

#### Tag Update Statistics
Adds an interactive analytics dashboard to user profiles for inspecting an editor's complete tag contribution history. Fetches and aggregates all post revisions via cursor-based pagination, allowing users to sort tags by most frequently added, most removed, prevalence across updated posts, or recency, complete with native category color coding. Includes live progress tracking, instant tag search, category and upload/edit scope filters, direct links to filtered revision queries, and CSV export.

#### Additional Interface Options
The popup menu includes options to permanently suppress native thumbnail `title` tooltips, display the uploader's name with their rank styling in the post information sidebar, toggle Staff AI Heuristics, enable or disable blacklist rule protection, adjust cursor tracking FPS, and toggle verbose toast notices. Clicking the version label in the popup footer opens the extension info/flags view with a link to the repository.

### Controls and Shortcuts

Keys 1 through 9 switch the active tag script slot or toggle individual slots in Sticky Keys mode.

Holding Shift over a thumbnail activates Hover Zoom.

Pressing or holding Ctrl displays the tag script diff preview tooltip.

Right-clicking a rule in the Blacklist panel toggles protection for that rule.

Escape clears all active selections in Sticky Keys mode and closes open modal dialogs.