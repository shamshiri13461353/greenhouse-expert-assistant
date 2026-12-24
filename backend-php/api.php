<?php
declare(strict_types=1);

/*
 * Private PHP/MariaDB API for Greenhouse Expert Assistant.
 * Keep this file and config.php OUTSIDE public_html.
 */
$configFile = __DIR__ . '/config.php';
$config = is_file($configFile) ? require $configFile : [];
if (!is_array($config)) $config = [];

function cfg(string $key, $default = null) {
    global $config;
    return $config[$key] ?? $default;
}
function json_out($data, int $status = 200): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}
function fail(string $message, int $status): never { json_out(['detail'=>$message], $status); }
function now_ts(): int { return time(); }
function db(): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) return $pdo;
    $host = (string)cfg('db_host', 'localhost');
    $name = (string)cfg('db_name', '');
    $user = (string)cfg('db_user', '');
    $pass = (string)cfg('db_pass', '');
    if ($name === '' || $user === '') fail('تنظیمات پایگاه داده کامل نیست.', 500);
    try {
        $pdo = new PDO("mysql:host={$host};dbname={$name};charset=utf8mb4", $user, $pass, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        $pdo->exec("SET time_zone = '+00:00'");
        return $pdo;
    } catch (Throwable $e) {
        error_log('DK database connection failed: '.$e->getMessage());
        fail('ارتباط با پایگاه داده برقرار نشد.', 500);
    }
}
function init_schema(): void {
    $sql = [
      "CREATE TABLE IF NOT EXISTS users (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(80) NOT NULL UNIQUE, pwhash VARCHAR(255) NOT NULL,
        name VARCHAR(120) NOT NULL DEFAULT '', role VARCHAR(20) NOT NULL DEFAULT 'expert',
        created BIGINT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
      "CREATE TABLE IF NOT EXISTS app_meta (
        meta_key VARCHAR(80) PRIMARY KEY, meta_value TEXT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
      "CREATE TABLE IF NOT EXISTS sessions (
        token_hash CHAR(64) PRIMARY KEY, user_id BIGINT UNSIGNED NOT NULL,
        created BIGINT NOT NULL, expires BIGINT NOT NULL, revoked BIGINT NULL,
        INDEX idx_sessions_expiry(expires),
        CONSTRAINT fk_sessions_user FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
      "CREATE TABLE IF NOT EXISTS login_attempts (
        identity CHAR(64) PRIMARY KEY, attempts INT NOT NULL,
        window_start BIGINT NOT NULL, locked_until BIGINT NOT NULL DEFAULT 0
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
      "CREATE TABLE IF NOT EXISTS ai_usage_limits (
        user_id BIGINT UNSIGNED PRIMARY KEY, window_start BIGINT NOT NULL,
        calls INT NOT NULL, images INT NOT NULL,
        CONSTRAINT fk_ai_usage_user FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
      "CREATE TABLE IF NOT EXISTS visits (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL, client_uid VARCHAR(120) NOT NULL,
        gh_name VARCHAR(120) NOT NULL DEFAULT '', crop VARCHAR(80) NOT NULL,
        stage VARCHAR(80) NOT NULL DEFAULT '', env_json LONGTEXT NOT NULL,
        symptoms_json LONGTEXT NOT NULL, diagnoses_json LONGTEXT NOT NULL,
        ai_labels_json LONGTEXT NOT NULL, created BIGINT NOT NULL, synced BIGINT NOT NULL,
        UNIQUE KEY uq_visits_user_client(user_id,client_uid),
        INDEX idx_visits_user_created(user_id,created),
        CONSTRAINT fk_visits_user FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
      "CREATE TABLE IF NOT EXISTS dataset (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NULL, client_uid VARCHAR(120) NOT NULL,
        crop VARCHAR(80) NOT NULL, stage VARCHAR(80) NOT NULL DEFAULT '',
        diagnosis VARCHAR(300) NOT NULL, note VARCHAR(2000) NOT NULL DEFAULT '',
        image LONGTEXT NOT NULL, raw_ai LONGTEXT NOT NULL,
        created BIGINT NOT NULL, synced BIGINT NOT NULL,
        UNIQUE KEY uq_dataset_client(client_uid), INDEX idx_dataset_crop(crop)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
      "CREATE TABLE IF NOT EXISTS case_submissions (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL, client_uid VARCHAR(120) NOT NULL,
        crop VARCHAR(80) NOT NULL, stage VARCHAR(80) NOT NULL DEFAULT '',
        diagnosis VARCHAR(300) NOT NULL, note VARCHAR(2000) NOT NULL DEFAULT '',
        image LONGTEXT NOT NULL, raw_ai LONGTEXT NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        reviewer_id BIGINT UNSIGNED NULL, reviewed_at BIGINT NULL,
        review_note VARCHAR(2000) NOT NULL DEFAULT '', created BIGINT NOT NULL,
        UNIQUE KEY uq_cases_user_client(user_id,client_uid),
        INDEX idx_cases_status_created(status,created),
        CONSTRAINT fk_cases_user FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT fk_cases_reviewer FOREIGN KEY(reviewer_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
    ];
    $pdo = db();
    foreach ($sql as $statement) $pdo->exec($statement);
}
function b64url(string $bytes): string { return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '='); }
function password_hash_compat(string $password): string {
    $salt = random_bytes(16); $rounds = 310000;
    $digest = hash_pbkdf2('sha256', $password, $salt, $rounds, 32, true);
    return 'pbkdf2$'.$rounds.'$'.bin2hex($salt).'$'.bin2hex($digest);
}
function password_verify_compat(string $password, string $stored): bool {
    if (str_starts_with($stored, 'pbkdf2$')) {
        $parts = explode('$', $stored);
        if (count($parts)!==4 || !ctype_digit($parts[1])) return false;
        $rounds = (int)$parts[1];
        if ($rounds < 10000 || $rounds > 2000000) return false;
        $salt = hex2bin($parts[2]); $expected = hex2bin($parts[3]);
        if ($salt === false || $expected === false) return false;
        return hash_equals($expected, hash_pbkdf2('sha256', $password, $salt, $rounds, 32, true));
    }
    return hash_equals(hash('sha256', 'dk-salt-'.$password), $stored);
}
function request_json(): array {
    $raw = file_get_contents('php://input');
    $max = max(1000000, min((int)cfg('max_request_body_bytes', 20000000), 100000000));
    if ($raw === false || strlen($raw) > $max) fail('حجم درخواست از سقف مجاز بیشتر است.', 413);
    $data = json_decode($raw, true);
    if (!is_array($data)) fail('بدنه درخواست JSON معتبر نیست.', 400);
    return $data;
}
function bearer_token(): string {
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (!$header && function_exists('getallheaders')) {
        $headers = getallheaders(); $header = $headers['Authorization'] ?? $headers['authorization'] ?? '';
    }
    if (!preg_match('/^Bearer\s+(.+)$/i', trim($header), $m)) fail('توکن نامعتبر یا منقضی است — دوباره وارد شوید.', 401);
    return trim($m[1]);
}
function auth_user(): array {
    $token = bearer_token(); $hash = hash('sha256', $token);
    $q = db()->prepare("SELECT u.id,u.role,u.username,u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.revoked IS NULL AND s.expires>?");
    $q->execute([$hash, now_ts()]); $row = $q->fetch();
    if (!$row) fail('توکن نامعتبر یا منقضی است — دوباره وارد شوید.', 401);
    return $row;
}
function require_admin(array $user): void {
    if (($user['role'] ?? '') !== 'admin') fail('این بخش فقط برای مدیر سامانه قابل دسترسی است.', 403);
}
function client_ip(): string {
    // Use the direct peer address; do not trust arbitrary forwarded headers.
    return substr((string)($_SERVER['REMOTE_ADDR'] ?? 'unknown'), 0, 64);
}
function rate_limit(string $identity, int $window, int $limit, int $lockSeconds, string $message): void {
    $pdo = db(); $pdo->beginTransaction();
    try {
        $q = $pdo->prepare("SELECT * FROM login_attempts WHERE identity=? FOR UPDATE");
        $q->execute([$identity]); $row = $q->fetch(); $now = now_ts();
        if ($row && (int)$row['locked_until'] > $now) {
            $pdo->commit(); fail($message, 429);
        }
        if ($row && $now - (int)$row['window_start'] > $window) {
            $pdo->prepare("DELETE FROM login_attempts WHERE identity=?")->execute([$identity]); $row = null;
        }
        $count = ($row ? (int)$row['attempts'] : 0) + 1;
        $start = $row ? (int)$row['window_start'] : $now;
        $locked = $count >= $limit ? $now + $lockSeconds : 0;
        $stmt = $pdo->prepare("INSERT INTO login_attempts(identity,attempts,window_start,locked_until) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE attempts=VALUES(attempts),window_start=VALUES(window_start),locked_until=VALUES(locked_until)");
        $stmt->execute([$identity,$count,$start,$locked]); $pdo->commit();
    } catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
}
function provision_admin(): void {
    $username = trim((string)cfg('admin_username','')); $password = (string)cfg('admin_password','');
    if (($username === '') !== ($password === '')) fail('برای ساخت مدیر، نام کاربری و گذرواژه مدیر باید هر دو تنظیم شوند.', 500);
    if ($username === '') return;
    if (strlen($username)<3 || strlen($username)>80 || strlen($password)<8 || strlen($password)>200) fail('مشخصات مدیر اولیه خارج از محدوده مجاز است.', 500);
    $pdo=db(); $pdo->beginTransaction();
    try {
        $pdo->exec("INSERT IGNORE INTO app_meta(meta_key,meta_value) VALUES('admin_bootstrap_done','0')");
        $done=$pdo->query("SELECT meta_value FROM app_meta WHERE meta_key='admin_bootstrap_done' FOR UPDATE")->fetchColumn();
        if ($done==='1') { $pdo->commit(); return; }
        $q=$pdo->prepare("SELECT id,pwhash FROM users WHERE username=? FOR UPDATE"); $q->execute([$username]); $row=$q->fetch();
        if ($row) {
            if (!password_verify_compat($password,(string)$row['pwhash'])) {
                $pdo->prepare("UPDATE users SET role='admin',pwhash=?,name='مدیر سامانه' WHERE id=?")
                    ->execute([password_hash_compat($password),$row['id']]);
            } else {
                $pdo->prepare("UPDATE users SET role='admin' WHERE id=?")->execute([$row['id']]);
            }
        } else {
            $pdo->prepare("INSERT INTO users(username,pwhash,name,role,created) VALUES(?,?,?,'admin',?)")
                ->execute([$username,password_hash_compat($password),'مدیر سامانه',now_ts()]);
        }
        $pdo->prepare("UPDATE app_meta SET meta_value='1' WHERE meta_key='admin_bootstrap_done'")->execute();
        $pdo->commit();
    } catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
}
function validate_string($v, int $min, int $max, string $label): string {
    if (!is_string($v)) fail($label.' نامعتبر است.', 422);
    $v=trim($v);
    if (strlen($v)<$min || strlen($v)>$max) fail($label.' خارج از محدوده مجاز است.', 422);
    return $v;
}
function json_string($v): string {
    return json_encode($v, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
}
function ai_config(): ?array {
    $provider=strtolower(trim((string)cfg('ai_provider','')));
    // Keep the Gisoo credential and model separate from the existing Gemini settings.
    $key=trim((string)cfg($provider==='gisoo' ? 'gisoo_api_key' : 'ai_api_key',''));
    $model=trim((string)cfg($provider==='gisoo' ? 'gisoo_model' : 'ai_model',''));
    $base=rtrim(trim((string)cfg('ai_base_url','')),'/');
    if (!in_array($provider,['gemini','openai','custom','gisoo'],true) || $key==='') return null;
    if ($provider==='gisoo') {
        // Pin this provider to Gisoo's Iran endpoint; do not accept a user-controlled host.
        $base='https://ir.gisoo.pro/api/v1';
        if ($model==='') return null;
    }
    if ($provider==='custom') {
        $parts=parse_url($base); $host=strtolower(rtrim((string)($parts['host']??''),'.'));
        $localHttp=($parts['scheme']??'')==='http' && in_array($host,['127.0.0.1','localhost'],true);
        $allowed=array_map(fn($x)=>strtolower(rtrim(trim($x),'.')), (array)cfg('ai_allowed_hosts',[]));
        if ((!$localHttp && ($parts['scheme']??'')!=='https') || !$host || isset($parts['user']) || isset($parts['pass']) || isset($parts['query']) || isset($parts['fragment']) || (($parts['scheme']??'')==='https' && !in_array($host,$allowed,true)) || $model==='') return null;
    }
    return ['provider'=>$provider,'key'=>$key,'model'=>$model,'base_url'=>$base];
}
function http_post_json(string $url, array $headers, array $payload): array {
    $body=json_string($payload);
    $response=''; $statusLine='';
    if (function_exists('curl_init')) {
        $ch=curl_init($url); $tooLarge=false;
        curl_setopt_array($ch,[
          CURLOPT_POST=>true, CURLOPT_POSTFIELDS=>$body, CURLOPT_HTTPHEADER=>$headers,
          CURLOPT_RETURNTRANSFER=>false, CURLOPT_FOLLOWLOCATION=>false,
          CURLOPT_CONNECTTIMEOUT=>15, CURLOPT_TIMEOUT=>90,
          CURLOPT_WRITEFUNCTION=>function($ch,$chunk) use (&$response,&$tooLarge) {
              if (strlen($response)+strlen($chunk)>2000000) { $tooLarge=true; return 0; }
              $response.=$chunk; return strlen($chunk);
          }
        ]);
        $ok=curl_exec($ch); $code=(int)curl_getinfo($ch,CURLINFO_HTTP_CODE); $err=curl_error($ch); curl_close($ch);
        if ($tooLarge) throw new RuntimeException('AI response exceeded size limit.');
        if ($ok===false) {
            error_log('DK AI network error: '.substr(preg_replace('/[\\r\\n]+/',' ',$err),0,300));
            throw new RuntimeException('AI provider network request failed.');
        }
        if ($code<200 || $code>=300) {
            $errorData=json_decode($response,true);
            $providerMessage=is_array($errorData) ? ($errorData['error']['message']??$errorData['message']??'') : '';
            if (!is_string($providerMessage)) $providerMessage='';
            error_log('DK AI upstream HTTP '.$code.($providerMessage!=='' ? ' provider_message='.substr(preg_replace('/[\\r\\n]+/',' ', $providerMessage),0,500) : ''));
            throw new RuntimeException('AI provider returned HTTP '.$code.'.');
        }
    } else {
        $ctx=stream_context_create(['http'=>['method'=>'POST','header'=>implode("\r\n",$headers),'content'=>$body,'timeout'=>90,'ignore_errors'=>true,'follow_location'=>0]]);
        $response=@file_get_contents($url,false,$ctx);
        if ($response===false) throw new RuntimeException('AI provider network request failed.');
        if (strlen($response)>2000000) throw new RuntimeException('AI response exceeded size limit.');
        $statusLine=$http_response_header[0]??'';
        if (!preg_match('/\\s2\\d\\d\\s/',$statusLine)) {
            $code=0;
            if (preg_match('/\\s(\\d{3})\\s/',$statusLine,$m)) $code=(int)$m[1];
            $errorData=json_decode($response,true);
            $providerMessage=is_array($errorData) ? ($errorData['error']['message']??$errorData['message']??'') : '';
            if (!is_string($providerMessage)) $providerMessage='';
            error_log('DK AI upstream HTTP '.$code.($providerMessage!=='' ? ' provider_message='.substr(preg_replace('/[\\r\\n]+/',' ', $providerMessage),0,500) : ''));
            throw new RuntimeException('AI provider returned HTTP '.$code.'.');
        }
    }
    // A successful HTTP response may still be malformed; do not refund it because
    // the provider may already have charged for inference.
    $decoded=json_decode($response,true);
    if (!is_array($decoded)) fail('پاسخ سرویس هوش مصنوعی JSON معتبر نبود.',502);
    return $decoded;
}
function ensure_admin_ready(): void {
    static $ready=false;
    if (!$ready) { init_schema(); provision_admin(); $ready=true; }
}

$method=$_SERVER['REQUEST_METHOD']??'GET';
$uri=parse_url($_SERVER['REQUEST_URI']??'/',PHP_URL_PATH) ?: '/';
$prefix=rtrim((string)cfg('public_base_path',''),'/');
if ($prefix!=='' && str_starts_with($uri,$prefix)) $uri=substr($uri,strlen($prefix)) ?: '/';

try {
    ensure_admin_ready();

    if ($method==='OPTIONS') {
        $origin=$_SERVER['HTTP_ORIGIN']??'';
        $allowed=(array)cfg('cors_origins',[]);
        if ($origin!=='' && in_array($origin,$allowed,true)) {
            header('Access-Control-Allow-Origin: '.$origin); header('Vary: Origin');
            header('Access-Control-Allow-Headers: Authorization, Content-Type');
            header('Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS');
        }
        http_response_code(204); exit;
    }
    $origin=$_SERVER['HTTP_ORIGIN']??'';
    $allowed=(array)cfg('cors_origins',[]);
    if ($origin!=='' && in_array($origin,$allowed,true)) { header('Access-Control-Allow-Origin: '.$origin); header('Vary: Origin'); }

    if ($method==='GET' && $uri==='/api/health') {
        $ai=ai_config(); json_out(['ok'=>true,'service'=>'greenhouse-diagnostic-assistant','ai_configured'=>(bool)$ai,'provider'=>$ai['provider']??null,'model'=>$ai['model']??null]);
    }
    if ($method==='GET' && $uri==='/healthz') json_out(['status'=>'ok','database'=>true]);

    if ($method==='POST' && $uri==='/api/register') {
        $d=request_json(); $username=validate_string($d['username']??null,3,80,'نام کاربری');
        $password=$d['password']??''; if (!is_string($password)||strlen($password)<8||strlen($password)>200) fail('نام کاربری حداقل ۳ و گذرواژه حداقل ۸ نویسه باشد.',400);
        if (isset($d['name']) && !is_string($d['name'])) fail('نام نمایشی نامعتبر است.',422);
        $name=isset($d['name']) && trim($d['name'])!=='' ? validate_string($d['name'],1,120,'نام نمایشی') : $username;
        $ip=client_ip(); $identity=hash('sha256','register|'.$ip);
        $pdo=db(); $pdo->beginTransaction();
        try {
            $q=$pdo->prepare("SELECT * FROM login_attempts WHERE identity=? FOR UPDATE"); $q->execute([$identity]); $a=$q->fetch(); $now=now_ts();
            if ($a && (int)$a['locked_until']>$now) { $pdo->commit(); fail('تعداد ثبت‌نام از این اتصال بیش از حد بوده است؛ یک ساعت دیگر دوباره امتحان کنید.',429); }
            if ($a && $now-(int)$a['window_start']>3600) { $pdo->prepare("DELETE FROM login_attempts WHERE identity=?")->execute([$identity]); $a=null; }
            $count=($a?(int)$a['attempts']:0)+1; $start=$a?(int)$a['window_start']:$now; $locked=$count>=5?$now+3600:0;
            $pdo->prepare("INSERT INTO login_attempts(identity,attempts,window_start,locked_until) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE attempts=VALUES(attempts),window_start=VALUES(window_start),locked_until=VALUES(locked_until)")->execute([$identity,$count,$start,$locked]);
            $pdo->prepare("INSERT INTO users(username,pwhash,name,role,created) VALUES(?,?,?,'expert',?)")->execute([$username,password_hash_compat($password),$name,$now]);
            $pdo->commit();
        } catch (PDOException $e) { if ($pdo->inTransaction()) $pdo->rollBack(); if ($e->getCode()==='23000') fail('این نام کاربری قبلاً ثبت شده است.',409); throw $e; }
        json_out(['ok'=>true,'role'=>'expert','message'=>'حساب کارشناس ایجاد شد.']);
    }
    if ($method==='POST' && $uri==='/api/login') {
        $d=request_json(); $username=validate_string($d['username']??null,1,80,'نام کاربری'); $password=$d['password']??'';
        if (!is_string($password)||strlen($password)>200) fail('نام کاربری یا گذرواژه اشتباه است.',401);
        $identity=hash('sha256',strtolower($username).'|'.client_ip()); $pdo=db(); $pdo->beginTransaction();
        try {
            $q=$pdo->prepare("SELECT * FROM login_attempts WHERE identity=? FOR UPDATE"); $q->execute([$identity]); $a=$q->fetch(); $now=now_ts();
            if ($a && (int)$a['locked_until']>$now) { $pdo->commit(); fail('تلاش‌های ورود بیش از حد بوده است؛ ۱۵ دقیقه دیگر دوباره امتحان کنید.',429); }
            if ($a && $now-(int)$a['window_start']>900) { $pdo->prepare("DELETE FROM login_attempts WHERE identity=?")->execute([$identity]); $a=null; }
            $q=$pdo->prepare("SELECT * FROM users WHERE username=?"); $q->execute([$username]); $row=$q->fetch();
            if (!$row || !password_verify_compat($password,(string)$row['pwhash'])) {
                $count=($a?(int)$a['attempts']:0)+1; $start=$a?(int)$a['window_start']:$now; $locked=$count>=10?$now+900:0;
                $pdo->prepare("INSERT INTO login_attempts(identity,attempts,window_start,locked_until) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE attempts=VALUES(attempts),window_start=VALUES(window_start),locked_until=VALUES(locked_until)")->execute([$identity,$count,$start,$locked]);
                $pdo->commit(); fail('نام کاربری یا گذرواژه اشتباه است.',401);
            }
            $pdo->prepare("DELETE FROM login_attempts WHERE identity=?")->execute([$identity]);
            // Transparently upgrade legacy unsalted SHA-256 password hashes after a successful login.
            if (!str_starts_with((string)$row['pwhash'], 'pbkdf2$')) {
                $pdo->prepare("UPDATE users SET pwhash=? WHERE id=?")->execute([password_hash_compat($password),(int)$row['id']]);
            }
            $token=b64url(random_bytes(32));
            $ttl=max(3600,min((int)cfg('session_ttl_seconds',2592000),7776000)); $expires=$now+$ttl;
            $pdo->prepare("DELETE FROM sessions WHERE expires<=? OR revoked IS NOT NULL")->execute([$now]);
            $pdo->prepare("INSERT INTO sessions(token_hash,user_id,created,expires) VALUES(?,?,?,?)")->execute([hash('sha256',$token),$row['id'],$now,$expires]);
            $pdo->commit();
            json_out(['token'=>$token,'name'=>$row['name'],'role'=>$row['role']?:'expert','expires_at'=>$expires]);
        } catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
    }
    if ($method==='POST' && $uri==='/api/logout') {
        $u=auth_user(); $token=bearer_token();
        db()->prepare("UPDATE sessions SET revoked=? WHERE token_hash=? AND user_id=? AND revoked IS NULL")->execute([now_ts(),hash('sha256',$token),$u['id']]);
        json_out(['ok'=>true]);
    }
    if ($method==='GET' && $uri==='/api/ai/status') {
        auth_user(); $ai=ai_config(); json_out(['configured'=>(bool)$ai,'provider'=>$ai['provider']??null,'model'=>$ai['model']??null]);
    }
    if ($method==='POST' && $uri==='/api/ai/analyze') {
        $u=auth_user(); $d=request_json(); $prompt=$d['prompt']??''; $images=$d['images']??[]; $detail=$d['detail']??'low';
        if (!is_string($prompt)||strlen($prompt)<30||strlen($prompt)>20000) fail('متن درخواست تحلیل نامعتبر است.',422);
        if (!is_array($images)||count($images)<1||count($images)>3) fail('برای تحلیل یک تا سه تصویر لازم است.',422);
        if (!in_array($detail,['low','high'],true)) fail('کیفیت تصویر نامعتبر است.',400);
        foreach ($images as $image) {
            if (!is_string($image)||$image===''||strlen($image)>5500000||base64_decode($image,true)===false) fail('حجم یا قالب تصویر نامعتبر است.',413);
        }
        $ai=ai_config(); if (!$ai) fail('سرویس هوش مصنوعی روی سرور پیکربندی نشده است.',503);
        $calls=max(1,min((int)cfg('ai_max_calls_per_hour',20),1000)); $imageLimit=max(1,min((int)cfg('ai_max_images_per_hour',60),3000)); $pdo=db(); $pdo->beginTransaction();
        $q=$pdo->prepare("SELECT * FROM ai_usage_limits WHERE user_id=? FOR UPDATE"); $q->execute([$u['id']]); $usage=$q->fetch();
        $now=now_ts();
        if (!$usage || $now-(int)$usage['window_start']>=3600) { $usedCalls=0;$usedImages=0;$window=$now; } else { $usedCalls=(int)$usage['calls'];$usedImages=(int)$usage['images'];$window=(int)$usage['window_start']; } $over=$usedCalls >= $calls || $usedImages+count($images)>$imageLimit;
        if ($over) { $pdo->rollBack(); fail('سقف تحلیل هوش مصنوعی این حساب در یک ساعت گذشته تکمیل شده است.',429); }
        $pdo->prepare("INSERT INTO ai_usage_limits(user_id,window_start,calls,images) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE window_start=VALUES(window_start),calls=VALUES(calls),images=VALUES(images)")->execute([$u['id'],$window,$usedCalls+1,$usedImages+count($images)]);
        $pdo->commit();
        $provider=$ai['provider']; $model=$ai['model'];
        if ($provider==='gemini') {
            $model=$model?:'gemini-2.5-flash'; $parts=[['text'=>$prompt]];
            foreach($images as $image) $parts[]=['inline_data'=>['mime_type'=>'image/jpeg','data'=>$image]];
            $url='https://generativelanguage.googleapis.com/v1beta/models/'.rawurlencode($model).':generateContent';
            $headers=['Content-Type: application/json','x-goog-api-key: '.$ai['key']];
            $payload=['contents'=>[['parts'=>$parts]],'generationConfig'=>['temperature'=>0.2,'responseMimeType'=>'application/json']];
        } else {
            $model=$model?:'gpt-4o-mini'; $base=$provider==='openai'?'https://api.openai.com/v1':$ai['base_url'];
            $content=[['type'=>'text','text'=>$prompt]];
            foreach($images as $image) $content[]=['type'=>'image_url','image_url'=>['url'=>'data:image/jpeg;base64,'.$image,'detail'=>$detail]];
            $url=$base.'/chat/completions'; $headers=['Content-Type: application/json','Authorization: Bearer '.$ai['key']];
            $payload=['model'=>$model,'messages'=>[['role'=>'user','content'=>$content]],'temperature'=>0.2,'response_format'=>['type'=>'json_object']];
        }
        try {
            $result=http_post_json($url,$headers,$payload);
        } catch (Throwable $e) {
            // The reservation protects concurrent requests. Refund it when the provider call itself fails.
            try {
                $refund=$pdo->prepare("UPDATE ai_usage_limits SET calls=GREATEST(calls-1,0), images=GREATEST(images-?,0) WHERE user_id=? AND window_start=?");
                $refund->execute([count($images),$u['id'],$window]);
            } catch (Throwable $refundError) {
                error_log('DK AI usage refund failed: '.$refundError->getMessage());
            }
            throw $e;
        }
        $output=$provider==='gemini'?($result['candidates'][0]['content']['parts'][0]['text']??null):($result['choices'][0]['message']['content']??null);
        if (!is_string($output)) fail('پاسخ سرویس هوش مصنوعی ساختار مورد انتظار را نداشت.',502);
        json_out(['text'=>$output,'provider'=>$provider,'model'=>$model]);
    }
    if ($method==='POST' && $uri==='/api/visits/sync') {
        $u=auth_user(); $items=request_json(); if (!array_is_list($items)) fail('ساختار بازدیدها نامعتبر است.',422);
        $added=0;$updated=0;$pdo=db(); $pdo->beginTransaction();
        foreach($items as $v) {
            if (!is_array($v)) fail('ساختار بازدید نامعتبر است.',422);
            $uid=validate_string($v['client_uid']??null,1,120,'شناسه بازدید'); $crop=validate_string($v['crop']??null,1,80,'محصول');
            $gh=isset($v['gh_name'])?validate_string($v['gh_name'],0,120,'نام گلخانه'):'';
            $stage=isset($v['stage'])?validate_string($v['stage'],0,80,'مرحله رشد'):'';
            $q=$pdo->prepare("SELECT id FROM visits WHERE user_id=? AND client_uid=?");$q->execute([$u['id'],$uid]);$exists=$q->fetchColumn();
            $values=[$gh,$crop,$stage,json_string($v['env']??new stdClass()),json_string($v['symptoms']??[]),json_string($v['diagnoses']??[]),json_string($v['ai_labels']??[]),now_ts(),$u['id'],$uid];
            if($exists) {
                $pdo->prepare("UPDATE visits SET gh_name=?,crop=?,stage=?,env_json=?,symptoms_json=?,diagnoses_json=?,ai_labels_json=?,synced=? WHERE user_id=? AND client_uid=?")->execute($values);$updated++;
            } else {
                $pdo->prepare("INSERT INTO visits(gh_name,crop,stage,env_json,symptoms_json,diagnoses_json,ai_labels_json,synced,user_id,client_uid,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)")->execute([...$values,now_ts()]);$added++;
            }
        }
        $pdo->commit(); json_out(['ok'=>true,'added'=>$added,'updated'=>$updated]);
    }
    if ($method==='GET' && $uri==='/api/visits') {
        $u=auth_user();$limit=max(1,min((int)($_GET['limit']??50),200));
        $q=db()->prepare("SELECT id,gh_name,crop,stage,env_json,symptoms_json,diagnoses_json,created FROM visits WHERE user_id=? ORDER BY created DESC LIMIT ".$limit);$q->execute([$u['id']]);$rows=[];
        foreach($q->fetchAll() as $r) $rows[]=['id'=>$r['id'],'gh_name'=>$r['gh_name'],'crop'=>$r['crop'],'stage'=>$r['stage'],'env'=>json_decode($r['env_json'],true)?:new stdClass(),'diagnoses'=>json_decode($r['diagnoses_json'],true)?:[],'created'=>(int)$r['created']];
        json_out($rows);
    }
    if ($method==='POST' && $uri==='/api/cases/submit') {
        $u=auth_user();$items=request_json();if(!array_is_list($items)) fail('ساختار پرونده‌ها نامعتبر است.',422);$added=0;$pdo=db();
        foreach($items as $v) {
            if(!is_array($v)) fail('ساختار پرونده نامعتبر است.',422);
            $uid=validate_string($v['client_uid']??null,1,120,'شناسه پرونده');$crop=validate_string($v['crop']??null,1,80,'محصول');
            $stage=isset($v['stage'])?validate_string($v['stage'],0,80,'مرحله رشد'):'';
            $diagnosis=validate_string($v['diagnosis']??null,1,300,'تشخیص');$note=isset($v['note'])?validate_string($v['note'],0,2000,'یادداشت'):'';
            $image=$v['image']??'';if(!is_string($image)||strlen($image)<20||strlen($image)>6000000||!preg_match('#^data:image/(jpeg|png|webp);base64,#i',$image)) fail('تصویر پرونده معتبر نیست.',422);
            $raw=$v['raw_ai']??[];if(!is_array($raw)) fail('داده تحلیل هوش مصنوعی نامعتبر است.',422);
            $q=$pdo->prepare("INSERT IGNORE INTO case_submissions(user_id,client_uid,crop,stage,diagnosis,note,image,raw_ai,status,created) VALUES(?,?,?,?,?,?,?,?,'pending',?)");
            $q->execute([$u['id'],$uid,$crop,$stage,$diagnosis,$note,$image,json_string($raw),now_ts()]);$added+=$q->rowCount();
        }
        json_out(['ok'=>true,'submitted'=>$added,'status'=>'pending']);
    }
    if ($method==='GET' && $uri==='/api/admin/cases/pending') {
        $u=auth_user();require_admin($u);
        $rows=db()->query("SELECT c.*,u.name AS submitter_name,u.username AS submitter_username FROM case_submissions c JOIN users u ON u.id=c.user_id WHERE c.status='pending' ORDER BY c.created ASC")->fetchAll();
        foreach($rows as &$r) { $r['id']=(int)$r['id'];$r['user_id']=(int)$r['user_id'];$r['created']=(int)$r['created'];$r['raw_ai']=json_decode($r['raw_ai'],true)?:new stdClass(); } unset($r);
        json_out($rows);
    }
    if ($method==='POST' && preg_match('#^/api/admin/cases/([0-9]+)/review$#',$uri,$m)) {
        $u=auth_user();require_admin($u);$id=(int)$m[1];$d=request_json();$action=$d['action']??'';
        if(!in_array($action,['approve','reject'],true)) fail('عملیات نامعتبر است.',400);
        $pdo=db();$pdo->beginTransaction();
        try {
            $q=$pdo->prepare("SELECT * FROM case_submissions WHERE id=? FOR UPDATE");$q->execute([$id]);$row=$q->fetch();
            if(!$row) { $pdo->rollBack();fail('پرونده پیدا نشد.',404); }
            if($row['status']!=='pending') { $pdo->rollBack();fail('این پرونده قبلاً بررسی شده است.',409); }
            $note=isset($d['note'])?validate_string($d['note'],0,2000,'یادداشت مدیر'):'';
            if($action==='approve') {
                $diagnosis=isset($d['diagnosis'])&&$d['diagnosis']!==null?validate_string($d['diagnosis'],1,300,'تشخیص نهایی'):trim($row['diagnosis']);
                if($diagnosis==='') { $pdo->rollBack();fail('تشخیص نهایی الزامی است.',400); }
                $pdo->prepare("INSERT IGNORE INTO dataset(user_id,client_uid,crop,stage,diagnosis,note,image,raw_ai,created,synced) VALUES(?,?,?,?,?,?,?,?,?,?)")
                    ->execute([$row['user_id'],'approved-'.$id,$row['crop'],$row['stage'],$diagnosis,$row['note'],$row['image'],$row['raw_ai']?:'{}',now_ts(),now_ts()]);
                $pdo->prepare("UPDATE case_submissions SET status='approved',diagnosis=?,reviewer_id=?,reviewed_at=?,review_note=? WHERE id=? AND status='pending'")
                    ->execute([$diagnosis,$u['id'],now_ts(),$note,$id]);
            } else {
                $pdo->prepare("UPDATE case_submissions SET status='rejected',reviewer_id=?,reviewed_at=?,review_note=? WHERE id=? AND status='pending'")
                    ->execute([$u['id'],now_ts(),$note,$id]);
            }
            $pdo->commit();
        } catch(Throwable $e) { if($pdo->inTransaction())$pdo->rollBack();throw $e; }
        json_out(['ok'=>true,'status'=>$action]);
    }
    if ($method==='POST' && $uri==='/api/dataset/sync') {
        auth_user(); fail('ثبت مستقیم دیتاست غیرفعال است؛ پرونده باید برای تأیید مدیر ارسال شود.',403);
    }
    if ($method==='GET' && $uri==='/api/dataset/stats') {
        $u=auth_user();$total=(int)db()->query("SELECT COUNT(*) FROM dataset")->fetchColumn();
        $by=[];foreach(db()->query("SELECT crop,COUNT(*) n FROM dataset GROUP BY crop")->fetchAll() as $r)$by[$r['crop']]=(int)$r['n'];
        $pending=($u['role']==='admin')?(int)db()->query("SELECT COUNT(*) FROM case_submissions WHERE status='pending'")->fetchColumn():0;
        json_out(['total'=>$total,'by_crop'=>(object)$by,'pending'=>$pending]);
    }
    if ($method==='GET' && $uri==='/api/dataset') {
        auth_user();$limit=max(1,min((int)($_GET['limit']??100),500));
        $q=db()->query("SELECT id,crop,stage,diagnosis,note,image,raw_ai,created FROM dataset ORDER BY created DESC LIMIT ".$limit);$rows=$q->fetchAll();
        foreach($rows as &$r){$r['id']=(int)$r['id'];$r['raw_ai']=json_decode($r['raw_ai'],true)?:new stdClass();$r['created']=(int)$r['created'];}unset($r);
        json_out($rows);
    }
    if ($method==='DELETE' && preg_match('#^/api/dataset/(.+)$#',$uri,$m)) {
        $u=auth_user();require_admin($u);$uid=rawurldecode($m[1]);
        db()->prepare("DELETE FROM dataset WHERE client_uid=?")->execute([$uid]);json_out(['ok'=>true]);
    }
    fail('مسیر API پیدا نشد.',404);
} catch (Throwable $e) {
    if ($e instanceof PDOException) {
        error_log('DK database/API error: '.$e->getMessage());
        fail('خطای داخلی پایگاه داده یا سرویس رخ داد.',500);
    }
    error_log('DK API error: '.$e->getMessage());
    fail('خطای داخلی سرور رخ داد.',500);
}
)) {
                $pdo->prepare("UPDATE users SET pwhash=? WHERE id=?")->execute([password_hash_compat($password),(int)$row['id']]);
            }
            $token=b64url(random_bytes(32)); $ttl=max(3600,min((int)cfg('session_ttl_seconds',2592000),7776000)); $expires=$now+$ttl;
            $pdo->prepare("DELETE FROM sessions WHERE expires<=? OR revoked IS NOT NULL")->execute([$now]);
            $pdo->prepare("INSERT INTO sessions(token_hash,user_id,created,expires) VALUES(?,?,?,?)")->execute([hash('sha256',$token),$row['id'],$now,$expires]);
            $pdo->commit();
            json_out(['token'=>$token,'name'=>$row['name'],'role'=>$row['role']?:'expert','expires_at'=>$expires]);
        } catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
    }
    if ($method==='POST' && $uri==='/api/logout') {
        $u=auth_user(); $token=bearer_token();
        db()->prepare("UPDATE sessions SET revoked=? WHERE token_hash=? AND user_id=? AND revoked IS NULL")->execute([now_ts(),hash('sha256',$token),$u['id']]);
        json_out(['ok'=>true]);
    }
    if ($method==='GET' && $uri==='/api/ai/status') {
        auth_user(); $ai=ai_config(); json_out(['configured'=>(bool)$ai,'provider'=>$ai['provider']??null,'model'=>$ai['model']??null]);
    }
    if ($method==='POST' && $uri==='/api/ai/analyze') {
        $u=auth_user(); $d=request_json(); $prompt=$d['prompt']??''; $images=$d['images']??[]; $detail=$d['detail']??'low';
        if (!is_string($prompt)||strlen($prompt)<30||strlen($prompt)>20000) fail('متن درخواست تحلیل نامعتبر است.',422);
        if (!is_array($images)||count($images)<1||count($images)>3) fail('برای تحلیل یک تا سه تصویر لازم است.',422);
        if (!in_array($detail,['low','high'],true)) fail('کیفیت تصویر نامعتبر است.',400);
        foreach ($images as $image) {
            if (!is_string($image)||$image===''||strlen($image)>5500000||base64_decode($image,true)===false) fail('حجم یا قالب تصویر نامعتبر است.',413);
        }
        $ai=ai_config(); if (!$ai) fail('سرویس هوش مصنوعی روی سرور پیکربندی نشده است.',503);
        $calls=max(1,min((int)cfg('ai_max_calls_per_hour',20),1000)); $imageLimit=max(1,min((int)cfg('ai_max_images_per_hour',60),3000)); $pdo=db(); $pdo->beginTransaction();
        $q=$pdo->prepare("SELECT * FROM ai_usage_limits WHERE user_id=? FOR UPDATE"); $q->execute([$u['id']]); $usage=$q->fetch();
        $now=now_ts();
        if (!$usage || $now-(int)$usage['window_start']>=3600) { $usedCalls=0;$usedImages=0;$window=$now; } else { $usedCalls=(int)$usage['calls'];$usedImages=(int)$usage['images'];$window=(int)$usage['window_start']; } $over=$usedCalls >= $calls || $usedImages+count($images)>$imageLimit;
        if ($over) { $pdo->rollBack(); fail('سقف تحلیل هوش مصنوعی این حساب در یک ساعت گذشته تکمیل شده است.',429); }
        $pdo->prepare("INSERT INTO ai_usage_limits(user_id,window_start,calls,images) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE window_start=VALUES(window_start),calls=VALUES(calls),images=VALUES(images)")->execute([$u['id'],$window,$usedCalls+1,$usedImages+count($images)]);
        $pdo->commit();
        $provider=$ai['provider']; $model=$ai['model'];
        if ($provider==='gemini') {
            $model=$model?:'gemini-2.5-flash'; $parts=[['text'=>$prompt]];
            foreach($images as $image) $parts[]=['inline_data'=>['mime_type'=>'image/jpeg','data'=>$image]];
            $url='https://generativelanguage.googleapis.com/v1beta/models/'.rawurlencode($model).':generateContent';
            $headers=['Content-Type: application/json','x-goog-api-key: '.$ai['key']];
            $payload=['contents'=>[['parts'=>$parts]],'generationConfig'=>['temperature'=>0.2,'responseMimeType'=>'application/json']];
        } else {
            $model=$model?:'gpt-4o-mini'; $base=$provider==='openai'?'https://api.openai.com/v1':$ai['base_url'];
            $content=[['type'=>'text','text'=>$prompt]];
            foreach($images as $image) $content[]=['type'=>'image_url','image_url'=>['url'=>'data:image/jpeg;base64,'.$image,'detail'=>$detail]];
            $url=$base.'/chat/completions'; $headers=['Content-Type: application/json','Authorization: Bearer '.$ai['key']];
            $payload=['model'=>$model,'messages'=>[['role'=>'user','content'=>$content]],'temperature'=>0.2,'response_format'=>['type'=>'json_object']];
        }
        try {
            $result=http_post_json($url,$headers,$payload);
        } catch (Throwable $e) {
            // The reservation protects concurrent requests. Refund it when the provider call itself fails.
            try {
                $refund=$pdo->prepare("UPDATE ai_usage_limits SET calls=GREATEST(calls-1,0), images=GREATEST(images-?,0) WHERE user_id=? AND window_start=?");
                $refund->execute([count($images),$u['id'],$window]);
            } catch (Throwable $refundError) {
                error_log('DK AI usage refund failed: '.$refundError->getMessage());
            }
            throw $e;
        }
        $output=$provider==='gemini'?($result['candidates'][0]['content']['parts'][0]['text']??null):($result['choices'][0]['message']['content']??null);
        if (!is_string($output)) fail('پاسخ سرویس هوش مصنوعی ساختار مورد انتظار را نداشت.',502);
        json_out(['text'=>$output,'provider'=>$provider,'model'=>$model]);
    }
    if ($method==='POST' && $uri==='/api/visits/sync') {
        $u=auth_user(); $items=request_json(); if (!array_is_list($items)) fail('ساختار بازدیدها نامعتبر است.',422);
        $added=0;$updated=0;$pdo=db(); $pdo->beginTransaction();
        foreach($items as $v) {
            if (!is_array($v)) fail('ساختار بازدید نامعتبر است.',422);
            $uid=validate_string($v['client_uid']??null,1,120,'شناسه بازدید'); $crop=validate_string($v['crop']??null,1,80,'محصول');
            $gh=isset($v['gh_name'])?validate_string($v['gh_name'],0,120,'نام گلخانه'):'';
            $stage=isset($v['stage'])?validate_string($v['stage'],0,80,'مرحله رشد'):'';
            $q=$pdo->prepare("SELECT id FROM visits WHERE user_id=? AND client_uid=?");$q->execute([$u['id'],$uid]);$exists=$q->fetchColumn();
            $values=[$gh,$crop,$stage,json_string($v['env']??new stdClass()),json_string($v['symptoms']??[]),json_string($v['diagnoses']??[]),json_string($v['ai_labels']??[]),now_ts(),$u['id'],$uid];
            if($exists) {
                $pdo->prepare("UPDATE visits SET gh_name=?,crop=?,stage=?,env_json=?,symptoms_json=?,diagnoses_json=?,ai_labels_json=?,synced=? WHERE user_id=? AND client_uid=?")->execute($values);$updated++;
            } else {
                $pdo->prepare("INSERT INTO visits(gh_name,crop,stage,env_json,symptoms_json,diagnoses_json,ai_labels_json,synced,user_id,client_uid,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)")->execute([...$values,now_ts()]);$added++;
            }
        }
        $pdo->commit(); json_out(['ok'=>true,'added'=>$added,'updated'=>$updated]);
    }
    if ($method==='GET' && $uri==='/api/visits') {
        $u=auth_user();$limit=max(1,min((int)($_GET['limit']??50),200));
        $q=db()->prepare("SELECT id,gh_name,crop,stage,env_json,symptoms_json,diagnoses_json,created FROM visits WHERE user_id=? ORDER BY created DESC LIMIT ".$limit);$q->execute([$u['id']]);$rows=[];
        foreach($q->fetchAll() as $r) $rows[]=['id'=>$r['id'],'gh_name'=>$r['gh_name'],'crop'=>$r['crop'],'stage'=>$r['stage'],'env'=>json_decode($r['env_json'],true)?:new stdClass(),'diagnoses'=>json_decode($r['diagnoses_json'],true)?:[],'created'=>(int)$r['created']];
        json_out($rows);
    }
    if ($method==='POST' && $uri==='/api/cases/submit') {
        $u=auth_user();$items=request_json();if(!array_is_list($items)) fail('ساختار پرونده‌ها نامعتبر است.',422);$added=0;$pdo=db();
        foreach($items as $v) {
            if(!is_array($v)) fail('ساختار پرونده نامعتبر است.',422);
            $uid=validate_string($v['client_uid']??null,1,120,'شناسه پرونده');$crop=validate_string($v['crop']??null,1,80,'محصول');
            $stage=isset($v['stage'])?validate_string($v['stage'],0,80,'مرحله رشد'):'';
            $diagnosis=validate_string($v['diagnosis']??null,1,300,'تشخیص');$note=isset($v['note'])?validate_string($v['note'],0,2000,'یادداشت'):'';
            $image=$v['image']??'';if(!is_string($image)||strlen($image)<20||strlen($image)>6000000||!preg_match('#^data:image/(jpeg|png|webp);base64,#i',$image)) fail('تصویر پرونده معتبر نیست.',422);
            $raw=$v['raw_ai']??[];if(!is_array($raw)) fail('داده تحلیل هوش مصنوعی نامعتبر است.',422);
            $q=$pdo->prepare("INSERT IGNORE INTO case_submissions(user_id,client_uid,crop,stage,diagnosis,note,image,raw_ai,status,created) VALUES(?,?,?,?,?,?,?,?,'pending',?)");
            $q->execute([$u['id'],$uid,$crop,$stage,$diagnosis,$note,$image,json_string($raw),now_ts()]);$added+=$q->rowCount();
        }
        json_out(['ok'=>true,'submitted'=>$added,'status'=>'pending']);
    }
    if ($method==='GET' && $uri==='/api/admin/cases/pending') {
        $u=auth_user();require_admin($u);
        $rows=db()->query("SELECT c.*,u.name AS submitter_name,u.username AS submitter_username FROM case_submissions c JOIN users u ON u.id=c.user_id WHERE c.status='pending' ORDER BY c.created ASC")->fetchAll();
        foreach($rows as &$r) { $r['id']=(int)$r['id'];$r['user_id']=(int)$r['user_id'];$r['created']=(int)$r['created'];$r['raw_ai']=json_decode($r['raw_ai'],true)?:new stdClass(); } unset($r);
        json_out($rows);
    }
    if ($method==='POST' && preg_match('#^/api/admin/cases/([0-9]+)/review$#',$uri,$m)) {
        $u=auth_user();require_admin($u);$id=(int)$m[1];$d=request_json();$action=$d['action']??'';
        if(!in_array($action,['approve','reject'],true)) fail('عملیات نامعتبر است.',400);
        $pdo=db();$pdo->beginTransaction();
        try {
            $q=$pdo->prepare("SELECT * FROM case_submissions WHERE id=? FOR UPDATE");$q->execute([$id]);$row=$q->fetch();
            if(!$row) { $pdo->rollBack();fail('پرونده پیدا نشد.',404); }
            if($row['status']!=='pending') { $pdo->rollBack();fail('این پرونده قبلاً بررسی شده است.',409); }
            $note=isset($d['note'])?validate_string($d['note'],0,2000,'یادداشت مدیر'):'';
            if($action==='approve') {
                $diagnosis=isset($d['diagnosis'])&&$d['diagnosis']!==null?validate_string($d['diagnosis'],1,300,'تشخیص نهایی'):trim($row['diagnosis']);
                if($diagnosis==='') { $pdo->rollBack();fail('تشخیص نهایی الزامی است.',400); }
                $pdo->prepare("INSERT IGNORE INTO dataset(user_id,client_uid,crop,stage,diagnosis,note,image,raw_ai,created,synced) VALUES(?,?,?,?,?,?,?,?,?,?)")
                    ->execute([$row['user_id'],'approved-'.$id,$row['crop'],$row['stage'],$diagnosis,$row['note'],$row['image'],$row['raw_ai']?:'{}',now_ts(),now_ts()]);
                $pdo->prepare("UPDATE case_submissions SET status='approved',diagnosis=?,reviewer_id=?,reviewed_at=?,review_note=? WHERE id=? AND status='pending'")
                    ->execute([$diagnosis,$u['id'],now_ts(),$note,$id]);
            } else {
                $pdo->prepare("UPDATE case_submissions SET status='rejected',reviewer_id=?,reviewed_at=?,review_note=? WHERE id=? AND status='pending'")
                    ->execute([$u['id'],now_ts(),$note,$id]);
            }
            $pdo->commit();
        } catch(Throwable $e) { if($pdo->inTransaction())$pdo->rollBack();throw $e; }
        json_out(['ok'=>true,'status'=>$action]);
    }
    if ($method==='POST' && $uri==='/api/dataset/sync') {
        auth_user(); fail('ثبت مستقیم دیتاست غیرفعال است؛ پرونده باید برای تأیید مدیر ارسال شود.',403);
    }
    if ($method==='GET' && $uri==='/api/dataset/stats') {
        $u=auth_user();$total=(int)db()->query("SELECT COUNT(*) FROM dataset")->fetchColumn();
        $by=[];foreach(db()->query("SELECT crop,COUNT(*) n FROM dataset GROUP BY crop")->fetchAll() as $r)$by[$r['crop']]=(int)$r['n'];
        $pending=($u['role']==='admin')?(int)db()->query("SELECT COUNT(*) FROM case_submissions WHERE status='pending'")->fetchColumn():0;
        json_out(['total'=>$total,'by_crop'=>(object)$by,'pending'=>$pending]);
    }
    if ($method==='GET' && $uri==='/api/dataset') {
        auth_user();$limit=max(1,min((int)($_GET['limit']??100),500));
        $q=db()->query("SELECT id,crop,stage,diagnosis,note,image,raw_ai,created FROM dataset ORDER BY created DESC LIMIT ".$limit);$rows=$q->fetchAll();
        foreach($rows as &$r){$r['id']=(int)$r['id'];$r['raw_ai']=json_decode($r['raw_ai'],true)?:new stdClass();$r['created']=(int)$r['created'];}unset($r);
        json_out($rows);
    }
    if ($method==='DELETE' && preg_match('#^/api/dataset/(.+)$#',$uri,$m)) {
        $u=auth_user();require_admin($u);$uid=rawurldecode($m[1]);
        db()->prepare("DELETE FROM dataset WHERE client_uid=?")->execute([$uid]);json_out(['ok'=>true]);
    }
    fail('مسیر API پیدا نشد.',404);
} catch (Throwable $e) {
    if ($e instanceof PDOException) {
        error_log('DK database/API error: '.$e->getMessage());
        fail('خطای داخلی پایگاه داده یا سرویس رخ داد.',500);
    }
    error_log('DK API error: '.$e->getMessage());
    fail('خطای داخلی سرور رخ داد.',500);
}
