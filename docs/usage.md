# Usage

In the Block Editor, choose **View → Show live preview**. The floating panel
stays open while you switch between **Post** and **Block** settings. WordPress's
**Preview in new tab** action remains separate. **Preview options → Close live preview** stops live updates and
returns focus to **View**, or to the editing area in **Distraction free** mode.
On narrow screens, use the floating **Live preview** button instead. Closing
returns focus to that button.

In the classic editor, choose **Live Preview Changes** below WordPress's Preview
button in the Publish box. WordPress's own Preview control still opens its
normal new-tab preview. **Preview options → Close live preview** stops live updates
and returns focus to **Live Preview Changes** without discarding your edits.

Use the chevron to collapse the preview without stopping live updates.
Click the collapsed bar to reopen it. On desktop, drag the bar sideways to
dock left, center or right, down to span the editor as a collapsed drawer,
or up to open a floating preview. Drag the collapsed drawer’s title sideways
to return to a compact bar. With the chevron focused, use the corresponding
arrow keys for the same actions.

Drag an open window by its titlebar. When the window reaches the bottom of the
editor, move left, center or right to choose a dock. Keep dragging down until
the full-width **Bottom drawer** target appears. In the Block Editor, you can
release over Meta Boxes or the status bar; the drawer stays above them.
Press Escape to cancel. You can also choose **Preview options → Move preview to → Bottom drawer**.
Choose **Preview options → Update preview** for a manual update in the drawer.
On desktop, drag its centered handle or top edge to resize it, or pull it all the
way down to collapse it. Pull the handle up to reopen it. With the handle focused,
use Up and Down to resize or Enter to collapse and reopen. Drag the title to
detach it, or focus the chevron and press Up to float or Left or Right to dock.
In Classic Editor, the term editor and classic Revisions, the drawer starts at 40% of the
available height, leaves the admin menu accessible and adds room to scroll
the last field or change above it. In the Block Editor the drawer leaves room
to scroll to the final block above it. It temporarily collapses as the Meta Boxes
pane grows. If even the collapsed bar no longer fits, or a sidebar covers the
canvas, the preview hides until there is room again. This does not close the
preview or change your saved layout.

On screens up to 600 CSS pixels wide and touch devices without a fine pointer,
the preview uses a full-width sheet. Swipe up on the header to expand it or
down to collapse it. Tap the collapsed header to reopen it. The chevron and
expand buttons provide the same controls without swiping. The sheet does not
replace your saved desktop layout. With **Remember size and position** enabled,
manual collapse and expansion are remembered separately for the desktop panel
and the touch sheet. Temporary collapse for the keyboard or Meta Boxes does not
change these preferences.

Resize the window from usable borders and corners. Edges pinned to a dock stay anchored. The move grip and keyboard resize
control respond to arrow keys, with Shift for larger steps. Opening with the
keyboard moves focus to **Preview options** without trapping it.
In the post editors, WordPress's native **Preview** button keeps the panel and its last frame visible,
waits for outstanding live writes, and normally resumes live updates afterward.
It retains WordPress's normal behavior, including saving changes to your own drafts.
**Save**, **Update** and **Publish** also keep an open panel and its last frame visible
while live writes drain and WordPress validates and submits the form. Live updates
pause during this action and resume if browser, WordPress or ACF validation rejects
it. Classic saves use WordPress's normal editor reload. Block Editor saves and
autosaves keep the editor open, wait for any legacy meta-box saves, then resume
previewing against the acknowledged saved state. An explicitly closed panel stays
closed. If the saved state has changed or cannot be confirmed, the panel keeps the
last preview and asks you to reload the WordPress editor page to restart live
preview. The panel does not prevent WordPress from saving.

