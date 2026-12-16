<?php

namespace MeetTheFrontendLivePreviewPanel;

use MeetTheFrontendLivePreviewPanel\Compatibility\Acf;
use MeetTheFrontendLivePreviewPanel\Compatibility\AcfTerm;
use MeetTheFrontendLivePreviewPanel\Compatibility\Yoast;
use WP_Post;

/** Own the shared admin window's configuration, assets, presentation and common labels. */
final class Panel
{
    private const COMPARISON_EXCLUDED_SELECTORS = [
        'script', 'style', 'noscript', 'template', 'link', 'meta', 'nav',
        '[role="navigation"]', '[aria-live]', 'input[type="hidden"]',
        // Runtime diagnostics are part of the default policy, not a special case in the matcher.
        'table.xdebug-error',
    ];

    public function __construct(
        private readonly string $file,
        private readonly Acf $acf = new Acf(),
        private readonly AcfTerm $acfTerm = new AcfTerm(),
        private readonly PreviewRowEvidence $rowEvidence = new PreviewRowEvidence(),
        private readonly Yoast $yoast = new Yoast()
    ) {
    }

    public function enqueue(string $entry, array $config, array $dependencies = []): void
    {
        if ($entry === 'classic-editor' || $entry === 'block-editor') {
            $this->acf->configureEditor($config, $dependencies);
        }
        if ($entry === 'classic-editor') {
            $this->rowEvidence->configureEditor($config);
        } elseif ($entry === 'block-editor') {
            $this->yoast->configureEditor($config);
        } elseif ($entry === 'term-editor') {
            $this->acfTerm->configureEditor($config, $dependencies);
        }
        $postId = (int) ($config['postId'] ?? 0);
        if ($postId && PublicRedirect::isAvailable(get_post($postId))) {
            $config['publicRedirect'] = [
                'endpoint' => PublicRedirect::endpoint($postId),
                'nonce' => wp_create_nonce('wp_rest'),
            ];
        }
        /**
         * Exclude non-author output from change detection. Return an empty array for no exclusions.
         *
         * @param string[] $selectors Complete list of CSS selectors, including defaults.
         * @param string   $screen    classic-editor, block-editor, revision-browser or term-editor.
         */
        // Mtflpp is the plugin's public hook prefix; Plugin Check does not infer slash-delimited prefixes.
        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound
        $selectors = apply_filters('Mtflpp/previewComparisonExclusions', self::COMPARISON_EXCLUDED_SELECTORS, $entry);
        $config['comparisonExcludedSelectors'] = is_array($selectors) && !array_filter(
            $selectors,
            static fn ($selector): bool => !is_string($selector) || trim($selector) === ''
        ) ? array_values($selectors) : self::COMPARISON_EXCLUDED_SELECTORS;
        $asset = require dirname($this->file) . '/build/' . $entry . '.asset.php';
        wp_enqueue_style(
            'meet-the-frontend-live-preview-panel',
            plugins_url('build/' . $entry . '.css', $this->file),
            ['wp-components'],
            $asset['version']
        );
        wp_enqueue_script(
            'meet-the-frontend-live-preview-panel',
            plugins_url('build/' . $entry . '.js', $this->file),
            array_merge($dependencies, $asset['dependencies']),
            $asset['version'],
            true
        );
        $config['strings'] = array_merge($this->strings(), $config['strings'] ?? []);
        wp_add_inline_script(
            'meet-the-frontend-live-preview-panel',
            'window.meetTheFrontendLivePreviewPanel = ' . wp_json_encode(
                $config,
                JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT
            ) . ';',
            'before'
        );
    }

    public function render(?string $title = null): void
    {
        $title ??= __('Live preview', 'meet-the-frontend-live-preview-panel');
        require dirname($this->file) . '/views/panel.php';
    }

    /** Shared editor identity, integrity state and labels; each adapter supplies its own native inputs. */
    public function liveConfig(WP_Post $post, LivePreview $preview): array
    {
        $route = 'meet-the-frontend-live-preview-panel/v1/posts/' . $post->ID . '/preview';
        return [
            'endpoint' => rest_url($route),
            'takeoverCheck' => rest_url($route . '/eligibility'),
            'postId' => $post->ID,
            'postTitle' => $post->post_title,
            'userId' => get_current_user_id(),
            'nonce' => wp_create_nonce('wp_rest'),
            'base' => $preview->fingerprint($post->ID),
            'adminCookiePath' => ADMIN_COOKIE_PATH,
            'available' => $preview->isAvailable($post),
            'strings' => $this->liveStrings(),
        ];
    }

