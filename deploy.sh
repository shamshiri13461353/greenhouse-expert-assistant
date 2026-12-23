#!/bin/bash
# اسکریپت نصب «دستیار کارشناس» روی سرور اوبونتو/دبیان
# اجرا:  chmod +x deploy.sh && ./deploy.sh
set -e
PORT="${1:-8300}"

echo "== ۱) نصب پیش‌نیازها =="
if command -v apt-get >/dev/null; then
  sudo apt-get update -y
  sudo apt-get install -y python3 python3-pip python3-venv
fi

echo "== ۲) ساخت محیط مجازی و نصب پکیج‌ها =="
python3 -m venv venv
./venv/bin/pip install --upgrade pip
./venv/bin/pip install -r requirements.txt

echo "== ۳) ساخت سرویس systemd برای اجرای دائمی =="
SERVICE=/etc/systemd/system/dastyar.service
WORKDIR=$(pwd)
sudo tee "$SERVICE" >/dev/null <<EOF
[Unit]
Description=Dastyar Karshenas App
After=network.target

[Service]
WorkingDirectory=$WORKDIR
ExecStart=$WORKDIR/venv/bin/uvicorn server:app --host 0.0.0.0 --port $PORT
Restart=always

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now dastyar

echo "== ۴) باز کردن پورت $PORT در فایروال =="
if command -v ufw >/dev/null; then sudo ufw allow "$PORT"/tcp || true; fi

sleep 2
echo "== وضعیت: =="
systemctl is-active dastyar && echo "OK — برنامه روی پورت $PORT اجرا شد."
echo "آدرس محلی: http://127.0.0.1:$PORT"
