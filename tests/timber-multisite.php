<?php

/** Run with `wp eval-file tests/timber-multisite.php --user=test` on an opted-in disposable network. */

use MeetTheFrontendLivePreviewPanel\Compatibility\Timber as TimberAdapter;
use MeetTheFrontendLivePreviewPanel\LivePreview;

if (!defined('WP_CLI') || !WP_CLI || !class_exists(LivePreview::class)) {
    throw new RuntimeException('Run through WP-CLI with this plugin active.');
}
if (!is_multisite() || !class_exists(\Timber\Timber::class)) {
    WP_CLI::log('Skipping Timber site isolation checks without multisite and Timber.');
    return;
}
global $wpdb;
if (getenv('MTFLPP_TEST_UNINSTALL') !== '1' || $wpdb->base_prefix !== 'mtflpp_test_') {
    WP_CLI::log('Skipping Timber site isolation checks outside the opted-in disposable installation.');
    return;
}
require_once ABSPATH . 'wp-admin/includes/ms.php';

$check = static function (bool $condition, string $message): void {
    if (!$condition) {
        throw new RuntimeException(esc_html($message));
    }
};
$user = get_current_user_id();
$check($user > 0 && is_super_admin($user), 'Run as a network administrator.');
$network = get_network();
$adapter = new TimberAdapter();
$sites = $fixtures = [];
try {
    // Identical inserts into two fresh sites give both posts and terms colliding numeric IDs.
    foreach (['source', 'other'] as $label) {
        $site = wpmu_create_blog(
            $network->domain,
            trailingslashit($network->path) . 'mtflpp-timber-' . $label . '/',
            'Timber isolation fixture: ' . $label,
            $user
        );
        $check(is_int($site) && $site > 0, 'Could not create the fixture site.');
        $sites[] = $site;
        switch_to_blog($site);
        try {
            $saved = wp_insert_term('Saved ' . $label, 'category');
            $edited = wp_insert_term('Edited ' . $label, 'category');
            $check(!is_wp_error($saved) && !is_wp_error($edited), 'Could not create the fixture terms.');
            $postId = wp_insert_post([
                'post_title' => 'Timber site fixture: ' . $label, 'post_status' => 'publish',
                'post_category' => [$saved['term_id']],
            ], true);
            $check(is_int($postId) && $postId > 0, 'Could not create the fixture post.');
            $fixtures[] = [$postId, (int) $saved['term_id'], (int) $edited['term_id']];
        } finally {
            restore_current_blog();
        }
    }
    $check($fixtures[0] === $fixtures[1], 'The two sites must share numeric post and term IDs.');
    [$postId, $savedId, $editedId] = $fixtures[0];
    $ids = static fn (\Timber\Post $post): array => array_map(
        static fn (object $term): int => (int) $term->ID,
        $post->terms('category')
    );
    switch_to_blog($sites[0]);
    try {
        $sourceId = _wp_put_post_revision($postId);
        $check(is_int($sourceId) && $sourceId > 0, 'Could not create the preview source.');
        update_metadata('post', $sourceId, LivePreview::TERMS_META, ['category' => [$editedId]]);
        $adapter->bindPreview($postId, $sourceId);
        $preview = \Timber\Timber::get_post($postId);
        $check($ids($preview) === [$editedId], 'The source site must see the preview term.');

        switch_to_blog($sites[1]);
        try {
            $other = \Timber\Timber::get_post($postId);
            $check($ids($other) === [$savedId], 'A matching post ID on another site must see its saved term.');
            $check(get_class($other) === \Timber\Post::class, 'The other site must use the native post class.');
            $check($ids($preview) === [$savedId], 'An existing preview object must not overlay another site.');
        } finally {
            restore_current_blog();
        }

        $check($ids($preview) === [$editedId], 'Restoring the source site must resume the preview.');
    } finally {
        $adapter->unbindPreview();
        restore_current_blog();
    }
    WP_CLI::success('Timber term previews are isolated to the site that owns the preview.');
} finally {
    foreach ($sites as $site) {
        wpmu_delete_blog($site, true);
    }
}