    public function liveStrings(): array
    {
        return [
            'takeOver' => __('Use preview here', 'meet-the-frontend-live-preview-panel'),
            'checkingTakeover' => __(
                'Checking whether live preview can switch…',
                'meet-the-frontend-live-preview-panel'
            ),
            'staleTab' => __(
                'The saved post has changed since this tab opened',
                'meet-the-frontend-live-preview-panel'
            ),
            'staleTabHelp' => __('Your edits stay in this tab.', 'meet-the-frontend-live-preview-panel'),
            'reloadTakeover' => __('Reload and switch preview', 'meet-the-frontend-live-preview-panel'),
            'takingOver' => __('Switching…', 'meet-the-frontend-live-preview-panel'),
            'switchingPreview' => __('Switching live preview to this tab…', 'meet-the-frontend-live-preview-panel'),
            'handedOff' => __('Preview is paused here', 'meet-the-frontend-live-preview-panel'),
            'handedOffHelp' => __(
                'The live preview is in the other tab. Switching it back here will pause it there.',
                'meet-the-frontend-live-preview-panel'
            ),
            'takeoverTimeout' => __('The preview hasn’t switched', 'meet-the-frontend-live-preview-panel'),
            'takeoverTimeoutHelp' => __(
                'Wait a moment and try again, or close the preview panel in the other tab.',
                'meet-the-frontend-live-preview-panel'
            ),
            'tabEdits' => __('Your edits stay where you made them.', 'meet-the-frontend-live-preview-panel'),
            'bootFailed' => __(
                'Live preview couldn’t start. Reload this editor page to restart it, or use WordPress Preview.',
                'meet-the-frontend-live-preview-panel'
            ),
            'savedPostConflict' => LivePreview::conflictMessage(),
            'stopped' => __('Live preview stopped updating.', 'meet-the-frontend-live-preview-panel'),
            'couldNotStart' => __('Live preview couldn’t start', 'meet-the-frontend-live-preview-panel'),
            'reloadEditor' => __(
                'Reload this editor page to restart live preview.',
                'meet-the-frontend-live-preview-panel'
            ),
            'conflict' => __('Live preview is open in another tab', 'meet-the-frontend-live-preview-panel'),
            'postLockedTitle' => __('Live preview is paused', 'meet-the-frontend-live-preview-panel'),
            'startPreview' => __('Start preview', 'meet-the-frontend-live-preview-panel'),
            'closeOther' => __('Close the preview panel in the other tab', 'meet-the-frontend-live-preview-panel'),
            'closeOtherHelp' => __(
                'Leave the editor tab open. Then come back here and select “Start preview”.',
                'meet-the-frontend-live-preview-panel'
            ),
            'unavailableTitle' => __('Live preview isn’t available yet', 'meet-the-frontend-live-preview-panel'),
            'unavailable' => __(
                'If this is a new post, save it as a draft first.',
                'meet-the-frontend-live-preview-panel'
            ),
            'browserTitle' => __('Live preview can’t run here', 'meet-the-frontend-live-preview-panel'),
            'browser' => __(
                'Use an up-to-date browser and open the editor over a secure connection.',
                'meet-the-frontend-live-preview-panel'
            ),
            'saving' => __('Saving in WordPress…', 'meet-the-frontend-live-preview-panel'),
            'nativePreview' => __('Preparing WordPress Preview…', 'meet-the-frontend-live-preview-panel'),
            'integrationFailed' => __(
                'A preview integration could not read your edits.',
                'meet-the-frontend-live-preview-panel'
            ),
            'nativePreviewFailed' => __(
                'Couldn’t confirm that WordPress Preview loaded. Check whether a separate browser tab shows your post.',
                'meet-the-frontend-live-preview-panel'
            ),
        ];
    }

