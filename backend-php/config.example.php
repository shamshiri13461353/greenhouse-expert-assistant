<?php
/*
 * Copy to config.php in /home/ACCOUNT/assistant-expert/.
 * NEVER upload config.php to GitHub or put it under public_html.
 */
return [
    'db_host' => 'localhost',
    'db_name' => 'CPANEL_DB_NAME',
    'db_user' => 'CPANEL_DB_USER',
    'db_pass' => 'CHANGE_TO_DATABASE_PASSWORD',
    'admin_username' => 'CHANGE_ADMIN_USERNAME',
    'admin_password' => 'CHANGE_TO_A_LONG_RANDOM_PASSWORD',
    'ai_provider' => 'gemini',
    'ai_api_key' => 'PASTE_GEMINI_API_KEY_HERE',
    'ai_model' => 'gemini-2.5-flash',
    'ai_max_calls_per_hour' => 20,
    'ai_max_images_per_hour' => 60,
    'session_ttl_seconds' => 2592000,
    'max_request_body_bytes' => 20000000,
    'cors_origins' => [],
    'ai_base_url' => '',
    'ai_allowed_hosts' => [],
];
