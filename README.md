# Meet the Frontend – Live Preview Panel

Meet the Frontend – Live Preview Panel adds a movable, resizable frontend preview to WordPress's post Block Editor, classic editor, taxonomy term editor and revision browser. See unsaved changes while editing, or browse saved revisions without restoring them. Your theme and plugins render the preview through WordPress's normal frontend rendering.

## Requirements

- WordPress 6.9 or later.
- PHP 8.3 or later.
- Permission to edit the post or term. Post live previews require a saved post in a frontend-viewable post type; term previews require an existing term with a public archive. Live previews don’t require WordPress revision history.
- The editor and frontend on the same origin: matching protocol, domain and port. A browser with ES modules is required; live editing also needs authenticated WordPress REST requests and Web Locks in a secure context (HTTPS or a trusted local development address).

ACF, Timber and Yoast SEO integrations are available when those plugins or libraries are present; they are not required for basic use.

## Installation

1. Place a source checkout in `wp-content/plugins/meet-the-frontend-live-preview-panel/` and run `npm ci && npm run build` from that directory.
2. Activate **Meet the Frontend – Live Preview Panel** under **Plugins**.
3. Open a post, page or supported custom post type in the Block Editor or classic editor. Save new posts as drafts first. For a category, tag or public custom taxonomy term, open its **Edit** screen.
4. Open the live preview and edit a supported field. Use WordPress's normal **Save**, **Update** or **Publish** controls to save your work.

Installable packages already include the built assets. GitHub's automatic source ZIPs, like a checkout, require a build.

## Usage

In the Block Editor, choose **View → Show live preview** to open the floating panel without closing Settings. In the term editor, **Live Preview Changes** sits above the **Name** field. In the classic editor, choose **Live Preview Changes** below the native Preview button in the Publish box. The chevron collapses the preview without stopping updates. Choose **Preview options → Close live preview** to stop them.

Desktop, Tablet and Phone presets and the Zoom control let you inspect different viewport sizes. **Preview options** includes window placement, fullscreen, **Keep on top** (Picture-in-Picture) where supported, and **Scroll to my changes**. Floating layout and viewport preferences are stored per user.

On the classic Revisions screen, the panel follows the right-hand **To** selection without restoring it. It opens by default and shares the editors’ visibility and layout preferences. Use **Preview revision** next to **Go to editor** to reopen it. If WordPress opens Visual Revisions in the Block Editor, choose **Open classic revisions screen** in its Settings sidebar first. See [detailed usage](docs/usage.md) and the [listing FAQ](readme.txt) for control behavior and troubleshooting.

## Limitations

- Term previews show unsaved **Name**, **Description**, and supported **ACF field** edits on the term archive. Slug, parent, post assignments and raw term metadata stay saved until you click **Update**.
- Both post editors preview title, content, excerpt, author, publication date/time, taxonomy assignments, featured-image changes, existing template selections and supported post-local ACF fields. Themes and plugins can [opt in registered post metadata](docs/integrations.md#custom-post-fields). The Site Editor, edits to template contents, and unsaved separate entities such as synced patterns are not supported.
- The Timber integration supports post previews, including changes to taxonomy assignments. On term archives, it also previews the current term’s name and description in Timber’s standard term objects. Custom term classes and raw WordPress lookups can still show saved values.
- The Yoast integration previews the effect of unsaved primary-term selections on post breadcrumbs, and unsaved term names in default archive breadcrumbs. It does not preview SEO titles, meta descriptions or analysis scores.
- Live updates use separate internal preview revisions, not the saved post or WordPress's recovery autosave. Native saves and autosaves continue normally. The panel does not publish changes or provide crash recovery or collaborative editing.
- Historical content uses the current theme, styles and global settings. Missing historical fields cannot be reconstructed; revision previews are not complete historical site snapshots.
- Site and browser embedding restrictions still apply. The preview is not sandboxed: same-origin frontend scripts can access the editor. Use trusted theme and plugin code, and do not weaken security policies to force embedding.

Check your intended workflow on staging, including any optional integrations. Deactivation retains preview data and preferences. Uninstalling through WordPress removes internal preview revisions and the plugin's server-stored preferences, not saved content, normal revisions or recovery autosaves. Temporary term previews expire automatically.

## Development

See [Commit Checks](.github/workflows/commit-checks.yml) for the development toolchain, test commands and disposable WordPress fixture setup. For release and listing jobs, see [GitHub Actions](.github/workflows/). For the supported theme and plugin hooks, see [Integrations](docs/integrations.md).

## License

GPLv3 or later. See [LICENSE](LICENSE).

Bundled icons are an unchanged subset of [`@wordpress/icons`](https://github.com/WordPress/gutenberg/tree/trunk/packages/icons) by the WordPress Contributors, licensed GPL-2.0-or-later.
