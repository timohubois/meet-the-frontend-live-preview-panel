<?php

namespace MeetTheFrontendLivePreviewPanel;

/** Connect a built-in renderer’s native filter to the preview’s row marker. */
interface RowMarkerAdapter
{
    public function isAvailable(): bool;

    /**
     * @param callable(mixed, mixed, ?callable=): mixed $mark Receives HTML, row data and an optional root marker.
     * The root marker receives HTML, attribute name and value; it returns null to use the normal parser.
     */
    public function bindRowMarker(callable $mark): void;
}
