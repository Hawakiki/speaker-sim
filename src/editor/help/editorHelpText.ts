/**
 * 에디터 옵션 설명 (WCAG 3.1.5 읽기 수준, 3.1.4 약어 풀이). 형식은 src/ui/help/helpText.ts 와 같다:
 *   term 화면 라벨 / full 풀이 (끝 괄호에 원어) / plain 쉬운 설명 / effect 바꾸면 / typical 흔한 범위
 * 식·규칙은 src/scene/geometry.ts, src/editor/ops.ts 의 계산과 일치해야 한다.
 */
import type { HelpEntry } from '../../ui/help/helpText'

export const EDITOR_HELP = {
  // ---- 도구 막대 ----
  sceneName: {
    term: '장면 이름',
    full: '이 설계의 이름 (Scene name)',
    plain: '지금 만드는 스피커 설계의 이름입니다. 내보낸 파일 안에도 들어갑니다.',
    effect: '이름만 바뀝니다. 소리 계산에는 영향이 없습니다.',
    typical: '"거실 서브우퍼 2호" 처럼 알아보기 쉽게 짓습니다.',
  },
  examples: {
    term: '예제',
    full: '미리 만든 설계 (Example scenes)',
    plain: '밀폐형, 아이소배릭, 밴드패스, 다운파이어링 설계를 바로 불러옵니다.',
    effect: '지금 장면을 예제로 바꿉니다. 되돌리기로 이전 장면을 다시 찾을 수 있습니다.',
    typical: '처음에는 예제를 열고 조금씩 고쳐 보면 쉽습니다.',
  },
  history: {
    term: '되돌리기',
    full: '되돌리기와 다시하기 (Undo and redo)',
    plain: '방금 한 편집을 취소하거나 다시 합니다. 끌기는 손을 뗄 때 한 번으로 셉니다.',
    effect: '같은 대상을 화살표로 여러 번 옮기면 한 번에 되돌아갑니다.',
    typical: '단축키는 Ctrl+Z, Ctrl+Shift+Z 또는 Ctrl+Y 입니다. 200단계까지 기억합니다.',
  },
  sectionView: {
    term: '단면 보기',
    full: '앞판과 윗판 숨기기 (Section view)',
    plain: '상자 앞판과 윗판을 투명하게 해서 안쪽을 보여 줍니다. 칸막이와 포트 관이 보입니다.',
    effect: '보기만 바뀝니다. 숨긴 판을 지나서 안쪽 칸막이에 부품을 놓을 수 있습니다.',
    typical: '아이소배릭이나 밴드패스처럼 안쪽에 부품이 있을 때 켭니다.',
  },
  gizmoMode: {
    term: '끌기 도구',
    full: '이동 또는 회전 손잡이 (Transform gizmo)',
    plain: '선택한 상자에 붙는 손잡이의 종류입니다. 화살표는 이동, 고리는 회전입니다.',
    effect: '이동은 5 mm 칸에 맞춰지고, Shift 를 누르면 1 mm 입니다. 회전은 15° 칸, Shift 는 1° 입니다.',
    typical: '대부분 이동을 씁니다. 회전은 세로축(Y) 하나만 됩니다.',
  },
  fileExport: {
    term: '내보내기',
    full: 'JSON 파일로 저장 (Export JSON)',
    plain: '장면 전체를 글자 파일 하나로 저장합니다. 다른 컴퓨터에서 다시 열 수 있습니다.',
    effect: '파일만 만들어집니다. 편집 중인 장면은 그대로입니다.',
    typical: '편집은 브라우저에도 자동 저장되지만, 중요한 설계는 파일로도 남깁니다.',
  },
  fileImport: {
    term: '가져오기',
    full: 'JSON 파일 열기 (Import JSON)',
    plain: '내보낸 장면 파일을 엽니다. 열기 전에 내용이 올바른지 모두 검사합니다.',
    effect: '검사를 통과하면 지금 장면을 바꿉니다. 실패하면 이유를 보여 주고 아무것도 안 바꿉니다.',
    typical: '1 MB 이하의 파일만 엽니다. 부품이 겹친 장면은 고친 뒤 다시 내보내야 열립니다.',
  },

  // ---- 라이브러리 ----
  libDriver: {
    term: '드라이버',
    full: '스피커 유닛 (Driver)',
    plain: '전기를 받아 진동판을 움직여 소리를 내는 부품입니다. 목록의 제품은 모두 가상입니다.',
    effect: '놓은 면 바로 안쪽 공기 방이 진동판 뒤쪽과 이어집니다. 새 드라이버는 앰프에 바로 연결됩니다.',
    typical: '우퍼는 앞면, 서브우퍼는 앞면이나 아랫면에 많이 둡니다.',
  },
  libPortRound: {
    term: '원형 포트',
    full: '공기 구멍 관 (Round port)',
    plain: '상자 안 공기와 바깥 공기를 잇는 둥근 관입니다. 관 속 공기가 낮은 소리에서 함께 울립니다.',
    effect: '관이 길수록, 가늘수록 울리는 주파수(튜닝)가 낮아집니다. 관은 벽을 지나 안쪽으로 들어갑니다.',
    typical: '지름 5~10 cm, 길이 10~25 cm 가 흔합니다. 기본값은 지름 5 cm, 길이 12 cm 입니다.',
  },
  libPortRect: {
    term: '사각 포트',
    full: '납작한 공기 구멍 (Slot port)',
    plain: '단면이 직사각형인 포트입니다. 둥근 관 대신 상자 벽을 따라 만들기 쉽습니다.',
    effect: '단면 넓이가 같으면 원형 포트와 튜닝이 거의 같습니다. 이 계산은 넓이가 같은 원으로 바꿔서 합니다.',
    typical: '폭 10~30 cm, 높이 2~5 cm 가 흔합니다. 기본값은 15 × 3 cm 입니다.',
  },
  libPR: {
    term: '패시브 라디에이터',
    full: '자석 없는 진동판 (Passive radiator)',
    plain: '코일과 자석이 없는 진동판입니다. 상자 안 공기에 밀려서 포트처럼 낮은 소리를 냅니다.',
    effect: '무거울수록 울리는 주파수가 낮아집니다. 포트와 달리 바람 소리가 없습니다.',
    typical: '드라이버보다 같거나 큰 것을 씁니다. 기본값은 8인치(Sd 214 cm²) 입니다.',
  },
  libBox: {
    term: '상자',
    full: '스피커 통 (Enclosure)',
    plain: '드라이버를 담는 나무 상자입니다. 안쪽 공기가 진동판을 스프링처럼 밀어 줍니다.',
    effect: '새 상자는 바닥 위에 300 × 400 × 300 mm 로 생깁니다. 공기 방(챔버) 하나가 함께 생깁니다.',
    typical: '북쉘프 스피커 상자는 보통 안쪽 부피가 8~20 L 입니다.',
  },
  libDivider: {
    term: '칸막이',
    full: '상자 안 나눔판 (Divider)',
    plain: '상자 안쪽을 두 공기 방으로 나누는 판입니다. 나뉜 쪽에는 새 챔버가 생깁니다.',
    effect: '칸막이에 드라이버를 달면 밴드패스나 아이소배릭을 만들 수 있습니다.',
    typical: '한 상자의 칸막이는 모두 같은 방향이어야 합니다. 두께는 벽과 같게 시작합니다.',
  },
  addToFace: {
    term: '선택한 면에 추가',
    full: '클릭으로 부품 놓기 (Add to selected face)',
    plain: '끌지 않고 버튼만 눌러서 부품을 놓습니다. 선택한 면 가운데 근처 빈 곳에 놓입니다.',
    effect: '상자를 선택했으면 고른 면에, 칸막이를 선택했으면 칸막이에, 부품을 선택했으면 그 부품의 면에 놓습니다.',
    typical: '면은 인스펙터의 "부품을 놓을 면" 에서 고릅니다. 기본은 앞면입니다.',
  },

  // ---- 상자 ----
  encName: {
    term: '이름',
    full: '상자 이름 (Name)',
    plain: '목록과 문제 알림에 보이는 이름입니다.',
    effect: '이름만 바뀝니다. 계산에는 영향이 없습니다.',
    typical: '"본체", "서브 통" 처럼 짓습니다.',
  },
  encSize: {
    term: '바깥 치수',
    full: '폭·높이·깊이 (Outer dimensions)',
    plain: '벽을 포함한 상자 크기입니다. 안쪽 부피는 (폭 − 2t)(높이 − 2t)(깊이 − 2t) 이고 t 는 벽 두께입니다.',
    effect: '크면 공기 스프링이 부드러워 밀폐형의 fc 와 Qtc 가 내려갑니다. 높이는 바닥을 고정하고 바뀝니다.',
    typical: '6.5인치 우퍼 북쉘프는 보통 200 × 340 × 250 mm 근처입니다.',
  },
  encPosition: {
    term: '위치',
    full: '상자 중심 좌표 (Position)',
    plain: '상자 가운데가 있는 곳입니다. x 는 오른쪽, y 는 위, z 는 듣는 사람 쪽입니다.',
    effect: '부품도 함께 움직입니다. 지금 계산은 반공간 원거리라 위치가 소리를 거의 안 바꿉니다.',
    typical: '바닥에 놓으려면 y 를 높이의 절반으로 둡니다. 다운파이어링은 다리 높이만큼 더합니다.',
  },
  encYaw: {
    term: '회전',
    full: 'Y 축 회전 각도 (Yaw)',
    plain: '상자를 위에서 보고 돌린 각도입니다. 앞으로 눕히거나 기울이기는 아직 안 됩니다.',
    effect: '0° 면 앞면이 듣는 사람(+z) 을 봅니다. 90° 면 앞면이 오른쪽(+x) 을 봅니다.',
    typical: '보통 0° 입니다. 방 구석을 향하게 할 때 30~45° 를 씁니다.',
  },
  encWall: {
    term: '벽 두께',
    full: '판재 두께 (Wall thickness)',
    plain: '상자 판의 두께입니다. 두꺼울수록 같은 바깥 크기에서 안쪽 공기가 줄어듭니다.',
    effect: '이 계산은 벽 떨림을 다루지 않고 안쪽 부피만 바뀝니다. 3~50 mm 로 제한합니다.',
    typical: 'MDF 18 mm 가 가장 흔합니다. 큰 서브우퍼는 25 mm 도 씁니다.',
  },
  targetFace: {
    term: '부품을 놓을 면',
    full: '추가 대상 면 (Target face)',
    plain: '"선택한 면에 추가" 를 누를 때 부품이 놓일 면입니다. 3D 화면에서 판을 클릭해도 바뀝니다.',
    effect: '아랫면을 고르면 다운파이어링, 윗면을 고르면 업파이어링이 됩니다.',
    typical: '보통 앞면(+z) 입니다. 포트는 뒷면에 두기도 합니다.',
  },

  // ---- 칸막이 ----
  divAxis: {
    term: '방향',
    full: '칸막이가 나누는 축 (Divider axis)',
    plain: '칸막이 판이 어느 축에 수직인지입니다. z 면 앞뒤로, y 면 위아래로, x 면 좌우로 나눕니다.',
    effect: '방향을 바꾸면 공기 방이 다시 나뉩니다. 칸막이가 둘 이상이면 방향을 바꿀 수 없습니다.',
    typical: '밴드패스와 아이소배릭은 보통 z (앞뒤) 로 나눕니다.',
  },
  divAt: {
    term: '칸막이 위치',
    full: '− 쪽 안쪽 벽에서 칸막이 중심까지 (Divider position)',
    plain: '칸막이가 상자 안 어디에 있는지입니다. − 쪽(뒤·아래·왼쪽) 안쪽 벽에서 잽니다.',
    effect: '옮기면 한쪽 방은 커지고 다른 쪽 방은 같은 만큼 작아집니다.',
    typical: '4차 밴드패스는 보통 밀폐 쪽을 조금 작게, 포트 쪽을 크게 나눕니다.',
  },
  divThickness: {
    term: '칸막이 두께',
    full: '판 두께 (Divider thickness)',
    plain: '칸막이 판의 두께입니다. 판이 차지한 만큼 양쪽 공기가 줄어듭니다.',
    effect: '두꺼우면 두 방 모두 조금씩 작아집니다. 칸막이 위 포트는 이 두께만큼 관이 덜 들어갑니다.',
    typical: '벽과 같은 18 mm 가 흔합니다.',
  },

  // ---- 부품 공통 ----
  conName: {
    term: '이름',
    full: '부품 이름 (Name)',
    plain: '목록과 문제 알림에 보이는 이름입니다.',
    effect: '이름만 바뀝니다. 계산에는 영향이 없습니다.',
    typical: '"우퍼", "아래 포트" 처럼 짓습니다.',
  },
  mountTarget: {
    term: '붙인 자리',
    full: '장착 면 또는 칸막이 (Mount)',
    plain: '부품이 붙은 상자 면이나 칸막이입니다. 바꾸면 그 자리로 옮겨 붙습니다.',
    effect: '자리에 따라 앞(A면)과 뒤(B면)가 닿는 공기 방이 자동으로 정해집니다.',
    typical: '바깥면이면 A면은 늘 바깥 공기입니다. 칸막이면 양쪽 모두 상자 안 공기입니다.',
  },
  mountUv: {
    term: '면 위 위치',
    full: '면 가운데 기준 좌표 (Position on face)',
    plain: '면을 바깥에서 볼 때 가운데에서 오른쪽(u)과 위(v)로 떨어진 거리입니다.',
    effect: '면 밖으로는 못 나갑니다. 화살표 키는 5 mm, Shift 와 함께면 50 mm 씩 옮깁니다.',
    typical: '트위터는 귀 높이 근처, 우퍼는 그 아래에 둡니다.',
  },
  sides: {
    term: '닿는 공기',
    full: 'A면과 B면이 닿는 곳 (Sides)',
    plain: 'A면은 붙인 판의 바깥(칸막이면 + 축) 쪽, B면은 반대쪽입니다. 어느 공기 방에 닿는지 보여 줍니다.',
    effect: '자리를 옮기면 자동으로 다시 계산합니다. 직접 고칠 수는 없습니다.',
    typical: '밀폐형 우퍼는 A면 = 바깥, B면 = 상자 안 챔버입니다.',
  },
  driverModel: {
    term: '모델',
    full: '드라이버 제품 (Driver model)',
    plain: '어떤 스피커 유닛을 쓸지 고릅니다. 크기와 T/S 값이 함께 바뀝니다.',
    effect: '프레임이 커서 면을 넘으면 문제 목록에 "장착면 밖" 이 뜹니다.',
    typical: '6.5인치 우퍼, 1인치 돔 트위터, 10인치 서브우퍼가 있습니다.',
  },
  reversed: {
    term: '뒤집기',
    full: '자석이 바깥으로 오게 장착 (Reversed mounting)',
    plain: '드라이버를 거꾸로 달아 자석이 A면 쪽으로 나옵니다. 진동판 앞은 B면을 봅니다.',
    effect: '자석 부피가 A면 쪽 공기 방에서 빠집니다. 같은 배선이면 A면 쪽 소리 극성이 반대가 됩니다.',
    typical: '아이소배릭 클램셸(얼굴 마주보기) 이나 푸시풀에서 씁니다.',
  },
  terminals: {
    term: '배선',
    full: '+ 단자와 − 단자가 이어진 곳 (Terminals)',
    plain: '드라이버 두 단자가 크로스오버 회로의 어느 점에 이어졌는지 보여 줍니다.',
    effect: '새 드라이버는 앰프 출력에 바로 병렬로 이어집니다. 크로스오버 편집은 다음 단계입니다.',
    typical: '"gnd" 는 앰프 − 단자입니다. 병렬로 이으면 전체 임피던스가 내려갑니다.',
  },

  // ---- 포트 ----
  portShape: {
    term: '단면 모양',
    full: '원형 또는 사각 (Port shape)',
    plain: '포트 관을 자른 면의 모양입니다.',
    effect: '단면 넓이가 같으면 튜닝은 거의 같습니다. 사각은 같은 넓이의 원으로 바꿔 계산합니다.',
    typical: '원형은 파이프로, 사각은 판재로 만들기 쉽습니다.',
  },
  portDiameter: {
    term: '지름',
    full: '포트 안지름 (Port diameter)',
    plain: '포트 관 안쪽의 지름입니다.',
    effect: '굵으면 튜닝이 오릅니다. 같은 튜닝이면 관이 길어지지만 바람 소리는 줄어듭니다.',
    typical: '6.5인치 우퍼는 5~7 cm, 10인치 서브우퍼는 8~10 cm 가 흔합니다.',
  },
  portRectSize: {
    term: '단면 크기',
    full: '사각 포트 폭과 높이 (Slot size)',
    plain: '사각 포트 안쪽의 폭과 높이입니다. 넓이 = 폭 × 높이 입니다.',
    effect: '넓이가 크면 튜닝이 오르고 바람 소리는 줄어듭니다.',
    typical: '폭 10~30 cm, 높이 2~5 cm 가 흔합니다.',
  },
  portLength: {
    term: '관 길이',
    full: '포트 물리 길이 (Port length)',
    plain: '바깥 입구부터 안쪽 끝까지 관의 길이입니다. 벽 두께도 포함합니다.',
    effect: '길수록 튜닝이 낮아집니다. 튜닝은 대략 1/√(길이 + 끝 보정) 에 비례합니다.',
    typical: '10~30 cm 가 흔합니다. 반대편 벽과 관 끝 사이는 관 지름 이상 띄웁니다.',
  },

  // ---- 패시브 라디에이터 ----
  prSd: {
    term: 'Sd',
    full: '유효 진동판 면적 (Effective diaphragm area)',
    plain: '공기를 미는 진동판의 넓이입니다.',
    effect: '넓으면 같은 공기를 덜 움직여 밀 수 있습니다. 같은 질량이면 박스 공기 스프링이 세져 튜닝이 오릅니다.',
    typical: '6.5인치 약 130 cm², 8인치 약 210 cm², 10인치 약 330 cm² 입니다.',
  },
  prMmd: {
    term: 'Mmd',
    full: '공기를 뺀 진동 질량 (Moving mass without air load)',
    plain: '진동판 자체의 무게입니다. 앞뒤에 붙어 움직이는 공기 무게는 계산이 따로 더합니다.',
    effect: '무거울수록 튜닝 주파수가 낮아집니다. 대략 1/√(질량) 에 비례합니다.',
    typical: '8인치 PR 은 보통 30~150 g 입니다.',
  },
  prAddedMass: {
    term: '추가 질량',
    full: '덧붙인 무게 (Added mass)',
    plain: '튜닝을 맞추려고 진동판에 붙이는 추의 무게입니다.',
    effect: '더하면 튜닝이 낮아집니다. 너무 무거우면 튜닝 위쪽 저음이 약해집니다.',
    typical: '0~100 g 을 붙여 가며 맞춥니다.',
  },
  prCms: {
    term: 'Cms',
    full: '서스펜션 컴플라이언스 (Suspension compliance)',
    plain: '진동판을 잡은 고무가 얼마나 잘 늘어나는지입니다. 클수록 부드럽습니다.',
    effect: '부드러우면 튜닝이 내려갑니다. 박스 안에서는 공기 스프링이 더해져 영향이 줄어듭니다.',
    typical: '보통 0.2~1.5 mm/N 입니다.',
  },
  prQms: {
    term: 'Qms',
    full: '기계적 Q 값 (Mechanical Q factor)',
    plain: '진동판을 잡은 고무가 떨림을 얼마나 덜 막는지입니다. 클수록 손실이 작습니다.',
    effect: '크면 튜닝 근처 떨림이 오래가고 저음 끝이 또렷합니다. 작으면 손실이 커 저음이 줄어듭니다.',
    typical: '보통 5~20 입니다.',
  },
  prXmax: {
    term: 'Xmax',
    full: '최대 선형 편심 (Maximum linear excursion)',
    plain: '진동판이 한쪽으로 깨끗하게 움직일 수 있는 거리입니다.',
    effect: '튜닝 근처에서 PR 이 크게 움직이므로 여유가 있어야 합니다.',
    typical: 'PR 의 Sd × Xmax 는 보통 드라이버의 2배 이상으로 고릅니다.',
  },
  prFrame: {
    term: '프레임 지름',
    full: '바깥 테두리 지름 (Frame diameter)',
    plain: 'PR 을 판에 붙이는 테두리의 바깥 지름입니다. 배치와 겹침 검사에 씁니다.',
    effect: '크면 면에서 차지하는 자리가 넓어집니다. 소리 계산에는 Sd 만 씁니다.',
    typical: '8인치 PR 은 약 210 mm 입니다.',
  },

  // ---- 챔버 ----
  chamberVolume: {
    term: '순부피',
    full: '챔버 공기 부피 (Net chamber volume)',
    plain: '공기 방의 실제 공기 양입니다. 칸 부피에서 드라이버 몸통과 포트 관을 빼고 보정을 더합니다.',
    effect: '상자 크기, 벽 두께, 칸막이 위치, 부품 배치를 바꾸면 함께 바뀝니다.',
    typical: '1 L = 1000 cm³ 입니다. 6.5인치 밀폐형은 보통 8~15 L 입니다.',
  },
  fillMaterial: {
    term: '흡음재',
    full: '상자 속 채움재 (Box fill)',
    plain: '상자 안에 넣는 솜 같은 재료입니다. 공기의 온도 변화를 줄여 상자가 커진 것처럼 만듭니다.',
    effect: '겉보기 부피가 늘고(최대 약 1.4배) 울림이 줄어듭니다. 섬유가 가늘수록 높은 음까지 효과가 납니다.',
    typical: '폴리에스터 솜이 흔합니다. 유리섬유는 가늘어 효과가 크지만 다루기 어렵습니다.',
  },
  fillDensity: {
    term: '충전 밀도',
    full: '채운 곳의 흡음재 밀도 (Packing density)',
    plain: '흡음재를 채운 부분 1 m³ 에 흡음재가 몇 kg 들어 있는지입니다.',
    effect: '빽빽할수록 섬유 사이가 좁아져 더 높은 음까지 효과가 납니다. 최대 효과(약 1.4배)는 그대로입니다.',
    typical: '보통 5~25 kg/m³ 입니다.',
  },
  fillFraction: {
    term: '충전 비율',
    full: '흡음재가 차지한 부피 비율 (Fill fraction)',
    plain: '공기 방 전체 중 흡음재를 넣은 부분의 비율입니다.',
    effect: '겉보기 부피 최대치는 1 + 0.4 × 비율 입니다. 다 채우면 약 1.4배입니다.',
    typical: '밀폐형은 50~100 %, 포트형은 벽에만 붙여 20~50 % 가 흔합니다.',
  },
  QL: {
    term: 'QL',
    full: '누설 손실 Q 값 (Leakage Q)',
    plain: '상자 틈으로 공기가 얼마나 덜 새는지입니다. 클수록 잘 막혀 있습니다.',
    effect: '작으면 많이 새서 낮은 소리가 줄고 포트 튜닝 근처가 둔해집니다.',
    typical: '보통 5~20 이고 기본값은 7 입니다. "완전 밀폐" 는 새는 곳이 전혀 없다고 봅니다.',
  },
  extraVolume: {
    term: '부피 보정',
    full: '형상으로 못 나타내는 부피 (Extra volume)',
    plain: '보강목처럼 화면에 없는 물건의 부피를 더하거나 뺍니다. 빼려면 음수로 적습니다.',
    effect: '순부피가 적은 만큼 그대로 바뀝니다.',
    typical: '보강목 몇 개면 보통 −0.1 ~ −0.5 L 입니다.',
  },

  // ---- 정보 ----
  issues: {
    term: '문제 목록',
    full: '참조·형상 검사 결과 (Problems)',
    plain: '부품이 겹치거나 면 밖으로 나가는 등 설계에 맞지 않는 곳을 알려 줍니다.',
    effect: '항목을 누르면 그 부품이 선택됩니다. 고치면 목록에서 사라집니다.',
    typical: '목록이 비어 있어야 소리 계산이 정확합니다.',
  },
  objectList: {
    term: '객체 목록',
    full: '장면 안 모든 것 (Object list)',
    plain: '상자, 칸막이, 공기 방, 부품을 글자로 보여 줍니다. 3D 화면 없이도 고를 수 있습니다.',
    effect: '항목을 누르면 선택됩니다. 화살표 키로 옮기고 Delete 로 지웁니다.',
    typical: 'F 키는 선택한 것에 카메라를 맞추고, Esc 는 선택을 풉니다.',
  },
} as const satisfies Record<string, HelpEntry>

export type EditorHelpKey = keyof typeof EDITOR_HELP

/** 값이 아니라 동작(버튼·끌어 놓기·목록) 항목: effect/typical 을 "쓰면"/"참고" 로 보여 준다 */
export const ACTION_KEYS = [
  'examples',
  'history',
  'fileExport',
  'fileImport',
  'libDriver',
  'libPortRound',
  'libPortRect',
  'libPR',
  'libBox',
  'libDivider',
  'addToFace',
  'issues',
  'objectList',
] as const satisfies readonly EditorHelpKey[]
