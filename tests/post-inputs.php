<?php

/** Run with `wp eval-file tests/post-inputs.php` on a disposable single-site installation. */

use MeetTheFrontendLivePreviewPanel\FrontendPreview;
use MeetTheFrontendLivePreviewPanel\LivePreview;
use MeetTheFrontendLivePreviewPanel\PostMeta;

if (!defined('WP_CLI') || !WP_CLI || !class_exists(LivePreview::class) || is_multisite()) {
    throw new RuntimeException('Run through WP-CLI on a single-site installation with this plugin active.');
}
require_once ABSPATH . 'wp-admin/includes/user.php';
require_once ABSPATH . 'wp-admin/includes/post.php';
require_once ABSPATH . 'wp-admin/includes/misc.php';
$check = static function (bool $condition, string $message): void {
    if (!$condition) {
        throw new RuntimeException(esc_html($message));
    }
};
$originalUser = get_current_user_id();
// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Preserve CLI globals around the signed fixture.
$originalGet = $_GET;
$users = $posts = $terms = [];
$collidingTagId = 0;
$customTaxonomy = 'mtflpp_custom_topic';
$categoryPostType = 'mtflpp_cat_fixture';
$defaultCategoryTypes = static fn (array $types): array => [...$types, $categoryPostType];
$taxonomySanitizations = 0;
$hooks = [];
foreach (['the_preview', 'get_post_metadata', 'get_the_terms', 'template_redirect', 'heartbeat_received'] as $hook) {
    $hooks[$hook] = isset($GLOBALS['wp_filter'][$hook]) ? clone $GLOBALS['wp_filter'][$hook] : null;
}
$themeTemplates = static fn (array $templates): array => $templates + ['alternate.php' => 'Alternate'];
$metaFields = static fn (): array => ['fixture_summary' => 'summary_box', 'fixture_flag' => null,
    'fixture_restricted' => null, 'fixture_unregistered' => 'unregistered'];
