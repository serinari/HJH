# SmartThings Web Bridge (https://github.com/1bobby-git/HA-SmartThings_Web, MIT, 비공식)를
# Home Assistant 없이 실행한다. 검토한 커밋으로 고정한다. 바꾸려면 코드를 다시 확인할 것.
FROM mcr.microsoft.com/playwright:v1.65.0-resolute@sha256:4d70b558dbaff71611b2f3e7a32aa2b4d42cfc892078ad368cb7ea229c2ffd1f

ARG BRIDGE_COMMIT=cdc422db8d75ba37a850bec40a1134e4fe5081e4

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates curl nginx openbox openssl x11vnc x11-utils xvfb websockify novnc \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN curl -fsSL "https://github.com/1bobby-git/HA-SmartThings_Web/archive/${BRIDGE_COMMIT}.tar.gz" \
  | tar -xz --strip-components=1
RUN npm ci && npm run build && npm prune --omit=dev

COPY nginx.conf /etc/nginx/nginx.conf
COPY ws.conf /etc/nginx/ws.conf
COPY start.sh /start.sh
CMD ["bash", "/start.sh"]
