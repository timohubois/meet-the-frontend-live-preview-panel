<?php

// phpcs:disable WordPress.Security.EscapeOutput.ExceptionNotEscaped -- Standalone CLI check; no HTML output.
$paths = glob(__DIR__ . '/../../classes/Migrations/*.php');
if ($paths === false) {
    throw new RuntimeException('Cannot list shipped migrations.');
}

foreach ($paths as $path) {
    if (!preg_match('/^([1-9][0-9]*)\.php$/D', basename($path), $match)) {
        throw new RuntimeException('Expected a timestamped migration filename: ' . basename($path));
    }

    require_once $path;
    $name = 'MeetTheFrontendLivePreviewPanel\\Migrations\\Migration' . $match[1];
    if (!class_exists($name, false)) {
        throw new RuntimeException('Expected migration class ' . $name . ' in ' . basename($path));
    }

    $class = new ReflectionClass($name);
    foreach (['runForSite' => 'void', 'uninstallForSite' => 'array'] as $methodName => $returnType) {
        $method = $class->getMethod($methodName);
        if (
            !$method->isPublic() || !$method->isStatic() || $method->getNumberOfParameters() !== 0
            || (string) $method->getReturnType() !== $returnType
        ) {
            throw new RuntimeException("Expected public static {$name}::{$methodName}(): {$returnType}");
        }
    }
}
