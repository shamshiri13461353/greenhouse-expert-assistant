# فایل ورودی برای اجرای برنامه زیر cPanel (Passenger)
# در سی‌پنل: Setup Python App → Application startup file = passenger_wsgi.py
import os
import sys

BASE = os.path.dirname(__file__)
if BASE not in sys.path:
    sys.path.insert(0, BASE)

from server import app  # noqa: E402

try:
    # اگر Passenger این هاست از ASGI مستقیم پشتیبانی کند همین کافی است
    application = app
except Exception:
    application = app
