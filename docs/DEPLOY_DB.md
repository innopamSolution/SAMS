# 저장소 서버(DB) 배포 안내 — 서버 관리자용

메모·아이템 공개 여부·아이템 수정을 서버에 저장하기 위한 작은 프로그램입니다(`sams/server/store-server.mjs`).
Node.js 22.5 이상만 있으면 되고 추가 패키지 설치는 필요 없습니다. 데이터는 SQLite 파일 하나에 저장됩니다.

```
브라우저 → https://spatiallog.innopam.kr/store/… → Nginx Proxy Manager(192.168.10.100)
        → 192.168.100.5:8090 → sams-web 컨테이너(nginx, /srv/sams-deploy/nginx.conf)
        → /store/ 를 서버 본체의 저장소 서버(:8787)로 넘김 → SQLite 파일
```
Nginx Proxy Manager 는 건드릴 필요가 없습니다(같은 도메인의 `/store/` 경로만 추가). 바꾸는 곳은 `/srv/sams-deploy/nginx.conf` 한 군데입니다.

## 1. 계정 만들기 · 실행
**로그인해야만 앱을 볼 수 있습니다**(첫 화면이 로그인). 로그인은 **아이디 + 비밀번호**이고, 계정은 두 종류입니다.
- `admin` (관리자): 메모 작성·수정·삭제, 데이터 관리까지 모든 기능
- `user` (일반 사용자): 보기만(공개 메모만 보이고, 저장·데이터 관리는 없음)

계정은 서버에서 직접 만들고, 비밀번호는 원문이 아니라 암호화(scrypt)된 값만 DB 에 저장됩니다.
```bash
cd /srv/sams        # 저장소를 받아 둔 곳
export SAMS_DB=/srv/sams-data/store.sqlite      # DB 파일 위치(배포로 폴더가 바뀌어도 지워지지 않는 곳, 백업 대상)

node sams/server/admin-user.mjs add 관리자아이디 admin   # 비밀번호를 물어본다(8자 이상). 같은 아이디로 다시 하면 비밀번호·역할이 바뀐다
node sams/server/admin-user.mjs add 사용자아이디 user    # 일반 사용자
node sams/server/admin-user.mjs list                     # 계정 목록(역할 표시)
node sams/server/admin-user.mjs remove 아이디            # 계정 삭제

SAMS_TOKEN_SECRET='아무-긴-무작위-문자열' \
SAMS_SEED_DIR=/srv/sams/sams/data \
node sams/server/store-server.mjs               # 서버 시작
```
- 아이디는 영문·숫자와 `. _ @ -` 로 2~40자입니다. 계정은 몇 개든 만들 수 있고, 역할을 생략하면 `admin` 입니다(이미 있던 계정은 모두 `admin` 으로 이어집니다).
- `SAMS_TOKEN_SECRET`: 로그인 표 서명용 비밀값. 정해 두면 서버를 다시 시작해도 로그인이 유지됩니다(없으면 재시작 때마다 다시 로그인).
- `SAMS_SEED_DIR`: DB 가 비어 있을 때만 `annotations.json`·`itemStatus.json`·`itemEdits.json` 으로 처음 채웁니다(없으면 빈 상태로 시작).
- 처음 세팅을 한 번에 하려면, 계정이 하나도 없을 때만 `SAMS_ADMIN_ID`·`SAMS_ADMIN_PASSWORD`(관리자), `SAMS_USER_ID`·`SAMS_USER_PASSWORD`(일반 사용자) 환경변수로 첫 계정을 자동으로 만들 수도 있습니다.
- 그 밖의 선택 값(`PORT`, `HOST`, `SAMS_CORS_ORIGINS`, `SAMS_MAX_BODY_MB`, `SAMS_TOKEN_HOURS`)은 `store-server.mjs` 맨 위 설명을 보세요.

항상 켜 두려면 systemd 등으로 등록합니다. 예:
```ini
[Service]
WorkingDirectory=/srv/sams
Environment=SAMS_DB=/srv/sams-data/store.sqlite
EnvironmentFile=/etc/sams-store.env     # SAMS_TOKEN_SECRET=… 를 이 파일에(권한 600)
ExecStart=/usr/bin/node sams/server/store-server.mjs
Restart=always
```

## 2. nginx 설정 (`/srv/sams-deploy/nginx.conf`)
nginx 가 도커 컨테이너(sams-web) 안에서 돌기 때문에, 컨테이너에서 서버 본체의 저장소 서버로 갈 길이 필요합니다.
1. 저장소 서버를 컨테이너가 닿는 주소로 띄웁니다. 외부에 직접 열리지 않도록 도커 브리지 주소(보통 `172.17.0.1`, `docker network inspect bridge` 로 확인)에 묶는 것을 권장합니다.
   `HOST=172.17.0.1 SAMS_TOKEN_SECRET=… node sams/server/store-server.mjs`