    private function strings(): array
    {
        return [
            'title' => __('Live preview', 'meet-the-frontend-live-preview-panel'),
            'preview' => __('Preview', 'meet-the-frontend-live-preview-panel'),
            'move' => __('Move preview: drag or use arrow keys', 'meet-the-frontend-live-preview-panel'),
            'moved' => __('Preview moved', 'meet-the-frontend-live-preview-panel'),
            'resize' => __('Resize preview', 'meet-the-frontend-live-preview-panel'),
            'resizeDrawerHelp' => __(
                'Use the up and down arrow keys to resize. Hold Shift for larger steps. Enter collapses or reopens.',
                'meet-the-frontend-live-preview-panel'
            ),
            'retry' => __('Try again', 'meet-the-frontend-live-preview-panel'),
            'actions' => __('Preview options', 'meet-the-frontend-live-preview-panel'),
            'refresh' => __('Update preview', 'meet-the-frontend-live-preview-panel'),
            'close' => __('Close preview', 'meet-the-frontend-live-preview-panel'),
            'closeLivePreview' => __('Close live preview', 'meet-the-frontend-live-preview-panel'),
            'display' => __('Preview window', 'meet-the-frontend-live-preview-panel'),
            'popOut' => __('Keep on top', 'meet-the-frontend-live-preview-panel'),
            'popOutHelp' => __(
                'Open the preview in a separate Picture-in-Picture window.',
                'meet-the-frontend-live-preview-panel'
            ),
            'fullscreen' => __('Use full screen', 'meet-the-frontend-live-preview-panel'),
            'position' => __('Move preview to', 'meet-the-frontend-live-preview-panel'),
            'bottomLeft' => __('Bottom left', 'meet-the-frontend-live-preview-panel'),
            'bottomCenter' => __('Bottom center', 'meet-the-frontend-live-preview-panel'),
            'bottomRight' => __('Bottom right', 'meet-the-frontend-live-preview-panel'),
            'bottomDrawer' => __('Bottom drawer', 'meet-the-frontend-live-preview-panel'),
            'moveCollapsed' => __(
                'Drag or use the arrow keys: left or right to dock, up to float, down for the bottom drawer.',
                'meet-the-frontend-live-preview-panel'
            ),
            'moveDrawer' => __(
                'Drag or use the left and right arrow keys to dock. Drag up or press the up arrow to float.',
                'meet-the-frontend-live-preview-panel'
            ),
            'preferences' => __('Settings', 'meet-the-frontend-live-preview-panel'),
            'rememberVisibility' => __('Remember open or closed', 'meet-the-frontend-live-preview-panel'),
            'rememberVisibilityHelp' => __('Turn off to always start open.', 'meet-the-frontend-live-preview-panel'),
            'rememberPosition' => __('Remember size and position', 'meet-the-frontend-live-preview-panel'),
            'rememberPositionHelp' => __('Same size and spot next time.', 'meet-the-frontend-live-preview-panel'),
            'rememberSheetHelp' => __(
                'Keep the sheet’s collapsed or expanded state.',
                'meet-the-frontend-live-preview-panel'
            ),
            'follow' => __('Scroll to my changes', 'meet-the-frontend-live-preview-panel'),
            'followHelp' => __('Show the part you changed.', 'meet-the-frontend-live-preview-panel'),
            'reset' => __('Reset preview window', 'meet-the-frontend-live-preview-panel'),
            'resetHelp' => __('Small window, bottom right.', 'meet-the-frontend-live-preview-panel'),
            'viewport' => __('Screen size', 'meet-the-frontend-live-preview-panel'),
            'fitting' => __('Zoom', 'meet-the-frontend-live-preview-panel'),
            'zoomMode' => __('Zoom mode', 'meet-the-frontend-live-preview-panel'),
            'automatic' => __('Auto', 'meet-the-frontend-live-preview-panel'),
            'automaticHelp' => __('Show the whole screen, up to 100%.', 'meet-the-frontend-live-preview-panel'),
            'fitToWindow' => __('Fit to panel', 'meet-the-frontend-live-preview-panel'),
            'fitToWindowHelp' => __('Make the whole screen fit the panel.', 'meet-the-frontend-live-preview-panel'),
            'fitToWidth' => __('Fill width', 'meet-the-frontend-live-preview-panel'),
            'fitToWidthHelp' => __('Fill the width. May need extra scrolling.', 'meet-the-frontend-live-preview-panel'),
            'fixedZoom' => __('Choose zoom', 'meet-the-frontend-live-preview-panel'),
            'fixedZoomHelp' => __(
                'Set a percentage. May need extra scrolling.',
                'meet-the-frontend-live-preview-panel'
            ),
            'customZoom' => __('Zoom (%)', 'meet-the-frontend-live-preview-panel'),
            'customZoomHelp' => __('Choose 10% to 400%.', 'meet-the-frontend-live-preview-panel'),
            'displayInformation' => __('Display information', 'meet-the-frontend-live-preview-panel'),
            'displayDpr' => __('Display DPR', 'meet-the-frontend-live-preview-panel'),
            'pixelZoomHelp' => __('100% = pixel for pixel.', 'meet-the-frontend-live-preview-panel'),
            'rotateLandscape' => __('Turn sideways', 'meet-the-frontend-live-preview-panel'),
            'rotatePortrait' => __('Turn upright', 'meet-the-frontend-live-preview-panel'),
            'desktop' => __('Desktop', 'meet-the-frontend-live-preview-panel'),
            'tablet' => __('Tablet', 'meet-the-frontend-live-preview-panel'),
            'mobile' => __('Phone', 'meet-the-frontend-live-preview-panel'),
            'expand' => __('Make preview bigger', 'meet-the-frontend-live-preview-panel'),
            'collapseSheet' => __('Collapse live preview', 'meet-the-frontend-live-preview-panel'),
            'showSheet' => __('Show live preview', 'meet-the-frontend-live-preview-panel'),
            'compact' => __('Make preview smaller', 'meet-the-frontend-live-preview-panel'),
            'exitFullscreen' => __('Leave full screen', 'meet-the-frontend-live-preview-panel'),
            'pipFailed' => __('Couldn’t open the preview in its own window.', 'meet-the-frontend-live-preview-panel'),
            'fullscreenFailed' => __(
                'Couldn’t switch to or from full screen.',
                'meet-the-frontend-live-preview-panel'
            ),
            'windowNoticeHelp' => __('You can still use the preview here.', 'meet-the-frontend-live-preview-panel'),
            'loading' => __('Loading preview…', 'meet-the-frontend-live-preview-panel'),
            'preparing' => __('Preparing your first preview.', 'meet-the-frontend-live-preview-panel'),
            'loadingScene' => __('Setting the scene', 'meet-the-frontend-live-preview-panel'),
            'loadingHeadings' => __('Herding headings', 'meet-the-frontend-live-preview-panel'),
            'loadingPixels' => __('Shuffling pixels', 'meet-the-frontend-live-preview-panel'),
            'loadingLayouts' => __('Wrangling layouts', 'meet-the-frontend-live-preview-panel'),
            'loadingStyles' => __('Untangling styles', 'meet-the-frontend-live-preview-panel'),
            'loadingMargins' => __('Tucking in margins', 'meet-the-frontend-live-preview-panel'),
            'waitingForEditor' => __('Waiting for the editor…', 'meet-the-frontend-live-preview-panel'),
            'waitingChair' => __('Pulling up a chair', 'meet-the-frontend-live-preview-panel'),
            'waitingNotebook' => __('Opening the notebook', 'meet-the-frontend-live-preview-panel'),
            'waitingPencil' => __('Finding a pencil', 'meet-the-frontend-live-preview-panel'),
            'waitingWorkspace' => __('Warming up the workspace', 'meet-the-frontend-live-preview-panel'),
            'waitingCables' => __('Untangling cables', 'meet-the-frontend-live-preview-panel'),
            'waitingTools' => __('Setting out the tools', 'meet-the-frontend-live-preview-panel'),
            'updating' => __('Updating preview…', 'meet-the-frontend-live-preview-panel'),
            'current' => __('Preview updated', 'meet-the-frontend-live-preview-panel'),
            'redirected' => __('Followed a redirect to:', 'meet-the-frontend-live-preview-panel'),
            'publicRedirected' => __('Public URL redirects to:', 'meet-the-frontend-live-preview-panel'),
            'pausedTitle' => __('Preview paused', 'meet-the-frontend-live-preview-panel'),
            'failed' => __('Couldn’t load preview', 'meet-the-frontend-live-preview-panel'),
            'failedHelp' => __('Try loading the preview again.', 'meet-the-frontend-live-preview-panel'),
            'refreshFailed' => __('The preview couldn’t update.', 'meet-the-frontend-live-preview-panel'),
            'previousPreview' => __(
                'You’re seeing the last version that loaded.',
                'meet-the-frontend-live-preview-panel'
            ),
            'originMismatchTitle' => __(
                'Preview uses a different website address',
                'meet-the-frontend-live-preview-panel'
            ),
            /* translators: %s: Preview URL without credentials, query or fragment. Keep it on its own line. */
            'originMismatch' => __(
                'WordPress provided this preview URL:
%s

It must use the same website address as the editor.',
                'meet-the-frontend-live-preview-panel'
            ),
        ];
    }
}
