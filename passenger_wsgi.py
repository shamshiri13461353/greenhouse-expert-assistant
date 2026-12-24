# ورودی cPanel Passenger؛ FastAPI از نوع ASGI است و به مبدل نیاز دارد.
import os
import sys

BASE = os.path.dirname(__file__)
if BASE not in sys.path:
    sys.path.insert(0, BASE)

from a2wsgi import ASGIMiddleware
from server import app, setup_admin

# Passenger رابط lifespan مربوط به ASGI را اجرا نمی‌کند؛ مدیر را صریحاً آماده می‌کنیم.
setup_admin()
application = ASGIMiddleware(app)