2. `nginx.conf` 의 server 블록에 추가합니다. (같은 도메인이라 CORS 설정은 필요 없습니다.)
```nginx
location /store/ {
    proxy_pass http://172.17.0.1:8787;
    proxy_set_header X-Forwarded-For $http_x_forwarded_for;   # 로그인 실패 횟수를 접속자별로 세기 위해 필요(Proxy Manager 가 넘겨 준 값 그대로)
    client_max_body_size 30m;                                 # 사진이 든 메모를 저장할 수 있게
}
```
3. `cd /srv/sams-deploy && docker compose up -d --force-recreate` 로 반영합니다(`sed -i` 로 고치면 반영되지 않습니다).
- 기존 `/api/` 는 지금처럼 404 로 둡니다(개발 서버용 경로이며 새 방식과 무관).
- 서버에 정적 파일 `/store/annotations.json` 같은 **예전 사본이 남아 있으면 지워 주세요.** 비공개 메모가 들어 있어 주소만 알면 누구나 읽을 수 있습니다.

## 3. 화면(프런트) 빌드
빌드할 때 저장소 주소를 알려 줍니다. 이 값이 있으면 화면이 서버에 로그인·저장을 하고, 정적 사본(`store/*.json`)은 빌드에 들어가지 않습니다.

`deploy.sh` 가 `/srv/sams` 에서 빌드하므로 아래 파일에 한 줄만 넣으면 됩니다(스크립트는 고치지 않음).
```bash
echo 'VITE_STORE_API_URL=/store/' >> /srv/sams/.env.production.local
```
- **`.env.local` 이 아니라 `.env.production.local` 에 넣으세요.** `.env.local` 은 `npm run dev` 에서도 읽혀서, 개발 서버(`localhost:5184/SAMS/`)가 존재하지 않는 `/store/` 로 저장하려다 막힙니다. `.env.production.local` 은 빌드(배포) 때만 읽습니다. 브이월드 키(`VITE_VWORLD_KEY`)는 그대로 `.env.local` 에 둡니다.
- 수동 빌드: `VITE_STORE_API_URL=/store/ npx vite build --base=/`

## 4. 동작 요약
| 구분 | 로그인 안 한 사람 | 일반 사용자(`user`) | 관리자(`admin`) |
| --- | --- | --- | --- |
| 앱 화면 | 로그인 화면만 | 지도·목록 보기 | 모든 화면 |
| 서버 데이터 읽기 | 거부(401) | 공개 메모·아이템 | 비공개 메모까지 전부 |
| 메모·아이템 저장 | 거부(401) | 거부(403) | 가능 |
| 데이터 관리 화면 | 없음 | 없음 | 있음 |

- 로그인 표는 12시간 유지됩니다(만료되면 로그인 화면으로 돌아갑니다). 비밀번호를 5번 틀리면 같은 접속지에서 1분간 막힙니다.
- 비밀번호 변경·계정 삭제·역할 변경은 `admin-user.mjs` 로 합니다(이미 받은 로그인 표는 만료될 때까지 유효하므로, 바로 끊으려면 `SAMS_TOKEN_SECRET` 을 바꿔 서버를 다시 시작하세요).
- 로그인 실패가 같은 접속지나 같은 아이디에서 1분에 5번이면 1분간 막힙니다. 아이디가 없는 경우와 비밀번호가 틀린 경우는 같은 메시지를 보여 줍니다.
- **주의:** 로그인으로 막는 것은 앱 화면과 저장소 API(메모·아이템 데이터)입니다. 앱 파일, 목록 데이터(`/data/spatiallog.json`), 3D 메시(`/spatiallog/…`)는 nginx 가 그대로 내보내므로 주소를 아는 사람은 로그인 없이 받을 수 있습니다. 이것까지 막으려면 nginx 에 `auth_request` 로 `/store/me` 를 확인하도록 추가해야 합니다(필요하면 말씀해 주세요).

## 5. 확인
```bash
curl -i http://127.0.0.1:8787/store/me                                   # {"loggedIn":false,...} (로그인 전)
curl -i https://spatiallog.innopam.kr/store/annotations                  # 401 이어야 정상(로그인 전에는 읽히지 않음)
curl -i -X PUT -d '[]' https://spatiallog.innopam.kr/store/annotations   # 401 이어야 정상
```
