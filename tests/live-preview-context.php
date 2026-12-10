<?php

/** Run with `wp eval-file tests/live-preview-context.php` on a disposable single-site installation. */

use MeetTheFrontendLivePreviewPanel\LivePreview;
use MeetTheFrontendLivePreviewPanel\Panel;

if (!defined('WP_CLI') || !WP_CLI || !class_exists(LivePreview::class) || is_multisite()) {
    throw new RuntimeException('Run through WP-CLI on a single-site installation with this plugin active.');
}
require_once ABSPATH . 'wp-admin/includes/user.php';
$check = static function (bool $condition, string $message): void {
    if (!$condition) {
        throw new RuntimeException(esc_html($message));
    }
};
$originalUser = get_current_user_id();
$users = [];
$postId = 0;
try {
    foreach (['editor', 'editor'] as $role) {
        $id = wp_insert_user([
            'user_login' => 'mtflpp_context_' . wp_generate_password(12, false, false),
            'user_pass' => wp_generate_password(32), 'role' => $role,
        ]);
        $check(is_int($id), 'Could not create fixture editors.');
        $users[] = $id;
    }
    [$editor, $otherEditor] = $users;
    wp_set_current_user($editor);
    $postId = wp_insert_post(['post_status' => 'draft', 'post_title' => 'Initial draft'], true);
    $check(is_int($postId), 'Could not create the draft.');
    $live = new LivePreview();
    $panel = new Panel(dirname(__DIR__) . '/meet-the-frontend-live-preview-panel.php');
    $open = static fn () => $panel->liveConfig(get_post($postId), $live);
    $send = static function (array $config, ?string $context, string $title) use ($postId): WP_REST_Response {
        $route = '/meet-the-frontend-live-preview-panel/v1/posts/' . $postId . '/preview';
        $request = new WP_REST_Request('POST', $route);
        $request->set_header('X-WP-Nonce', $config['nonce']);
        $body = ['base' => $config['base'], 'post_title' => $title];
        if ($context !== null) {
            $body['preview_context'] = $context;
        }
        $request->set_body_params($body);
        return rest_do_request($request);
    };
    $prepare = static function (array $config, string $title) use ($send, $check): array {
        $response = $send($config, $config['previewContext'], $title);
        $check($response->get_status() === 200, 'Could not prepare preview: ' . wp_json_encode($response->get_data()));
        parse_str(wp_parse_url($response->get_data()['url'], PHP_URL_QUERY), $url);
        return [(int) $url['mtflpp_revision'], $url['mtflpp_token']];
    };
    $before = $open();
    foreach ([null, 'not-a-context', str_repeat('a', 32) . "\n"] as $invalid) {
        $check($send($before, $invalid, 'Invalid context')->get_status() === 400, 'Reject invalid editor contexts.');
    }
    $preSave = $prepare($before, 'Before saving');
    $savedTitle = 'Saved draft after native Save Draft';
    $check(wp_update_post(['ID' => $postId, 'post_title' => $savedTitle]) === $postId, 'Could not save the draft.');
    $check(!get_post($preSave[0]), 'Saving the parent must remove the old preview.');
    $redirected = $open();
    $reopened = $open();
    $check($redirected['previewContext'] !== $reopened['previewContext'], 'Each editor load needs its own context.');
    $old = $prepare($redirected, $savedTitle);
    $fresh = $prepare($reopened, $savedTitle);
    $check($old[0] !== $fresh[0], 'The two editor documents share the same mutable revision.');

    // Replay the competing write between the reopened editor's successful POST and its first GET.
    $late = $prepare($redirected, 'A late change in the redirected document');
    $check($late[0] === $old[0], 'Updates in the same editor document should reuse its source.');
    $check($live->authorizedSource($postId, ...$old) === null, 'Rewriting a source must invalidate its prior tokens.');
    $check(
        $live->authorizedSource($postId, ...$fresh)?->post_title === $savedTitle,
        'First read must see the saved draft.'
    );
    $check($live->authorizedSource($postId, $late[0], $fresh[1]) === null, 'Tokens must be bound to their own source.');
    wp_set_current_user($otherEditor);
    $check(current_user_can('edit_post', $postId), 'The non-owner must have general permission to edit the draft.');
    $check($live->authorizedSource($postId, ...$fresh) === null, 'Another editor must not read the live source.');
    wp_set_current_user($editor);

    $savedRevision = _wp_put_post_revision($postId);
    $recovery = _wp_put_post_revision($postId, true);
    $check(is_int($savedRevision) && is_int($recovery), 'Could not create native revision fixtures.');
    // Age native fixtures too. The idle editor's source is past reuse age but still within pruning grace.
    $expired = [$savedRevision, $recovery];
    for ($i = 0; $i < 11; $i++) {
        $id = wp_insert_post([
            'post_type' => 'revision', 'post_status' => 'mtflpp-preview', 'post_parent' => $postId,
            'post_title' => 'Idle preview',
        ], true);
        $check(is_int($id), 'Could not create an idle preview fixture.');
        $expired[] = $id;
    }
    global $wpdb;
    foreach ([$late[0], ...$expired] as $id) {
        $date = $id === $late[0] ? gmdate('Y-m-d H:i:s', time() - 2 * DAY_IN_SECONDS - MINUTE_IN_SECONDS)
            : '2020-01-01 00:00:00';
        // phpcs:ignore WordPress.DB.DirectDatabaseQuery -- Core save APIs assign the current modified date.
        $updated = $wpdb->update($wpdb->posts, ['post_modified_gmt' => $date], ['ID' => $id]);
        $check($updated === 1, 'Could not age the fixture.');
        clean_post_cache($id);
    }
    $check($prepare($reopened, $savedTitle)[0] === $fresh[0], 'The active editor must keep its source.');
    $idle = static fn () => array_filter(array_diff($expired, [$savedRevision, $recovery]), 'get_post');
    $check(count($idle()) === 1, 'Preparation should prune one bounded batch of old sources.');
    $check(get_post($old[0]) !== null, 'Batch pruning must honor the in-flight write grace period.');
    $check(get_post($savedRevision) && get_post($recovery), 'Pruning touched native history or recovery data.');
    $renewed = $prepare($redirected, $savedTitle);
    $check($renewed[0] !== $old[0] && !get_post($old[0]), 'Replace an idle source even if it is not pruned yet.');
    $check($prepare($redirected, $savedTitle)[0] === $renewed[0], 'A renewed context must now reuse its fresh source.');
    $check(!$idle(), 'Later writes should collect the remaining idle sources.');
    $check(wp_update_post(['ID' => $postId, 'post_title' => 'Saved again']) === $postId, 'Could not save again.');
    $check(!get_post($renewed[0]) && !get_post($fresh[0]), 'A native post update must invalidate all editor contexts.');
    $check(get_post($savedRevision) && get_post($recovery), 'Invalidation must leave native revision fixtures alone.');
    WP_CLI::success('Editor contexts isolate sources and prune only idle previews.');
} finally {
    if (is_int($postId) && $postId > 0) {
        wp_delete_post($postId, true);
    }
    wp_set_current_user($originalUser);
    foreach ($users as $id) {
        wp_delete_user($id);
    }
}