- **Preview options** uses native WordPress controls, with **Preview window** for display actions and **Settings** for remembering and scrolling options. **Move preview to** saves a preferred bottom-left, bottom-center, bottom-right or drawer placement, even when layout remembering is off. Dragging freely clears the active dock selection without erasing the preferred preset. Resizing keeps the selected dock. **Reset preview window** restores the default 480 × 393 px panel, compact, bottom-right and saves that preset without changing whether layouts are remembered. **Use full screen** and **Keep on top** (Picture-in-Picture) appear where available. The remembering, scrolling and reset actions include short, visible explanations. There is no separate new-tab action; WordPress’s normal Preview button is unchanged.
- **Keep on top** appears only in browsers that support Document Picture-in-Picture, not just video PiP. Its tooltip explains: “Open the preview in a separate Picture-in-Picture window.” Its icon-only shortcut sits inside the preview's bottom-right corner, fading in only when the pointer is near the button, or appearing immediately on keyboard focus. It stays visible on devices without hover, and reduced-motion settings disable the fade. The pop-out uses the browser's native **Back to tab** and close controls to return inline. **Update preview** stays visible in the pop-out header, including its loading indicator. Its **⋮** menu can close the live preview entirely. A normal WordPress page reload closes PiP; use the same **Keep on top** action to open it again. There is no PiP persistence or reload-specific behavior.
- **Desktop**, **Tablet** and **Phone** use a native WordPress toolbar with pressed states and arrow-key navigation. Their representative viewports are 1280 × 800, 768 × 1024 and 390 × 844 CSS pixels. Clicking a different device selects it; clicking the already selected Tablet or Phone button rotates it between portrait and landscape. Desktop stays in landscape. The selected Tablet or Phone icon turns with the orientation and its tooltip names the next action. Tablet and Phone each remember their own orientation; there is no separate rotate button. Switching devices or rotating never resizes the panel. This sizes the viewport, not the device, user agent or touch capabilities. If **Scroll to my changes** brought an element into view and switching or rotating moves it off-screen, the preview brings that same element back into view in any zoom mode. In **Fill width** and **Choose zoom**, it can also pan the canvas when the element is clipped by the panel. It makes no follow adjustment if the element stays visible, you already scrolled or panned away, or the new layout hides or replaces it. When following an edit across a switch, the preview skips the zoom animation and lets the new layout render before deciding whether to adjust the scroll position. Manual scrolling or panning still takes priority. Visibility is best-effort: the preview accounts for scroll containers and samples fixed or stuck elements to find usable space. If it finds no useful place to show the edit, it keeps the scroll position. It never dismisses theme overlays.
- **Zoom** combines fitting and magnification in one native WordPress popover. **Auto** (the default) fits the whole viewport for every device and orientation, capped at screen-pixel 1:1 (100%), so only the webpage needs scrolling. Auto stays selected while adapting to the device, orientation, available space and displaying-window DPR. **Fit to panel** fills the available area while keeping the whole viewport visible; **Fill width** fills its width without shortening or stretching the iframe height. Both can enlarge beyond 100%. A **Zoom mode** radio group makes the active choice explicit, with a short, plain-English explanation for each mode. **Choose zoom** reveals a native **Zoom (%)** slider and number field accepting whole percentages from 10 to 400, including 80% and screen-pixel 1:1 at 100%; a fixed percentage stays fixed when the panel is resized. Selecting a mode applies it without closing the popover; the percentage field stays hidden for fitting modes. The native number field clamps out-of-range numbers to 10–400; empty and fractional values are not saved. Enter closes a valid custom value; Escape closes the popover and returns focus to Zoom. The closed control shows only the selected mode name. The adjacent readout shows the device, viewport dimensions in CSS pixels and current zoom, such as **Desktop (1280 × 800) · 75%**. The last custom percentage is retained when switching back to fitting; the earlier capped whole-screen preference is restored as Auto.
- All zoom modes keep the selected CSS viewport dimensions fixed: panel resizing and zoom never change media queries, text wrapping, `vh` units or viewport proportions. At an exact 100%, each viewport CSS pixel occupies one physical screen pixel, using a CSS transform of `1 / devicePixelRatio`. Computed fitting percentages are rounded for display; the **100% = pixel for pixel.** note defines the 100% reference rather than describing every current zoom. DPR is detected automatically from the displaying window, including PiP's own window, and shown as two always-visible, read-only lines at the bottom of the Zoom popover, without a heading or collapsible section. Monitor changes and browser zoom update it automatically; a device preset never selects a device DPR. This is screen-pixel 1:1 sizing, not calibrated handset dimensions in centimetres or device-DPR emulation. If the viewport extends beyond the canvas in Fill width or Choose zoom, use the outer canvas's scrollbars, or Tab to the canvas and use the arrow keys. Choose zoom can need navigation on both axes; Fill width needs only vertical navigation. The webpage keeps its own scroll position inside the iframe. Verified HTML previews use native scroll containment, so reaching a webpage boundary does not move the canvas; unverified and browser-native output is left untouched. Empty canvas around the preview is expected. These controls work in the floating panel, expanded view, fullscreen and PiP; narrow footers wrap rather than clip.
- First load and no-frame recovery use a centered native Placeholder. Once a preview is visible, progress appears only in the toolbar, where a spinner appears before the drawer title or replaces **Update preview** in a floating window. If an update can be retried, **Try again** and **Update preview** both retry it. Problems with a retained preview appear below the header without covering the preview. Unresolved problems remain visible; incidental window-operation notices can be dismissed.
- **Remember open or closed** is on by default and shared across editors and classic Revisions. Turning it off starts the preview open on each new screen load. Viewport, zoom mode, custom percentage, device orientations, **Scroll to my changes** and floating layout preferences are stored per user across screens. Preferences remain after deactivation; uninstalling through WordPress removes the plugin's server-stored preferences.
- **Remember size and position** is on by default. It restores compact dimensions, custom placement or responsive docking, the shared panel/launcher anchor and expanded/compact mode. The initial layout is 480 × 393 px, compact, bottom-right. Turning remembering off leaves the current layout untouched and discards its saved geometry; subsequent screen loads start with the default compact size at the preferred **Move preview to** preset. Moving, resizing or expanding then lasts only for the current page; closing and reopening without reloading keeps that layout. Re-enabling saves the current layout rather than reviving an older one. Restored layouts fit inside the current window without overwriting preferred bounds; fullscreen and PiP are never reopened automatically.
- **Scroll to my changes** is on by default. It combines submitted editor-value changes, HTML captured before frontend scripts and the loaded DOM to identify changed content, structure and attributes without theme-specific mapping. Matching old → new values strengthen candidates, including script-rendered content; missing literal matches do not reject conditional or transformed output. Whitespace-only edits can be followed when they change the rendered text, such as a missing word separator or an extra space in preformatted text. A normal trailing space that the browser collapses does not trigger a scroll. A match to both submitted values outranks a one-sided match, and either outranks output alone. Without an input match, content and structure take priority over presentation. Equally supported input matches on different elements keep the scroll position even if the changes are of different types. Non-content regions, including Xdebug diagnostic tables, are excluded by default without hiding their output. The PHP [comparison exclusion filter](integrations.md#preview-comparison-exclusions) can extend or replace that complete policy. After identifying a change, following opens enclosing native `<details>` bodies and reveals `hidden="until-found"` containers through their `beforematch` notification contract. Visible disclosure headings and wrappers do not open their own bodies. Native exclusive groups may close another item, and frontend handlers still run. After one bounded rendering opportunity and an immediate owner-state flush, the plugin scrolls once; this is not a readiness guarantee for late initialization, transitions or lazy content. Ordinary hidden or unrelated display-none containers block native activation along that path; following instead uses the nearest visible ancestor, which may be a broader container. Custom accordions/tabs are not activated through guessed controls, ARIA attributes, clicks, focus or URL fragments. After dragging an ACF Flexible Content row in the Classic Editor, the preview can follow the moved section when its order and unique text (or the alt text of an unchanged image or video poster) confirm the move. A generated page index can reorder or renumber without blocking this when its fragment links demonstrably mirror the same move. A second rendering, such as a dropdown, also needs matching labels and destinations. Independent changes or ambiguous destinations still keep the scroll position. For an empty row such as a spacer, the preview can instead follow the new boundary with its neighbor after a move across one or more sections. It verifies every crossed section by unique unchanged text and checks that the reordered range stays adjacent and vertically ordered. Identical spacers elsewhere on the page do not prevent following. If the preview cannot verify the move or locate the boundary, it keeps the scroll position. If a replacement or reorder is clearly confined to one surviving container, such as a form with new fields or a reordered gallery, the preview can follow that container without guessing which child changed. Adding, removing, or reordering images in a Classic Editor ACF gallery can follow its rendered region, even when it has no heading or renders multiple lists (such as slides and thumbnails). The preview looks for the submitted change in one local region and leaves the gallery’s track alone. If a target is clipped or scrolling to it could move a widget’s internal viewport, the preview can follow the container instead. Equally corroborated locations retain position rather than letting visibility decide which one was edited. An edit already visible in the panel keeps the restored position. If a zoom mode clips an edit that is otherwise in view, only the canvas pans. If the edit is partly clipped inside the page or covered by a fixed or stuck element, the page scrolls only enough to reveal it where there is room. For off-screen edits, shorter changes still land around the upper third of the preview when there is room, and changes too tall to fit are shown from their beginning. Following scrolls smoothly regardless of theme scroll settings, or instantly when reduced motion is preferred. Restoring the previous position is always instant. Theme-owned opening animations remain the theme's responsibility. Detection and viewport visibility remain best-effort; disable following to retain manual positioning and skip comparison snapshots. Turning following on refreshes the preview once to establish a baseline while retaining position. Once the preview is ready, further edits can be followed.

Dragging or resizing keeps the last preview visible. The panel loads the latest
update after you release it without delaying WordPress Save. Scroll following
checks the new content in small steps so input can run between them. A newer edit
replaces the pending check, and scrolling the preview yourself takes precedence
over following the edit.

### Taxonomy terms

Open the full **Edit** screen for an existing category, tag or public custom
taxonomy term, then click **Live Preview Changes** above **Name**. Edit **Name**,
**Description** or a supported **ACF field** to see the change on the term archive
as your theme renders it. **Preview options → Close live preview** closes the panel and returns focus to the button.
The public archive stays unchanged until you click WordPress's **Update** button.

The panel is not available in Quick Edit or when adding a new term. It uses the
saved archive URL, slug, parent and post assignments. Native archive headings,
Term Name and Term Description blocks, and standard Timber term objects show the
matching term edits. Yoast’s default archive breadcrumb shows the updated name;
custom breadcrumb titles stay saved. ACF fields preview through ACF’s normal reads
(such as `get_field()` or Timber’s `term.meta()`). Raw `get_term_meta()` reads,
third-party ACF field types and behavior that runs on save aren’t previewed. Term
previews don’t require post revisions and their temporary data expires after 15 minutes.

### Posts page

If you assign a page as the **Posts page** in **Settings → Reading**, the panel
shows the normal posts index in both live and revision previews. The posts list
stays unchanged, while page fields used by the theme, such as the archive
heading, can show the preview values. The panel does not add the page body or
other fields that the theme does not display. WordPress’s own Preview button is
unchanged.

### Revision browser

The panel supports the classic Revisions screen (`wp-admin/revision.php`), not
Visual Revisions inside the Block Editor. If you’re in Visual Revisions, open its
**Settings** sidebar and choose **Open classic revisions screen** for the selected
revision. Classic Revisions opens the preview by default and respects the same
visibility and layout preferences as the editors. If closed or collapsed, select
**Preview revision** next to **Go to editor** to reopen it.
While you browse Visual Revisions, the live panel is hidden and
its updates are paused. Returning to editing restores the panel if it was open.
A popped-out panel returns to the editor window.

**Preview options → Close live preview** closes it. The comparison keeps its full width whether the preview is open
or closed. The panel follows the selected right-hand **To** revision when using
the slider or Previous/Next buttons. Comparing two
revisions still shows one frontend preview: the To version, not a visual diff.
The caption identifies the displayed revision by date and author; it retains the
previous identity until a replacement loads.

Browsing previews does not restore revisions, update saved content, create internal
preview revisions or replace recovery autosaves. WordPress's comparison and Restore
controls remain unchanged. Revision previews do not acquire the editor's live-write
lock, so they can run alongside an editor preview.

Historical title, content, excerpt, revision-enabled post metadata and stored ACF
values come from the selected source. The current-post entry uses saved parent data,
not the latest autosave. Themes, styles, global settings, related content and
unrevisioned metadata remain current: this is old content rendered by today's site,
not a historical site snapshot. Fields absent from a revision cannot be reconstructed.
If a source is deleted, permission changes or its URL expires, reload the revision
browser. Embedding and theme-specific output limitations below also apply.

## Data and limitations

Live post updates write a separate internal preview revision per user and post, not the
saved parent post or WordPress's recovery autosave, and do not publish changes.
Live previews can write these snapshots even when normal revision history is disabled.
Preview revisions stay out of the normal revision history and do not trigger the
newer-autosave notice. They are reused on refresh and deleted when the parent post
is updated or permanently deleted. Existing recovery autosaves are left untouched.

Both post editors preview title, content, excerpt, author, publication date/time,
taxonomy assignments, featured-image changes, existing post template selections,
and supported post-local ACF fields. Supported values preview in Visual and Text
or Code mode. Publication dates do not change the post's scheduling or publication
state. The Classic Editor previews assignments to existing tags; a new tag will
not appear until WordPress creates it on save. Classic taxonomies with custom
save-time normalization show saved assignments. Taxonomy support covers native
term lists, Post Terms blocks and standard Timber `post.category`,
`post.categories()` and `post.terms()` reads. Direct relationship queries remain
saved. ACF meta-box values use the same field-save
integration as classic editing; ACF blocks keep their native content-save hooks,
including blocks configured to store values in post metadata.
With Yoast SEO, the Block Editor also previews native primary-term selections and
the configured taxonomy breadcrumb trail without persisting unsaved SEO data.
Themes and plugins can [opt in registered custom post fields](integrations.md#custom-post-fields).
Arbitrary metadata and edits to separate entities, including the contents of a
template, are not live inputs. Native ACF and legacy meta-box saving remains
intact; saved values become the new baseline.
When the editor switches to an unsupported entity, the panel visibly pauses without
a loading spinner and retains its last frame. Returning to the original post resumes
live updates.
WordPress's normal server autosave continues independently, including its usual
updates to your own drafts. Native REST saves carry request-specific fingerprint
receipts. A rejected REST save permits continued previewing only when a matching
receipt confirms the request didn't change saved data: even a 4xx can follow a
partial write. Failed saves never advance the baseline. Classic Preview and block-editor
legacy meta-box saves use a short-lived acknowledgement cookie containing fingerprints,
not editor content; it is cleared on completion and expires after one minute.

Conflict checks track saved post fields, term assignments, the featured image and
the page template. The editor also checks the saved rows that ACF paginated repeater
edits merge into, so an old row edit can't apply to a different row after an external
change. A change limited to saved ACF rows leaves an already prepared frame readable.
The panel also checks opted-in post metadata. If Classic's native Preview or
autosave changes a saved custom field mapped to a Classic control, reload the
editor to resume live preview against the new saved values. The native save
is not blocked. The panel does not detect concurrent changes to other raw
Custom Fields or REST metadata. Those fields still save normally in WordPress. Metadata alone outside
the conflict check doesn't pause the panel: each new snapshot starts with current
saved metadata and overlays supported unsaved edits.

- **Block Editor ACF fields:** native form serialization preserves ACF's field keys, empty values, signed field lists and paginated row changes. The optional ACF PRO datastore is respected when already enabled; the plugin never enables it or changes Gutenberg's edited metadata to prepare a preview. After a native meta-box save, previewing keeps its last frame and shows the toolbar spinner until ACF replaces its paginated rows. If the rows don't arrive, the panel asks you to reload the editor page; it never resets row markers or assumes a delay is sufficient. Live preview storage is not recovery storage: legacy meta boxes are not sent by Gutenberg's native autosave, and ACF datastore recovery behavior remains ACF's responsibility.
- **Classic live ACF fields:** support depends on compatible field and revision APIs; not every field type has been verified. Paginated repeaters use ACF's native row merging to preserve unloaded saved rows and edits retained across pages. If native Preview saves draft repeater additions, deletions or reordering, the panel retains its last frame but requires an editor reload: ACF's remaining row changes still refer to the old saved order. Reload the editor page before saving again.
- **Excerpt rendering:** core's native Post Excerpt block uses the authorized preview excerpt, or generates one from preview content when it is cleared. The same adaptation supports selected saved revisions while preserving other-post contexts, native filters, excerpt length and read-more links. It is scoped to core's native registered renderer: custom renderers and other theme/plugin reads that reload saved posts by ID are not adapted automatically. Native WordPress Preview outside the panel remains unchanged, including its stale published-post excerpt behavior reproduced on WordPress 6.7 and 7.1.4.
- **Frontend output:** your theme and plugins determine the result, including redirects and browser-native output such as PDFs. When the panel can confirm a redirect to another HTML page on the same site, it shows that page with a note above it. For published posts, pages, and other viewable post types, the first recognized preview also starts a separate check of the saved public URL without editor cookies. It shows the first HTTP redirect, if confirmed and if the preview itself did not redirect. This check runs once per editor load and never visits the redirect destination. Reload the editor to check again after changing the public link or routing. Drafts and browser-script redirects are not checked. Scroll restoration and change-following only apply to recognized HTML previews. Changes made only through stylesheets or frontend state may be missed; dynamic output at load can introduce unrelated differences. PDF page, zoom and scroll state may reset on refresh.
- **Isolated editors:** authorized HTML previews opt into an isolated Block Editor's `Document-Isolation-Policy` when the frontend is not already isolated, preserving document access for scrolling without disabling core's client-side media processing. Existing frontend isolation policies are retained. Cross-origin subresources follow the resulting policy. Non-isolated screens do not request it.
- **Password-protected posts:** the panel shows the unlocked content to editors in live and revision previews without entering the post password. The public page still requires its password. To test the password form itself, use the normal frontend page in a separate tab; the panel blocks form submissions.
- **Preview interactions:** links can run their frontend click handlers. For link clicks it can observe, the panel cancels the browser’s default action except for HTML links that jump to a fragment in the current preview. It cannot see links inside closed shadow roots. Handlers that skip canceled events may still ignore blocked links. The panel still blocks form submissions when it receives the browser’s normal submit event.
- **Trusted code only:** the preview is not sandboxed. Frontend scripts can still navigate or send requests, and same-origin scripts can access the editor. Use trusted theme and plugin code.
- **Embedding:** the preview URL must use the same scheme, hostname and port as the editor. If WordPress provides a preview URL at a different address, the panel explains why it can’t load it. This does not change the public link. Site and browser restrictions still apply. Do not weaken them to force embedding; use WordPress’s normal **Preview** button when needed. **Preview updated** reports a document load, not verified content or publication.
- **Multiple tabs:** **Use preview here** switches preview ownership between editor tabs after pending writes finish. Fields are not copied or merged. If the post changed after the receiving tab opened, the active preview keeps running. A Block Editor tab with no unsaved changes can offer **Reload and switch preview**; the panel does not reload tabs with unsaved edits or fields it cannot check. A WordPress edit lock must be handled through WordPress. Coordination is limited to the same browser, not other browsers or devices; this is not a collaborative editing tool.

## Uninstall

Deactivation keeps preview data and preferences. Uninstalling through WordPress
removes the plugin's internal preview revisions and their metadata, plus only its
namespace in persisted user preferences. On multisite, cleanup covers all sites.
Saved posts, normal revisions, recovery autosaves and unrelated preferences are
preserved. WordPress's browser-local preference backups cannot be directly erased
by the PHP uninstaller; cleaned server preferences receive a fresh timestamp.


[Back to README](../README.md).