add_filter('theme_post_templates', $themeTemplates);
add_filter('Mtflpp/livePreviewPostMeta', $metaFields);
register_post_meta('post', 'fixture_summary', [
    'single' => true, 'show_in_rest' => ['name' => 'summary', 'schema' => ['maxLength' => 80]], 'type' => 'string',
    'sanitize_callback' => 'sanitize_text_field',
]);
register_post_meta('post', 'fixture_flag', ['single' => true, 'show_in_rest' => true, 'type' => 'boolean']);
register_post_meta('post', 'fixture_restricted', ['single' => true, 'auth_callback' => '__return_false']);
register_taxonomy('mtflpp_classic_topic', 'post', [
    'show_ui' => true, 'hierarchical' => true, 'show_in_rest' => false,
    'default_term' => ['name' => 'MTFLPP default ' . wp_generate_password(12, false, false)],
]);
register_taxonomy($customTaxonomy, 'post', [
    'show_ui' => true,
    'show_in_rest' => true,
    'meta_box_sanitize_cb' => static function () use (&$taxonomySanitizations) {
        ++$taxonomySanitizations;
        return [];
    },
]);
register_post_type($categoryPostType, ['public' => true, 'taxonomies' => ['category']]);
$topicDefault = (int) get_option('default_term_mtflpp_classic_topic');
$live = new LivePreview();
$frontend = new FrontendPreview(dirname(__DIR__) . '/meet-the-frontend-live-preview-panel.php', $live);
try {
    foreach (['administrator', 'author'] as $role) {
        $id = wp_insert_user([
            'user_login' => 'mtflpp_post_inputs_' . $role . '_' . wp_generate_password(12, false, false),
            'user_pass' => wp_generate_password(32), 'role' => $role,
        ]);
        $check(is_int($id), 'Could not create fixture user.');
        $users[] = $id;
    }
    [$admin, $author] = $users;
    wp_set_current_user($admin);
    foreach (['Parent', 'Unrelated'] as $title) {
        $id = wp_insert_post(['post_title' => $title, 'post_status' => 'publish', 'post_author' => $author], true);
        $check(is_int($id), 'Could not create fixture post.');
        $posts[] = $id;
    }
    [$postId, $otherId] = $posts;
    $check($topicDefault > 0, 'Could not create the default topic term.');
    foreach (['category', 'post_tag', 'mtflpp_classic_topic'] as $taxonomy) {
        $name = 'MTFLPP ' . wp_generate_password(12, false, false);
        $args = $taxonomy === 'post_tag' ? ['slug' => 'named-' . sanitize_title($name)] : [];
        $term = wp_insert_term($name, $taxonomy, $args);
        $check(!is_wp_error($term), 'Could not create fixture term.');
        $terms[$taxonomy] = [(int) $term['term_id'], $name];
    }
    $tag = wp_insert_term('Collision for ' . $terms['post_tag'][1], 'post_tag', [
        'slug' => sanitize_title($terms['post_tag'][1]),
    ]);
    $check(!is_wp_error($tag), 'Could not create the tag with the colliding slug.');
    $collidingTagId = (int) $tag['term_id'];
    $staleImage = 2147483647;
    $check(!get_post($staleImage), 'Fixture requires an attachment ID that does not exist.');
    update_post_meta($postId, '_thumbnail_id', $staleImage);
    update_post_meta($postId, 'fixture_summary', 'Saved summary');
    update_post_meta($otherId, 'fixture_summary', 'Unrelated summary');
    update_post_meta($postId, '_wp_page_template', 'default');
    $saved = $live->snapshotFingerprint($postId);
    $base = $live->fingerprint($postId);
    $post = get_post($postId);
    $check(
        PostMeta::editorFields($post)['fixture_summary'] === [
            'field' => 'summary_box', 'type' => 'string', 'block' => 'summary',
        ],
        'Use registered REST aliases and the explicit Classic mapping.'
    );
    $check(!isset(PostMeta::editorFields($post)['fixture_unregistered']), 'Ignore keys not registered in WordPress.');
    $send = static function (
        array $input,
        bool $json = false,
        ?int $targetId = null
    ) use (
        $postId,
        &$base
    ): WP_REST_Response {
        $route = '/meet-the-frontend-live-preview-panel/v1/posts/' . ($targetId ?? $postId) . '/preview';
        $request = new WP_REST_Request('POST', $route);
        $request->set_header('X-WP-Nonce', wp_create_nonce('wp_rest'));
        if ($json) {
            $request->set_header('Content-Type', 'application/json');
            $request->set_body(wp_json_encode(['base' => $base, ...$input]));
        } else {
            $request->set_body_params(['base' => $base, ...$input]);
        }
        return rest_ensure_response(rest_do_request($request));
    };
    $bind = static function (array $input, bool $json = false) use ($send, $frontend, $check, $metaFields): int {
        $response = $send($input, $json);
        $check($response->get_status() === 200, 'Preview preparation failed: ' . wp_json_encode($response->get_data()));
        parse_str(wp_parse_url($response->get_data()['url'], PHP_URL_QUERY), $query);
        $_GET = $query;
        // The opt-in can be registered for editor requests only, not for frontend rendering.
        remove_filter('Mtflpp/livePreviewPostMeta', $metaFields);
        try {
            $frontend->authorizePreview();
        } finally {
            add_filter('Mtflpp/livePreviewPostMeta', $metaFields);
        }
        return (int) $query['mtflpp_revision'];
    };
    $unknownTag = 'MTFLPP nonexistent ' . wp_generate_password(12, false, false);
    $summary = 'Unsaved path \\here';
    $source = $bind([
        'classic_terms' => wp_json_encode([
            'category' => [$terms['category'][0]], 'post_tag' => [$terms['post_tag'][1], $unknownTag],
            'mtflpp_classic_topic' => [$terms['mtflpp_classic_topic'][0]],
        ]),
        'template' => 'alternate.php', 'author' => (string) $admin, 'date' => '2025-01-02T03:04:05',
        'featured_media' => (string) $staleImage,
        'post_meta' => wp_json_encode(['fixture_summary' => " <b>$summary</b> "]),
    ]);
    foreach ($terms as $taxonomy => [$id]) {
        $found = get_the_terms($postId, $taxonomy);
        $check(
            is_array($found) && array_column($found, 'term_id') === [$id],
            'Preview the native selection for ' . $taxonomy
        );
    }
    $check(!term_exists($unknownTag, 'post_tag'), 'Do not create a term during a preview.');
    $check(get_post_thumbnail_id($postId) === $staleImage, 'A saved missing attachment can still be previewed.');
    $check(get_page_template_slug($postId) === 'alternate.php', 'Native template lookup must use the live selection.');
    $check(
        get_post_meta($postId, 'fixture_summary', true) === $summary,
        'Read sanitized unsaved meta without losing literal slashes.'
    );
    $check(get_post_meta($otherId, 'fixture_summary', true) === 'Unrelated summary', 'Do not overlay another post.');
    $fields = LivePreview::livePostFields($source);
    $check(
        $fields['post_author'] === $admin && $fields['post_date'] === '2025-01-02 03:04:05',
        'Preview the Classic author and local date.'
    );
    $check($live->snapshotFingerprint($postId) === $saved, 'Do not change the saved post, metadata, or relationships.');
    $invalidInputs = [
        [['template' => '../wp-config.php'], 400, 'Reject unknown template names.'],
        [['featured_media' => $staleImage - 1], 400, 'Reject a newly selected unavailable image.'],
        [['post_meta' => '{"fixture_unregistered":"value"}'], 400, 'Reject unregistered meta keys.'],
        [['post_meta' => '{"fixture_flag":[]}'], 400, 'Reject incorrect input types.'],
        [['post_meta' => wp_json_encode(['fixture_summary' => str_repeat('x', 81)])], 400, 'Honor the REST schema.'],
        [['post_meta' => '{"fixture_restricted":"value"}'], 403, 'Honor registered field permissions.'],
        [['terms' => '{"mtflpp_classic_topic":[]}'], 400, 'Keep non-REST taxonomies on the Classic path.'],
    ];
    foreach ($invalidInputs as [$input, $status, $message]) {
        $check($send($input)->get_status() === $status, $message);
    }
    $reused = $bind([
        'template' => '', 'featured_media' => 0, 'post_meta' => '{"fixture_flag":false,"fixture_summary":""}',
    ], true);
    $check(get_post_thumbnail_id($postId) === 0, 'An explicit removal clears the image in preview only.');
    $check(
        $reused === $source && get_page_template_slug($postId) === '',
        'Block default must replace the previous template on the same live revision.'
    );
    $check(
        get_post_meta($postId, 'fixture_summary', true) === ''
        && get_post_meta($postId, 'fixture_flag', false) === [''],
        'Preserve explicit empty text and false.'
    );
    $bind(['classic_terms' => '{"category":[],"post_tag":[]}']);
    $check(get_page_template_slug($postId) === '', 'Omitted template falls back to the saved value.');
    $check(get_post_meta($postId, 'fixture_summary', true) === 'Saved summary', 'Omitted meta falls back to saved.');
    $check(get_the_terms($postId, 'post_tag') === false, 'Clear all selected tags.');
    $check(
        array_column(get_the_terms($postId, 'category'), 'term_id') === [(int) get_option('default_category')],
        'Use the native default for an empty Classic category box.'
    );
    $check($live->snapshotFingerprint($postId) === $saved, 'Later previews must leave parent storage unchanged.');
    update_post_meta($postId, 'fixture_summary', 'Changed externally');
    $check($live->fingerprint($postId) !== $base, 'Track saved edits to opted-in fields in the baseline.');
    $topic = 'mtflpp_classic_topic';
    $topicId = $terms[$topic][0];
    foreach ([[$topicId], []] as $assigned) {
        $check(!is_wp_error(wp_set_object_terms($postId, $assigned, $topic)), 'Could not set the fixture topics.');
        $base = $live->fingerprint($postId);
        $saved = $live->snapshotFingerprint($postId);
        $source = $bind(['classic_terms' => wp_json_encode([$topic => []])]);
        $check(
            LivePreview::liveTermAssignments($source)[$topic] === ($assigned ?: [$topicDefault]),
            'Keep saved assignments or use the default when an empty Classic selection has no saved terms.'
        );
        $check($live->snapshotFingerprint($postId) === $saved, 'Do not write default assignments to the saved post.');
    }
    $check(
        !LivePreview::supportsClassicTaxonomy(get_taxonomy($customTaxonomy))
        && $send(['classic_terms' => wp_json_encode([$customTaxonomy => ['Any']])])->get_status() === 400,
        'Do not accept Classic selections for a taxonomy with custom normalization.'
    );
    $check(
        $send(['terms' => wp_json_encode([$customTaxonomy => []])], true)->get_status() === 200
        && $taxonomySanitizations === 0,
        'Keep native REST taxonomy selections available without invoking Classic save callbacks.'
    );
    $retainedCategory = $terms['category'][0];
    $restrictedCategory = (int) get_option('default_category');
    wp_set_post_categories($postId, [$retainedCategory]);
    $base = $live->fingerprint($postId);
    $restrictAssignment = static function (
        array $caps,
        string $cap,
        int $userId,
        array $args
    ) use (
        $retainedCategory,
        $restrictedCategory
    ): array {
        return $cap === 'assign_term' && in_array((int) $args[0], [$retainedCategory, $restrictedCategory], true)
            ? ['do_not_allow'] : $caps;
    };
    add_filter('map_meta_cap', $restrictAssignment, 10, 4);
    try {
        $retained = $bind([
            'post_title' => 'Title-only unsaved edit',
            'classic_terms' => wp_json_encode(['category' => [$retainedCategory]]),
        ]);
        $check(
            LivePreview::liveTermAssignments($retained)['category'] === [$retainedCategory],
            'Allow a title-only Classic preview to retain a restricted saved term.'
        );
        $check(
            $send(['classic_terms' => wp_json_encode(['category' => [$retainedCategory, $restrictedCategory]])])
                ->get_status() === 403,
            'Do not allow a new restricted term assignment.'
        );
        $check(
            $send(['terms' => wp_json_encode(['category' => [$retainedCategory]])], true)->get_status() === 403,
            'Leave the Block Editor term permission contract unchanged.'
        );
    } finally {
        remove_filter('map_meta_cap', $restrictAssignment, 10);
    }

    $categoryPost = wp_insert_post([
        'post_title' => 'Category default fixture', 'post_status' => 'publish', 'post_type' => $categoryPostType,
    ], true);
    $check(is_int($categoryPost), 'Could not create fixture custom post.');
    $posts[] = $categoryPost;
    $assignedCategory = [$terms['category'][0]];
    wp_set_post_categories($categoryPost, $assignedCategory);
    add_filter('default_category_post_types', $defaultCategoryTypes);
    $response = $send([
        'base' => $live->fingerprint($categoryPost), 'classic_terms' => '{"category":[]}',
    ], false, $categoryPost);
    $check($response->get_status() === 200, 'Could not preview the cleared custom post categories.');
    parse_str(wp_parse_url($response->get_data()['url'], PHP_URL_QUERY), $query);
    $previewCategories = LivePreview::liveTermAssignments((int) $query['mtflpp_revision'])['category'];
    $check(wp_get_post_categories($categoryPost) === $assignedCategory, 'Preview must not change saved categories.');
    $savedPost = edit_post(wp_slash([
        'post_ID' => $categoryPost, 'post_title' => 'Category default fixture', 'post_status' => 'publish',
        'post_type' => $categoryPostType, 'post_category' => [0],
    ]));
    $check(
        $savedPost === $categoryPost && $previewCategories === wp_get_post_categories($categoryPost)
        && $previewCategories === [(int) get_option('default_category')],
        'Match the native category fallback when a custom post type opts in.'
    );

    if (false === has_filter('heartbeat_received', 'heartbeat_autosave')) {
        add_filter('heartbeat_received', 'heartbeat_autosave', 500, 2);
    }
    $draftId = wp_insert_post([
        'post_title' => 'Draft before autosave', 'post_status' => 'draft', 'post_author' => $admin,
    ], true);
    $check(is_int($draftId), 'Could not create fixture draft.');
    $posts[] = $draftId;
    update_post_meta($draftId, 'fixture_summary', 'Saved draft summary');
    $draftBase = $live->fingerprint($draftId);
    $heartbeatData = [
        'mtflpp_base' => $draftBase,
        'wp_autosave' => [
            'post_id' => $draftId, '_wpnonce' => wp_create_nonce('update-post_' . $draftId), 'post_type' => 'post',
            'post_title' => 'Saved by native autosave', 'content' => '', 'excerpt' => '',
        ],
    ];
    $heartbeat = apply_filters('heartbeat_received', [], $heartbeatData, 'post');
    $check(
        !empty($heartbeat['wp_autosave']['success']) && get_post($draftId)->post_title === 'Saved by native autosave',
        'Native Heartbeat must save the author’s draft.'
    );
    $check(
        isset($heartbeat['mtflpp_base']) && $heartbeat['mtflpp_base'] !== $draftBase
        && $heartbeat['mtflpp_base'] === $live->fingerprint($draftId),
        'A matching opt-in across editor and native Heartbeat must acknowledge the new baseline.'
    );
    $route = '/meet-the-frontend-live-preview-panel/v1/posts/' . $draftId . '/preview';
    $request = new WP_REST_Request('POST', $route);
    $request->set_header('X-WP-Nonce', wp_create_nonce('wp_rest'));
    $request->set_body_params(['base' => $heartbeat['mtflpp_base'], 'post_title' => 'Preview after autosave']);
    $check(rest_do_request($request)->get_status() === 200, 'REST preview must accept the Heartbeat baseline.');
    $check(
        get_post($draftId)->post_title === 'Saved by native autosave'
        && get_post_meta($draftId, 'fixture_summary', true) === 'Saved draft summary',
        'Live preview must not save changes to the draft or its custom fields.'
    );
    $nativeMetaSave = static function (int $id) use ($draftId): void {
        if ($id === $draftId) {
            update_post_meta($id, 'fixture_summary', 'Changed by the native save');
        }
    };
    add_action('save_post_post', $nativeMetaSave);
    try {
        $heartbeatData['wp_autosave']['post_title'] = 'Native autosave with custom changes';
        $heartbeatData['mtflpp_base'] = $heartbeat['mtflpp_base'];
        $changed = apply_filters('heartbeat_received', [], $heartbeatData, 'post');
    } finally {
        remove_action('save_post_post', $nativeMetaSave);
    }
    $check(
        !empty($changed['wp_autosave']['success']) && !isset($changed['mtflpp_base'])
        && get_post_meta($draftId, 'fixture_summary', true) === 'Changed by the native save',
        'Let WordPress save but do not acknowledge a stale Classic form comparison.'
    );
    $check(
        rest_do_request($request)->get_status() === 409,
        'Require a fresh editor baseline after native custom changes.'
    );
    WP_CLI::success('Classic post details, template selection, custom metadata, and preview isolation passed.');
} finally {
    $_GET = $originalGet;
    foreach ($hooks as $hook => $value) {
        unset($GLOBALS['wp_filter'][$hook]);
        if ($value !== null) {
            $GLOBALS['wp_filter'][$hook] = $value;
        }
    }
    remove_filter('theme_post_templates', $themeTemplates);
    remove_filter('Mtflpp/livePreviewPostMeta', $metaFields);
    remove_filter('default_category_post_types', $defaultCategoryTypes);
    foreach ($posts as $id) {
        wp_delete_post($id, true);
    }
    foreach ($terms as $taxonomy => [$id]) {
        wp_delete_term($id, $taxonomy);
    }
    if ($collidingTagId) {
        wp_delete_term($collidingTagId, 'post_tag');
    }
    if ($topicDefault) {
        delete_option('default_term_mtflpp_classic_topic');
        wp_delete_term($topicDefault, 'mtflpp_classic_topic');
    }
    unregister_taxonomy('mtflpp_classic_topic');
    unregister_taxonomy($customTaxonomy);
    unregister_post_type($categoryPostType);
    foreach (['fixture_summary', 'fixture_flag', 'fixture_restricted'] as $key) {
        unregister_post_meta('post', $key);
    }
    foreach ($users as $id) {
        wp_delete_user($id);
    }
    wp_set_current_user($originalUser);
}
