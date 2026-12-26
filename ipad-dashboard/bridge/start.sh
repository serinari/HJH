#!/usr/bin/env bash
# 하나라도 죽으면 컨테이너를 끝내서 Docker가 다시 켜게 한다.
set -eu

if [ "${#BRIDGE_PASSWORD}" -lt 8 ]; then
  echo "BRIDGE_PASSWORD(8자 이상)를 .env 파일에 설정해 주세요." >&2
  exit 1
fi
printf 'admin:%s\n' "$(printf '%s' "$BRIDGE_PASSWORD" | openssl passwd -apr1 -stdin)" > /etc/nginx/bridge.htpasswd
chmod 640 /etc/nginx/bridge.htpasswd
chown root:www-data /etc/nginx/bridge.htpasswd
unset BRIDGE_PASSWORD

mkdir -p /data/chromium-profile /data/downloads /data/camera-images /tmp/openbox
rm -f /data/chromium-profile/Singleton* /tmp/.X99-lock
chown -R pwuser:pwuser /data /tmp/openbox
chmod 700 /data

export DISPLAY=:99
Xvfb :99 -screen 0 1440x1000x24 -nolisten tcp -nolock &
for _ in $(seq 100); do xdpyinfo >/dev/null 2>&1 && break; sleep 0.1; done
HOME=/tmp/openbox openbox &
x11vnc -display :99 -localhost -forever -shared -rfbport 5900 -nopw -quiet &
websockify 127.0.0.1:6080 127.0.0.1:5900 &
nginx -g "daemon off;" &
runuser -u pwuser -- env HOME=/data STW_DATA_DIR=/data STW_HOST=127.0.0.1 STW_PORT=8098 \
  node --experimental-sqlite /app/dist/bridge/src/main.js &

trap 'kill $(jobs -p) 2>/dev/null; wait; exit 0' TERM INT
wait -n
exit 1
