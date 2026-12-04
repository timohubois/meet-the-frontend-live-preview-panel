<?php

namespace MeetTheFrontendLivePreviewPanel\Compatibility;

use MeetTheFrontendLivePreviewPanel\RowMarkerAdapter;
use WP_HTML_Tag_Processor;

/** Adapt Flynt's native (HTML, component name, row data) filter to the panel's row callback. */
final class Flynt implements RowMarkerAdapter
{
    // Deliberately small grammar: unsupported tags or implicit nesting require the full HTML parser.
    private const INLINE = ['BR', 'SPAN'];
    private const FLOW = ['DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'PRE', 'OL', 'UL', 'TABLE', ...self::INLINE];
    private const CHILDREN = [
        'FLYNT-COMPONENT' => self::FLOW,
        'DIV' => self::FLOW,
        'H1' => self::INLINE, 'H2' => self::INLINE, 'H3' => self::INLINE,
        'H4' => self::INLINE, 'H5' => self::INLINE, 'H6' => self::INLINE,
        'P' => self::INLINE, 'PRE' => self::INLINE, 'SPAN' => self::INLINE,
        'OL' => ['LI'], 'UL' => ['LI'], 'LI' => self::FLOW,
        'TABLE' => ['CAPTION', 'THEAD', 'TBODY', 'TFOOT'],
        'CAPTION' => self::INLINE,
        'THEAD' => ['TR'], 'TBODY' => ['TR'], 'TFOOT' => ['TR'],
        'TR' => ['TD', 'TH'], 'TD' => self::FLOW, 'TH' => self::FLOW,
    ];
    private const STRUCTURAL = ['TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR'];

    public function isAvailable(): bool
    {
        return class_exists('Flynt\\Api');
    }

    public function bindRowMarker(callable $mark): void
    {
        if (!$this->isAvailable()) {
            return;
        }
        add_filter(
            'Flynt/renderComponent',
            static fn (mixed $html, mixed $componentName = null, mixed $row = null): mixed => $mark(
                $html,
                $row,
                static fn (string $html, string $attribute, string $value): ?string =>
                    self::markSingleRoot($html, $componentName, $attribute, $value)
            ),
            PHP_INT_MAX,
            3
        );
    }

    /** Mark a verified wrapper without building a tree for its descendants. */
    private static function markSingleRoot(string $html, mixed $name, string $attribute, string $value): ?string
    {
        if (!is_string($name) || $name === '' || !str_starts_with(ltrim($html), '<flynt-component')) {
            return null;
        }
        $tags = new WP_HTML_Tag_Processor($html);
        $parents = [];
        $root = false;
        while ($tags->next_token()) {
            switch ($tags->get_token_type()) {
                case '#comment':
                    continue 2;
                case '#text':
                    // Non-whitespace text in a table can be reparented by the HTML parser.
                    if (
                        (!$parents || in_array(end($parents), self::STRUCTURAL, true))
                        && trim($tags->get_modifiable_text(), " \t\n\r\f") !== ''
                    ) {
                        return null;
                    }
                    continue 2;
                case '#tag':
                    break;
                default:
                    return null;
            }
            $tag = $tags->get_tag();
            if ($tags->is_tag_closer()) {
                if (array_pop($parents) !== $tag) {
                    return null;
                }
                continue;
            }
            if (!$parents) {
                if (
                    $root || $tag !== 'FLYNT-COMPONENT' || $tags->get_attribute('name') !== $name
                    || $tags->get_attribute($attribute) !== null || !$tags->set_bookmark('root')
                ) {
                    return null;
                }
                $root = true;
            } elseif (!in_array($tag, self::CHILDREN[end($parents)], true)) {
                return null;
            }
            if ($tag !== 'BR') {
                if ($tags->has_self_closing_flag()) {
                    return null;
                }
                $parents[] = $tag;
            }
        }
        return $root && !$parents && !$tags->paused_at_incomplete_token() && $tags->seek('root')
            && $tags->set_attribute($attribute, $value) ? $tags->get_updated_html() : null;
    }
}
