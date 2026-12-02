'use strict';
// User guide shown from Help > User Guide. Content only: renderer.js turns
// these blocks into DOM nodes with textContent, so nothing here is parsed as
// HTML.
//
// When a feature ships, add or update its section here. Block types:
//   ['p', text]                      paragraph
//   ['ul', [item, ...]]              bullet list
//   ['keys', [[keys, action], ...]]  shortcut table; keys like 'Ctrl+Shift+C'
//   ['note', text]                   highlighted aside
//
// Wrapped in an IIFE for the same reason as themes.js: a top-level const in a
// classic script is a global lexical binding and could clash with renderer.js.

window.MySSHHelp = (() => {
  const SECTIONS = [
    {
      id: 'start',
      title: '시작하기',
      blocks: [
        [
          'p',
          'MySSH는 프로필 관리, 탭 세션, anti-idle 기능을 갖춘 Windows용 SSH 클라이언트입니다.',
        ],
        ['p', '접속하는 방법은 두 가지입니다.'],
        [
          'ul',
          [
            '퀵 커넥트 — 툴바의 Quick Connect 칸에 호스트를 입력해 저장 없이 바로 접속합니다.',
            '세션 매니저 — 접속 정보를 프로필로 저장해 두고 더블클릭으로 접속합니다.',
          ],
        ],
        [
          'p',
          '창 구성: 위쪽에 메뉴와 툴바, 왼쪽에 세션 매니저, 가운데에 탭과 터미널, 그 아래에 커맨드 윈도우, 맨 아래에 버튼바와 상태바가 있습니다. 각 부분은 View 메뉴에서 숨길 수 있습니다.',
        ],
      ],
    },
    {
      id: 'quick-connect',
      title: '퀵 커넥트',
      blocks: [
        [
          'p',
          '프로필을 만들지 않고 한 번만 접속할 때 씁니다. File > Quick Connect 또는 Ctrl+Shift+Q로 입력 칸에 바로 갈 수 있습니다.',
        ],
        [
          'ul',
          [
            'host 칸에 user@host:port 형식으로 한 번에 입력해도 됩니다. 예: deploy@10.0.0.5:2222',
            '인증은 Password 또는 Agent(OpenSSH 에이전트)를 고릅니다.',
            '마지막으로 입력한 값은 다음 실행 때 다시 채워집니다.',
            'Esc를 누르면 터미널로 포커스가 돌아갑니다.',
          ],
        ],
        [
          'note',
          '퀵 커넥트 세션은 저장되지 않으므로 비밀번호 기억과 명령 히스토리가 동작하지 않습니다. 개인 키 인증이 필요하거나 자주 접속하는 서버는 프로필로 저장하세요.',
        ],
      ],
    },
    {
      id: 'profiles',
      title: '세션 매니저와 프로필',
      blocks: [
        [
          'p',
          '+ New 버튼, File > New Profile 또는 Ctrl+Shift+N으로 새 프로필을 만듭니다.',
        ],
        [
          'ul',
          [
            '프로필을 더블클릭하거나, 마우스를 올리면 나오는 Connect를 누르면 접속합니다.',
            'Edit로 수정하고, 편집 창의 Delete로 삭제합니다. 삭제하면 저장된 비밀번호와 명령 히스토리도 함께 지워집니다.',
            'Folder 칸에 Production/Web처럼 /로 구분해 입력하면 폴더가 중첩됩니다. 폴더를 클릭하면 접히고 펼쳐집니다.',
            '위쪽 검색 칸에 입력하면 이름, 폴더, 호스트로 필터링합니다.',
            '세션, 폴더, 빈 곳을 마우스 오른쪽 버튼으로 누르면 메뉴가 나옵니다. 아래 표를 참고하세요.',
            'Command on connect에 적은 명령은 접속 직후 자동으로 실행됩니다.',
            'Terminal theme으로 프로필마다 색상을 다르게 할 수 있습니다. 운영 서버를 붉은 계열로 두면 실수를 줄일 수 있습니다.',
          ],
        ],
        ['p', '오른쪽 클릭 메뉴'],
        [
          'ul',
          [
            '세션 — Connect(접속), Edit(편집 창), Rename(이름 바꾸기), Duplicate(복제), Delete(삭제).',
            '폴더 — New Session(이 폴더에 새 세션), New Folder(하위 폴더), Rename, Delete.',
            '빈 곳 — New Session, New Folder(최상위 폴더).',
          ],
        ],
        [
          'note',
          '빈 폴더도 그대로 남습니다. 폴더 이름을 바꾸면 안에 든 세션과 하위 폴더가 함께 옮겨집니다. 폴더를 지우면 안의 세션들도 저장된 비밀번호, 명령 히스토리와 함께 모두 삭제되니 주의하세요. Duplicate는 설정만 복사하고 저장된 비밀번호는 복사하지 않습니다.',
        ],
      ],
    },
    {
      id: 'auth',
      title: '인증 방식',
      blocks: [
        [
          'ul',
          [
            'Private key — 개인 키 파일(id_ed25519 등)로 인증합니다. 키에 암호가 걸려 있으면 접속할 때 물어봅니다.',
            'Password — 접속할 때 비밀번호를 물어봅니다.',
            'SSH agent — 실행 중인 OpenSSH 에이전트의 키를 씁니다. PowerShell에서 Start-Service ssh-agent로 켜고 ssh-add로 키를 등록합니다.',
          ],
        ],
        [
          'p',
          '비밀번호나 키 암호를 입력할 때 "Remember this"를 체크하면 저장됩니다. Windows 계정으로 암호화되므로 같은 PC의 같은 사용자만 읽을 수 있습니다.',
        ],
      ],
    },
    {
      id: 'tabs',
      title: '탭과 세션',
      blocks: [
        ['p', '세션 하나가 탭 하나입니다. 탭 왼쪽 점의 색이 상태를 나타냅니다.'],
        [
          'ul',
          [
            '노란색 — 접속 중',
            '초록색 — 접속됨',
            '빨간색 — 오류',
            '회색 — 연결 끊김',
          ],
        ],
        [
          'p',
          '연결이 끊겨도 탭은 남아 있어 출력 내용을 계속 볼 수 있습니다. Ctrl+Shift+R(또는 툴바의 Reconnect)로 같은 탭 설정으로 다시 접속합니다.',
        ],
        [
          'keys',
          [
            ['Ctrl+Tab', '다음 탭'],
            ['Ctrl+Shift+Tab', '이전 탭'],
            ['Ctrl+Shift+W', '탭 닫기'],
            ['Ctrl+Shift+R', '끊긴 탭 재접속'],
          ],
        ],
      ],
    },
    {
      id: 'clipboard',
      title: '복사와 붙여넣기',
      blocks: [
        [
          'p',
          'Ctrl+C는 원격 프로그램을 중단시키는 키라서 복사에 쓰지 않습니다. 대신 다음 방법을 씁니다.',
        ],
        [
          'keys',
          [
            ['Ctrl+Shift+C', '선택한 내용 복사'],
            ['Ctrl+Shift+V', '붙여넣기'],
            ['마우스 드래그', '선택하는 즉시 복사 (PuTTY 방식)'],
            ['마우스 오른쪽 클릭', '붙여넣기'],
          ],
        ],
        [
          'p',
          '드래그 복사와 오른쪽 클릭 붙여넣기는 Options > Appearance에서 끌 수 있습니다.',
        ],
      ],
    },
    {
      id: 'history',
      title: '명령 히스토리',
      blocks: [
        [
          'p',
          '프로필마다 입력한 명령을 기록합니다. Ctrl+Shift+H(Edit > Command History)로 목록을 엽니다.',
        ],
        [
          'ul',
          [
            '검색 칸에 입력해 거르고, 방향키로 고른 뒤 Enter를 누릅니다.',
            '고른 명령은 터미널에 입력만 되고 실행되지는 않습니다. 확인한 뒤 Enter를 누르세요.',
            'Clear history로 해당 프로필의 기록을 지웁니다.',
          ],
        ],
        ['p', '다음 경우는 기록하지 않습니다.'],
        [
          'ul',
          [
            '방향키나 Tab 자동완성으로 고친 줄 — 실제로 실행되는 내용과 다를 수 있기 때문입니다.',
            'vim, htop 같은 전체 화면 프로그램 안에서 입력한 내용',
            'sudo 비밀번호처럼 화면에 표시되지 않는 입력 — 비밀번호는 디스크에 남지 않습니다.',
          ],
        ],
        ['p', '기록 자체를 끄려면 Options > Appearance에서 "Remember commands per profile"을 해제합니다.'],
      ],
    },
    {
      id: 'command-window',
      title: '커맨드 윈도우',
      blocks: [
        [
          'p',
          '터미널 아래의 입력 칸입니다. 한 줄을 입력하고 Enter를 누르면 세션에 그대로 입력되고 실행됩니다. Ctrl+Shift+K(Edit > Go to Command Window)로 바로 이동합니다.',
        ],
        [
          'ul',
          [
            '왼쪽 선택 상자에서 보낼 곳을 고릅니다. Active tab은 지금 보고 있는 탭에만, All sessions는 접속된 모든 세션에 동시에 보냅니다.',
            'All sessions를 고르면 입력 칸 테두리가 주황색으로 바뀝니다. 여러 서버에 같은 명령을 실행할 때 편리하지만, 잘못 보내면 모든 서버에서 실행되니 주의하세요.',
            '방향키 위/아래로 커맨드 윈도우에서 보냈던 줄을 다시 불러옵니다. 이 기록은 앱을 끄면 사라집니다.',
            '아무것도 입력하지 않고 Enter를 누르면 Enter 키만 보냅니다.',
            'Esc를 누르면 터미널로 돌아갑니다.',
          ],
        ],
        [
          'note',
          '커맨드 윈도우로 보낸 명령은 명령 히스토리(Ctrl+Shift+H)에 기록되지 않습니다.',
        ],
      ],
    },
    {
      id: 'button-bar',
      title: '버튼바',
      blocks: [
        [
          'p',
          '창 아래쪽에 자주 쓰는 명령을 버튼으로 만들어 둡니다. 버튼을 누르면 지금 보고 있는 탭에 명령이 입력됩니다.',
        ],
        [
          'ul',
          [
            '+ 버튼(또는 Edit > Add Button)으로 새 버튼을 만듭니다.',
            'Command에 여러 줄을 쓰면 줄마다 Enter를 누른 것처럼 차례로 보냅니다.',
            '"Press Enter after the last line"을 끄면 마지막 줄은 입력만 하고 실행하지 않습니다. 인자를 덧붙여 쓰는 명령에 유용합니다.',
            '버튼을 오른쪽 클릭하면 수정하거나 삭제할 수 있습니다.',
            '버튼은 모든 프로필에서 공통으로 쓰입니다.',
          ],
        ],
      ],
    },
    {
      id: 'anti-idle',
      title: 'Anti-idle (세션 유지)',
      blocks: [
        [
          'p',
          '서버의 TMOUT 설정이나 보안 장비 때문에 한동안 입력이 없으면 세션이 끊기는 경우가 있습니다. Anti-idle은 입력이 없을 때 셸에 보이지 않는 문자를 보내 이를 막습니다.',
        ],
        [
          'ul',
          [
            '프로필 편집 창에서 켜고, 보낼 간격(초)과 보낼 내용을 정합니다.',
            '직접 타이핑하는 동안에는 보내지 않습니다.',
            '접속 중에도 상태바의 Anti-idle 버튼으로 켜고 끌 수 있습니다. 이때는 프로필 설정이 바뀌지 않습니다.',
            '켜져 있는 탭에는 제목 옆에 ● 표시가 나오고, 상태바에 보낸 횟수와 마지막 시각이 표시됩니다.',
          ],
        ],
        [
          'note',
          '보낼 내용은 기본값인 NUL 바이트(화면에 아무것도 안 보임)를 권장합니다. Enter를 고르면 빈 명령이 실행되어 화면에 프롬프트가 쌓입니다.',
        ],
      ],
    },
    {
      id: 'host-keys',
      title: '호스트 키',
      blocks: [
        [
          'p',
          '처음 접속하는 서버는 호스트 키 지문(fingerprint)을 보여 주고 신뢰할지 묻습니다. Trust and continue를 누르면 저장되고, 다음부터는 묻지 않습니다.',
        ],
        [
          'p',
          '저장된 키와 다른 키를 받으면 "Host key CHANGED" 경고가 나옵니다. 서버를 다시 설치한 경우가 아니라면 중간자 공격일 수 있으니 이유를 확인하기 전에는 접속하지 마세요.',
        ],
        ['p', 'Options > Known Hosts에서 저장된 키를 보고 Forget으로 지울 수 있습니다.'],
      ],
    },
    {
      id: 'appearance',
      title: '화면 설정',
      blocks: [
        [
          'ul',
          [
            'Options > Appearance — 테마, 글꼴, 글자 크기, 커서 모양, 마우스 동작을 바꿉니다. Custom colours를 고르면 색을 하나씩 정할 수 있습니다.',
            'View 메뉴 — 세션 매니저, 툴바, 상태바, 커맨드 윈도우, 버튼바를 보이거나 숨깁니다. 설정은 다음 실행 때도 유지됩니다.',
          ],
        ],
      ],
    },
    {
      id: 'shortcuts',
      title: '단축키',
      blocks: [
        [
          'p',
          '터미널 프로그램이 쓰는 키와 겹치지 않도록 대부분 Ctrl+Shift 조합을 씁니다.',
        ],
        [
          'keys',
          [
            ['Ctrl+Shift+Q', '퀵 커넥트'],
            ['Ctrl+Shift+N', '새 프로필'],
            ['Ctrl+Shift+C', '복사'],
            ['Ctrl+Shift+V', '붙여넣기'],
            ['Ctrl+Shift+H', '명령 히스토리'],
            ['Ctrl+Shift+K', '커맨드 윈도우로 이동'],
            ['Ctrl+Shift+R', '재접속'],
            ['Ctrl+Shift+W', '탭 닫기'],
            ['Ctrl+Tab', '다음 탭'],
            ['Ctrl+Shift+Tab', '이전 탭'],
            ['F12', '개발자 도구'],
          ],
        ],
      ],
    },
  ];

  return { SECTIONS };
})();
