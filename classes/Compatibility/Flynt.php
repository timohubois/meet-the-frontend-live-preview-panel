<?php

namespace MeetTheFrontendLivePreviewPanel\Compatibility;

use MeetTheFrontendLivePreviewPanel\RowMarkerAdapter;
use WP_HTML_Tag_Processor;

/** Adapt Flynt's native (HTML, component name, row data) filter to the panel's row callback. */
final class Flynt implements RowMarkerAdapter
{
    // Validate explicit nesting for common rich text, images and tables.
    // Everything outside this fast path still uses WordPress's full HTML parser.
    private const VOID = ['BR', 'HR', 'IMG', 'SOURCE'];
    private const INLINE = ['A', 'B', 'BR', 'CODE', 'EM', 'I', 'IMG', 'PICTURE', 'SPAN', 'STRONG'];
    private const FLOW = [
        'BLOCKQUOTE', 'DIV', 'FIGURE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'P', 'PRE', 'OL', 'UL', 'TABLE',
        ...self::INLINE,
    ];
    private const CHILDREN = [
        'FLYNT-COMPONENT' => self::FLOW,
        'BLOCKQUOTE' => self::FLOW, 'DIV' => self::FLOW,
        'FIGURE' => [...self::FLOW, 'FIGCAPTION'], 'FIGCAPTION' => self::FLOW,
        'H1' => self::INLINE, 'H2' => self::INLINE, 'H3' => self::INLINE,
        'H4' => self::INLINE, 'H5' => self::INLINE, 'H6' => self::INLINE,
        'P' => self::INLINE, 'PRE' => self::INLINE,
        'A' => self::INLINE, 'B' => self::INLINE, 'CODE' => self::INLINE, 'EM' => self::INLINE,
        'I' => self::INLINE, 'SPAN' => self::INLINE, 'STRONG' => self::INLINE,
        'PICTURE' => ['IMG', 'SOURCE'],
        'OL' => ['LI'], 'UL' => ['LI'], 'LI' => self::FLOW,
        'TABLE' => ['CAPTION', 'THEAD', 'TBODY', 'TFOOT'],
        'CAPTION' => self::INLINE,
        'THEAD' => ['TR'], 'TBODY' => ['TR'], 'TFOOT' => ['TR'],
        'TR' => ['TD', 'TH'], 'TD' => self::FLOW, 'TH' => self::FLOW,
    ];
    private const WHITESPACE_ONLY = ['PICTURE', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR'];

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
                    // In particular, text directly in a table can be reparented by the HTML parser.
                    if (
                        (!$parents || in_array(end($parents), self::WHITESPACE_ONLY, true))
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
            } elseif (
                !in_array($tag, self::CHILDREN[end($parents)], true)
                // A new link can implicitly close an earlier one, even across intervening inline elements.
                || ($tag === 'A' && in_array('A', $parents, true))
            ) {
                return null;
            }
            if (!in_array($tag, self::VOID, true)) {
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
