# MySSH

[English](README.md) | **한국어**

Windows용 SSH 클라이언트입니다. 프로필 관리, 탭 세션, 유휴 끊김 방지(anti-idle)를 지원하고
SecureCRT와 비슷한 화면 구성을 목표로 합니다. Electron과 순수 JavaScript로 만들었습니다.

## 주요 기능

- **세션 매니저** — 프로필을 폴더 트리로 정리합니다. 오른쪽 클릭으로 폴더/세션 추가, 이름 바꾸기, 복제, 삭제.
- **Quick Connect** — 프로필을 만들지 않고 `user@host:port`로 바로 접속합니다.
- **탭 세션** — 여러 서버를 탭으로 열고, 연결이 끊긴 탭은 스크롤백을 유지한 채 다시 연결합니다.
- **인증** — 개인 키(암호 걸린 키 포함), 비밀번호, OpenSSH 에이전트.
- **커맨드 윈도우** — 한 줄을 현재 탭이나 접속된 모든 세션에 동시에 보냅니다.
- **버튼바** — 자주 쓰는 명령을 버튼으로 등록합니다(여러 줄 명령 지원).
- **명령 히스토리** — 프로필별로 입력한 명령을 기록하고 다시 불러옵니다. 화면에 보이지 않은 입력(비밀번호)은 저장하지 않습니다.
- **Anti-idle** — 실제로 입력이 없을 때만 셸에 바이트를 보내 `TMOUT`이나 방화벽의 유휴 끊김을 막습니다.
- **호스트 키 확인** — 처음 접속할 때 지문을 확인하고, 키가 바뀌면 경고합니다.
- **모양 설정** — 테마 프리셋과 사용자 색상, 글꼴, 커서, 프로필별 테마.

사용법은 앱의 **Help > User Guide**에 자세히 있습니다.

## 다운로드

[Releases](../../releases)에서 받을 수 있습니다.

- `MySSH Setup x.y.z.exe` — 설치판
- `MySSH-x.y.z-portable.exe` — 설치 없이 실행하는 포터블판

코드 서명이 없어서 처음 실행할 때 Windows SmartScreen 경고가 나올 수 있습니다.
"추가 정보 > 실행"을 누르면 됩니다.

## 소스에서 실행

[Node.js](https://nodejs.org/) 20 이상이 필요합니다.

```bash
npm install
npm start        # 개발 모드로 실행
npm run dist     # dist/ 에 설치판과 포터블 exe 생성
```

## 데이터 저장 위치

프로필과 설정은 `%APPDATA%\MySSH` 에 JSON 파일로 저장됩니다(포터블판도 같음).

| 파일 | 내용 |
|---|---|
| `profiles.json` | 접속 프로필(비밀번호 없음) |
| `secrets.json` | 저장한 비밀번호/키 암호 — Windows DPAPI로 암호화, 같은 Windows 계정에서만 풀림 |
| `known_hosts.json` | 확인한 호스트 키 |
| `folders.json` | 직접 만든 폴더 |
| `settings.json` | 모양, 화면 구성, 버튼바 |
| `history.json` | 프로필별 명령 히스토리 |

## 보안 구조

SSH 연결과 비밀번호 처리는 모두 Electron 메인 프로세스에서 합니다. 화면(renderer)은
`contextIsolation`, `sandbox`, 엄격한 CSP 아래에서 동작하며 복호화된 비밀번호를 보지 못합니다.

## 아직 없는 기능

SFTP/파일 전송, 포트 포워딩, 세션 로그, 화면 분할, PuTTY/OpenSSH 설정 가져오기.

## 라이선스

[MIT](LICENSE) © 2026 Martin Yoon
