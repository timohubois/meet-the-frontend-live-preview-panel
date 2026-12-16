# Integrations

Most themes and plugins render in the panel without any integration. Unsaved
changes appear when they use an input the panel [already supports](usage.md#data-and-limitations).

## Custom post fields

Use `Mtflpp/livePreviewPostMeta` to opt a registered post meta field into live
preview. Return a map from meta keys to Classic form control names; use
`null` if there is no Classic control. This does not register an editor
control or save the field. Keep your existing editor and save code.

For example, a subtitle rendered by your theme can use this registration:

```php
add_action('init', static function (): void {
    register_post_meta('page', 'example_subtitle', [
        'single' => true,
        'type' => 'string',
        'show_in_rest' => true,
        'sanitize_callback' => 'sanitize_text_field',
    ]);
});

add_filter('Mtflpp/livePreviewPostMeta', static function (array $fields): array {
    $fields['example_subtitle'] = 'example_subtitle_input';
    return $fields;
});
```

Name your Classic text input or textarea `example_subtitle_input`, including
the backing textarea if using `wp_editor()`. Use a unique, simple control name;
repeated controls are not submitted. For a registered boolean, a single enabled
checkbox supplies its checked state; other controls must submit an explicit
boolean value such as `1` or `0`. Classic sends only values that differ from
the initially loaded controls. In the Block Editor, edit
`meta.example_subtitle` through the native post editor store, for example
through a sidebar control. The post type needs REST and custom-fields support
for native Block Editor meta editing. The panel does not capture arbitrary
legacy meta-box controls embedded in the Block Editor.

Render the field from the post's ordinary per-key metadata read:

```php
echo esc_html(get_post_meta(get_the_ID(), 'example_subtitle', true));
```

The opt-in accepts non-protected, single registered strings, integers, numbers
and booleans. The panel checks the user's edit permission for each field,
validates against its schema, and uses WordPress's registered sanitization.
Missing values, including blank Classic numeric controls, use the saved value.
Empty text does not delete a meta key. Direct database queries, bulk metadata
reads, and arbitrary save hooks are not preview APIs.

Register the filter unconditionally in your plugin or theme as shown above.
For a given post, it must return the same mapping on the editor screen, in
REST and Heartbeat requests, and during native saves and previews. These
requests use the same fields to check whether the saved post has changed.
Frontend rendering does not require the opt-in.

## Preview comparison exclusions

Use `Mtflpp/previewComparisonExclusions` to tell the panel which parts of a page
are runtime output rather than edits. Matching elements and their descendants
are ignored for change detection; the preview still renders them normally.

```php
add_filter('Mtflpp/previewComparisonExclusions', static function (array $selectors): array {
    $selectors[] = '[data-vendor-runtime]';
    return $selectors;
});
```

The filter runs once when a panel screen is configured. It receives the complete
list of CSS selectors and, as its optional second argument, the screen name:
`classic-editor`, `block-editor`, `revision-browser` or `term-editor`. To scope an
exclusion to one screen, register the callback with two accepted arguments.

The default list is `script`, `style`, `noscript`, `template`, `link`, `meta`,
`nav`, `[role="navigation"]`, `[aria-live]`, `input[type="hidden"]` and
`table.xdebug-error`. Append to the incoming list to preserve earlier contributions.
You can remove selectors, replace the list entirely, or return `[]` to remove all
exclusions. Invalid return values retain the defaults; invalid CSS selectors are
ignored individually in the browser.

Prefer selectors present in the server-rendered markup: when the panel captures
source HTML, it compares that markup rather than relying on classes added later by
JavaScript. Exclude only known runtime output. Changes inside an excluded region
won’t be followed.

## Rendered rows

A theme or plugin that renders ACF Flexible Content layouts can use
`Mtflpp/acf/flexibleContent/getLayoutRenderHook` to help the panel follow a drag
when ordinary change detection cannot identify the moved layout. This only adds
evidence for Classic Editor reorders; it does not add support for new kinds of
unsaved data.

Flynt sites use the built-in adapter directly and do not call this filter. On
other sites, return the name of the filter that receives the HTML for one rendered
layout and its original formatted ACF row, or `null` to leave the integration off.
Reuse a filter with the signature `($html, $row)` or add one where you render each
layout.

### Example: a theme with an ACF sections field

In ACF, add a Flexible Content field with the field name `sections` to Pages.
Give it a layout named `text` with a Text subfield named `heading` and a Text Area
subfield named `body`. Add at least two rows with different headings on a page
to try a reorder in the Classic Editor.

Register the callback in `functions.php` or a plugin loaded for the editor,
REST requests, and the frontend preview. Do not register it only in an admin hook
or a frontend template.

```php
add_filter('Mtflpp/acf/flexibleContent/getLayoutRenderHook', static fn (): string => 'ExampleTheme/layoutHtml');
```

In `page.php`, render each row to a string before passing it through the theme's filter:

```php
<?php
get_header();

while (have_posts()) {
    the_post();
    $rows = function_exists('get_field') ? get_field('sections', get_the_ID()) : [];
    echo '<main>';
    foreach (is_array($rows) ? $rows : [] as $row) {
        if (!is_array($row) || ($row['acf_fc_layout'] ?? null) !== 'text') {
            continue;
        }

        $heading = $row['heading'] ?? null;
        $body = $row['body'] ?? null;
        $html = sprintf(
            '<h2>%s</h2><p>%s</p>',
            esc_html(is_string($heading) ? $heading : ''),
            esc_html(is_string($body) ? $body : '')
        );

        $filteredHtml = apply_filters('ExampleTheme/layoutHtml', $html, $row);
        echo is_string($filteredHtml) ? $filteredHtml : $html;
    }
    echo '</main>';
}

get_footer();
```

- **`$html`** is the finished HTML string for **one row**. It can contain one
  top-level element or several siblings, like the heading and paragraph above.
  It is not the whole page, a template filename, or an already-printed result.
  If a callback returns a non-string value, the example prints the original HTML.
- **`$row`** is the formatted associative array returned by ACF for that same row.
  Here it contains `acf_fc_layout`, `heading`, and `body`. Pass the original array,
  or a copy that keeps **all** its keys. Do not pass the row number, request data,
  or a new array containing just the template fields.

Call the render filter **once per row**. In an eligible live preview, the panel
adds a private marker to the formatted ACF array and uses your render filter to
copy it to the HTML's top-level elements. Your theme does not create the marker.
If the hook doesn't receive a string and an array, the panel leaves its result
unchanged. The panel still verifies the reorder before scrolling; missing or
ambiguous evidence falls back to normal change detection. Ordinary page renders
are unchanged.

The other built-in adaptations are wired directly to the preview owners. There
is no public save or preview lifecycle hook. The former `mtflpp_` PHP hooks and
`mtflpp.` browser setup actions are not called.
