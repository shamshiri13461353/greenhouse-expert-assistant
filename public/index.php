<?php
declare(strict_types=1);

// Public dispatcher only. Backend code and secrets remain outside public_html.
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
