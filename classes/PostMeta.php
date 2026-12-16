<?php

namespace MeetTheFrontendLivePreviewPanel;

use WP_Error;
use WP_Post;

/** Explicit opt-in for single registered post meta values, not arbitrary form or save callbacks. */
final class PostMeta
{
    public const SNAPSHOT_KEY = '_mtflpp_custom_meta';

    /** @return array<string, array{field: ?string, type: string, block: ?string, schema: array}> */
    public static function fields(WP_Post $post): array
    {
        /**
         * Opt registered scalar post meta into live previews. Map keys to a Classic form
         * control name, or null if only the Block Editor can supply the value.
         * Use the same mapping across editor, REST, Heartbeat, and native saves.
         *
         * @param array<string, ?string> $fields Meta keys and optional Classic control names.
         * @param WP_Post                $post   The post being previewed.
         */
        // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound
        $fields = apply_filters('Mtflpp/livePreviewPostMeta', [], $post);
        if (!$fields || !is_array($fields)) {
            return [];
        }
        $registered = array_replace(
            get_registered_meta_keys('post'),
            get_registered_meta_keys('post', $post->post_type)
        );
        $result = [];
        foreach ($fields as $key => $field) {
            $meta = $registered[$key] ?? null;
            if (
                !is_string($key) || is_protected_meta($key, 'post') || empty($meta['single'])
                || !in_array($meta['type'], ['string', 'integer', 'number', 'boolean'], true)
                || ($field !== null && (!is_string($field) || !preg_match('/^[a-zA-Z][a-zA-Z0-9_-]*$/D', $field)
                    || in_array($field, ['post_title', 'content', 'excerpt'], true)))
            ) {
                continue;
            }
            $rest = is_array($meta['show_in_rest']) ? $meta['show_in_rest'] : [];
            $restName = $meta['show_in_rest'] ? ($rest['name'] ?? $key) : null;
            $schema = (is_array($rest['schema'] ?? null) ? $rest['schema'] : []) + ['type' => $meta['type']];
            if (!in_array($schema['type'], ['string', 'integer', 'number', 'boolean'], true)) {
                continue;
            }
            $result[$key] = ['field' => $field, 'type' => $schema['type'], 'block' => $restName, 'schema' => $schema];
        }
        ksort($result);
        return $result;
    }

    public static function editorFields(WP_Post $post): array
    {
        $result = [];
        foreach (self::fields($post) as $key => $field) {
            if (current_user_can('edit_post_meta', $post->ID, $key)) {
                unset($field['schema']);
                $result[$key] = $field;
            }
        }
        return $result;
    }

    public static function prepare(WP_Post $post, ?string $value): array|WP_Error
    {
        if ($value === null) {
            return [];
        }
        $input = json_decode($value);
        $fields = self::fields($post);
        $error = new WP_Error(
            'rest_invalid_param',
            __('The preview can’t read the custom post fields.', 'meet-the-frontend-live-preview-panel'),
            ['status' => 400]
        );
        if (!$input instanceof \stdClass) {
            return $error;
        }
        $result = [];
        foreach ((array) $input as $key => $raw) {
            if (!isset($fields[$key])) {
                return $error;
            }
            if (!current_user_can('edit_post_meta', $post->ID, $key)) {
                return new WP_Error(
                    'rest_cannot_edit',
                    __('You cannot edit this custom field.', 'meet-the-frontend-live-preview-panel'),
                    ['status' => 403]
                );
            }
            $schema = $fields[$key]['schema'];
            if (is_wp_error(rest_validate_value_from_schema($raw, $schema, 'post_meta.' . $key))) {
                return $error;
            }
            $clean = sanitize_meta($key, rest_sanitize_value_from_schema($raw, $schema), 'post', $post->post_type);
            if (!is_scalar($clean)) {
                return $error;
            }
            // Mirror get_post_meta(): saved scalar values are returned as strings, including false as ''.
            $result[$key] = (string) $clean;
        }
        return $result;
    }
}
