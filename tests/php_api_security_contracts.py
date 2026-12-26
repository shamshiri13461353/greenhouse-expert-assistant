#!/usr/bin/env python3
"""Static security contracts for the PHP/MariaDB API.

These checks do not replace authenticated integration tests against MariaDB.
They guard critical authorization and dataset-exposure invariants against
accidental source regressions in CI.
"""
from pathlib import Path
import re
import sys

source = Path("backend-php/api.php").read_text(encoding="utf-8")
checks = []

def check(label, condition):
    checks.append((label, bool(condition)))

def route_block(route, next_route_markers=()):
    start = source.find(route)
    if start < 0:
        return ""
    ends = [source.find(marker, start + len(route)) for marker in next_route_markers]
    ends = [pos for pos in ends if pos >= 0]
    return source[start:min(ends)] if ends else source[start:start + 5000]

pending = route_block("if ($method==='GET' && $uri==='/api/admin/cases/pending')", ["if ($method==='POST' && preg_match('#^/api/admin/cases/"])
review = route_block("if ($method==='POST' && preg_match('#^/api/admin/cases/([0-9]+)/review$#'", ["if ($method==='POST' && $uri==='/api/dataset/sync')"])
delete = route_block("if ($method==='DELETE' && preg_match('#^/api/dataset/")
dataset = route_block("if ($method==='GET' && $uri==='/api/dataset')", ["if ($method==='DELETE' && preg_match('#^/api/dataset/"])
register = route_block("if ($method==='POST' && $uri==='/api/register')", ["if ($method==='POST' && $uri==='/api/login')"])

check("pending-case listing requires admin", "auth_user();require_admin($u);" in pending)
check("case review requires admin before reading request", "auth_user();require_admin($u);" in review)
check("dataset deletion route requires admin", "require_admin($u)" in delete)
check("registration assigns expert role server-side", "'expert'" in register and "role" in register)
check("direct dataset sync is forbidden", "ثبت مستقیم دیتاست غیرفعال است" in source and "fail(" in source[source.find("if ($method==='POST' && $uri==='/api/dataset/sync')"):])
select_match = re.search(r'SELECT\s+(.+?)\s+FROM\s+dataset', dataset, re.I | re.S)
public_columns = {column.strip().lower() for column in select_match.group(1).split(",")} if select_match else set()
check("public dataset excludes free-form note and raw AI", bool(select_match) and public_columns == {"id", "crop", "stage", "diagnosis", "image", "created"} and "raw_ai" not in public_columns and "note" not in public_columns)
check("dataset has one insertion site, inside review approval", source.count("INSERT INTO dataset(") + source.count("INSERT IGNORE INTO dataset(") == 1 and "INSERT IGNORE INTO dataset(" in review)
login = route_block("if ($method==='POST' && $uri==='/api/login')", ["if ($method==='POST' && $uri==='/api/logout')"])
logout = route_block("if ($method==='POST' && $uri==='/api/logout')", ["if ($method==='GET' && $uri==='/api/ai/status')"])
auth = route_block("function auth_user(): array", ["function require_admin"])

check("session lookup rejects revoked and expired tokens", "s.revoked IS NULL" in auth and "s.expires>?" in auth)
check("login stores only token hash with bounded expiry", "hash('sha256',$token)" in login and "INSERT INTO sessions(token_hash,user_id,created,expires)" in login and "$ttl=max(3600,min((int)cfg('session_ttl_seconds',2592000),7776000))" in login)
check("login response returns expiry and database role, not requested role", "'expires_at'=>$expires" in login and "'role'=>$row['role']" in login and "$d['role']" not in login)
check("logout revokes only the authenticated user's active token", "auth_user()" in logout and "SET revoked=?" in logout and "token_hash=? AND user_id=? AND revoked IS NULL" in logout)
submission = route_block("if ($method==='POST' && $uri==='/api/cases/submit')", ["if ($method==='GET' && $uri==='/api/admin/cases/pending')"])
check("case image bytes must match declared JPEG PNG or WebP MIME", "getimagesizefromstring($imageBytes)" in submission and "$imageInfo['mime']??'')!==$expectedMime" in submission)
check("case image dimensions and pixel count are bounded", "(int)$imageInfo[0]>12000" in submission and "(int)$imageInfo[1]>12000" in submission and ">40000000" in submission)
check("additional case images accept frontend data URLs and verify image bytes", "data:image/(jpeg|png|webp);base64," in submission and "getimagesizefromstring($decodedExtra)" in submission and "$extraInfo['mime']??'')!==$extraMime" in submission)



failed = [label for label, ok in checks if not ok]
for label, ok in checks:
    print(("PASS" if ok else "FAIL") + ": " + label)
if failed:
    sys.exit(1)
print(f"All {len(checks)} PHP API security contracts passed.")
