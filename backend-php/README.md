# PHP + MariaDB deployment for cPanel

This backend replaces the Python/FastAPI runtime. The existing browser application and /api/* contract are retained.

## Layout

- In the generated ZIP, copy the CONTENTS of its `private/` folder (api.php and config.example.php) into /home/ACCOUNT/assistant-expert/.
- Copy the CONTENTS of its `public/` folder into /home/ACCOUNT/public_html/expert-assistant-test/. Do not upload the `public` folder as a nested folder.
- Keep config.php, api.php, and all database credentials outside public_html.
- The public index.php dispatches requests to the private api.php.

For this account, the private path is expected to be /home/h233889/assistant-expert. The public dispatcher derives that path from the cPanel home directory. Do not move the private directory into public_html.

## Required cPanel features

- PHP 8.1 or later
- PDO MySQL extension
- JSON extension
- OpenSSL and standard PHP hash functions
- cURL extension recommended for Gemini HTTPS requests (a stream fallback is included)

## Setup

1. In cPanel → MySQL Database Wizard, create a database and a dedicated database user. Grant that user ALL PRIVILEGES on this database.
2. In File Manager, create /home/ACCOUNT/assistant-expert/config.php by copying config.example.php. Fill in database name/user/password, a strong initial admin username/password, and Gemini API key.
3. Extract the ZIP's `private/` folder contents into /home/ACCOUNT/assistant-expert/ so api.php is directly inside that folder.
4. Extract the ZIP's `public/` folder contents into the document root of expert-assistant-test.peyvandgostar.com so index.php and index.html are directly inside the document root.
5. Confirm that .htaccess is present and Apache rewrite is enabled (normally enabled on cPanel).
6. Open https://expert-assistant-test.peyvandgostar.com/api/health. It should return JSON with ok: true. The first request creates the MariaDB tables and provisions the initial admin account.
7. Confirm ai_configured: true; then test login, registration, Gemini image analysis, expert confirmation, admin review, and approved dataset retrieval.

## Security

- Never commit config.php, database credentials, admin password, or Gemini key.
- Do not put backend PHP files or configuration in the subdomain document root.
- New registrations always receive the expert role. The admin role is provisioned only from private configuration.
- AI keys are used only by the server; the browser never receives them.
- Case submissions enter pending; only an administrator's approval copies a case to the shared dataset.
- Login and registration throttles, per-account AI quotas, hashed bearer sessions, and password hashing are implemented server-side.
- The API uses the direct peer IP for rate-limit identity and does not trust arbitrary forwarded headers.

## Important limits

This version keeps case images as data URLs in MariaDB to preserve the existing API and review workflow. Monitor database size and cPanel backup quotas. For production scale, move image blobs to private object storage and add retention/backup policies.

The initial version must be tested on this actual host. PHP cURL availability, outbound HTTPS to Google's Gemini endpoint, Apache rewrite behavior, and the host's request execution limits cannot be confirmed from source code alone.
