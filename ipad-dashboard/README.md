# 아이패드 우리집 대시보드

iPad Air 1세대(iOS 12) Safari에서 쓰는 시계·날씨·스마트싱스 버튼 화면입니다.
시놀로지(DVA3221)의 Container Manager에서 실행합니다. **집 내부망 전용이며 포트포워딩하지 마세요.**

## 1. 스마트싱스 인증 앱 등록 (윈도우 PC, 한 번만)

[Node.js LTS](https://nodejs.org)를 설치한 뒤 PowerShell에서:

    npm install -g @smartthings/cli
    smartthings apps:create

- 종류: **OAuth-In App**
- 표시 이름·설명: 자유 (예: 우리집 대시보드)
- Target URL: 비워두기
- Scopes: `r:devices:*`, `x:devices:*`, `r:scenes:*`, `x:scenes:*`
- Redirect URI: `https://localhost/callback`

마지막에 나오는 **Client ID**와 **Client Secret**을 적어두세요. Secret은 다시 볼 수 없습니다.

## 2. 시놀로지에서 실행

1. 패키지 센터에서 **Container Manager** 설치
2. 이 `ipad-dashboard` 폴더를 `docker` 공유 폴더에 복사
3. `.env.example`을 `.env`로 복사하고 PIN, Client ID, Client Secret 입력
4. Container Manager → 프로젝트 → 생성 → 경로를 이 폴더로 지정 → 기존 `docker-compose.yml` 사용

## 3. 연결과 버튼 설정

1. PC 브라우저에서 `http://시놀로지IP:8750/setup` 접속, PIN 입력
2. "삼성 계정으로 승인하기" → 승인 → 주소창 전체를 복사해 붙여넣고 "연결"
3. "기기·장면 불러오기" → 원하는 항목 체크 → "저장"

켜고 끄는 기기(switch)와 장면만 목록에 나옵니다. 위험한 기기는 넣지 않거나 "누를 때 확인"을 체크하세요.

## 4. 아이패드

1. Safari에서 `http://시놀로지IP:8750` 접속, PIN 입력
2. 공유 → **홈 화면에 추가** → 그 아이콘으로 실행 (PIN을 한 번 더 물을 수 있어요)
3. 설정 → 디스플레이 및 밝기 → 자동 잠금 → 안 함

D-day는 `public/index.html`의 `DDAYS`를 고치면 됩니다.
배터리가 부풀거나 뜨거워지면 바로 충전을 중단하세요.
