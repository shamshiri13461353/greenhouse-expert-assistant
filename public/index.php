<?php
declare(strict_types=1);

// Public dispatcher only. Backend code and secrets remain outside public_html.
$requestPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
if ($requestPath === '/' && is_file(__DIR__ . '/index.html')) {
    header('Content-Type: text/html; charset=utf-8');
    readfile(__DIR__ . '/index.html');
    exit;
}
$privateDir = getenv('DK_PRIVATE_APP_DIR');
if (!$privateDir) {
    // /home/ACCOUNT/public_html/SUBDOMAIN -> /home/ACCOUNT/assistant-expert
    $privateDir = dirname(__DIR__, 2) . '/assistant-expert';
}
$api = rtrim($privateDir, DIRECTORY_SEPARATOR) . '/api.php';
if (!is_file($api)) {
    http_response_code(503);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['detail' => 'بخش خصوصی برنامه در مسیر مورد انتظار پیدا نشد.'], JSON_UNESCAPED_UNICODE);
    exit;
}
require $api;
