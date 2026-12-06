<p align="center"><img src="build/icon.png" width="112" alt=""></p>

<h1 align="center">Pulsedrop</h1>

<p align="center">
  <b>Milkdrop을 박자에 맞게.</b><br>
  Winamp 시절 프리셋 1,829개를, 마디 선이 어디인지 아는 비트 트래커로 돌립니다.<br>
  무료 오픈소스. 브라우저, macOS, Windows.
</p>

<p align="center">
  <a href="https://junnnnnw00.github.io/pulsedrop/app/"><b>▶ 브라우저에서 열기</b></a> ·
  <a href="https://github.com/junnnnnw00/pulsedrop/releases/latest"><b>macOS / Windows 다운로드</b></a> ·
  <a href="https://junnnnnw00.github.io/pulsedrop/ko/"><b>웹사이트</b></a> ·
  <a href="README.md"><b>English</b></a>
</p>

<p align="center"><img src="docs/screenshots/hero.jpg" alt="Winamp 윈도셰이드 바와 함께 'martin - the Dome ps2' 프리셋을 재생 중인 Pulsedrop"></p>

Milkdrop은 지금까지 나온 음악 비주얼라이저 중 최고였지만 박이 어디인지는 몰랐습니다. 프리셋은 저음·중음·고음이 얼마나 큰지에 반응하고, 장면은 타이머로 바뀝니다. Pulsedrop은 프리셋을 만든 사람이 쓴 그대로 두고, 다음 박을 예측하는 박자 시계와 곡에 맞는 장면을 고르는 디렉터를 더했습니다. 장면은 첫 박에 맞춰 바뀝니다.

## 써 보기

1. **[junnnnnw00.github.io/pulsedrop/app](https://junnnnnw00.github.io/pulsedrop/app/)** 을 엽니다.
2. 곡 파일을 화면에 끌어다 놓습니다.
3. `Space`를 몇 번 눌러 봅니다.

설치할 것도, 업로드되는 것도 없습니다. Spotify나 Apple Music처럼 컴퓨터에서 나오는 소리를 따라가게 하려면 [데스크톱 앱](#설치)을 받으세요.

## 가지고 놀기

| 누르면 | 이렇게 됩니다 |
|---|---|
| `Space` | 다음 박에 새 장면 |
| `H` | 지금 바로 하드컷 |
| 드래그, 탭, 핀치 | 소용돌이를 끌고 다니고, 터뜨리고, 확대 |
| `[` `]` | 박마다 치는 세기를 줄이거나 키움. 끝까지 내리면 원래 Milkdrop |
| `K` | 마음에 드는 장면 고정 |
| `L` | 프리셋 1,829개를 이름이나 제작자로 검색 |
| `D` | 편집기를 열어 돌고 있는 프리셋을 바로 고침 |
| `M` `A` | 미니 창으로 줄여서 작업 화면 위에 고정 |
| `E` | 곡을 영상으로 만들기 |

## 무엇을 듣는가

<img src="site/img/how-form-ko.webp" width="430" align="right" alt="마디끼리 얼마나 닮았는지로 그린 곡의 구성">

- **박을 미리 압니다.** 작은 신경망 두 개가 박과 첫 박을 찾고, 박자 시계가 그것으로 다음 박을 예측합니다. 화면의 박동이 킥과 같이 옵니다.
- **4박만 세지 않습니다.** 3/4, 5/4, 7/4, 6/8, 9/8, 12/8, 그리고 2+2+3이나 3+2+2로 나뉘는 7/8까지. 박자 LED도 마디의 박 수만큼 켜집니다.
- **벌스, 후렴, 드롭.** 프레이즈 동안은 장면을 유지합니다. 후렴이 돌아오면 그때의 장면도 돌아오고, 드롭에서는 하드컷합니다.
- **음량이 아니라 분위기.** 크게 마스터링된 조용한 곡에도 차분한 장면이 나옵니다.

10개 장르 120곡에서 사람이 직접 찍은 박과 비교하면 박의 85%가 0.07초 안에 들어오고, 91%의 곡에서 한 마디의 박 수를 맞힙니다.

**[Pulsedrop이 곡을 듣는 방법 보기 →](https://junnnnnw00.github.io/pulsedrop/ko/how/)** 실제 곡으로 그린 그림을 노래와 함께 볼 수 있고, 점수도 전부 있습니다.

<br clear="right">

## Spotify, Apple Music

Mac에서 Spotify나 Apple Music을 틀어 둔 채 Pulsedrop을 열면 지금 나오는 곡을 보여 주고, 따라가고, Winamp 바에서 플레이어를 조작할 수 있습니다. 이미 켜져 있는 앱과 직접 주고받기 때문에 로그인이나 API 키는 필요 없습니다.

| | Spotify | Apple Music |
|---|---|---|
| 곡 제목, 아티스트, 재생 위치 | ✓ | ✓ |
| 재생, 일시정지, 다음 곡, 탐색, 볼륨 | ✓ | ✓ |
| 셔플, 반복 | ✓ | ✓ |
| 재생 목록 | 링크를 한 번 붙여 넣으면 목록에 남음 | 내 재생 목록 |
| 다음 곡 목록 | — | ✓ |
| 좋아요, 재생 목록에 곡 넣기 | — | ✓ |

한 번 들은 곡은 기억합니다. 그 곡이 다시 나오면 후렴이 어디서 시작하는지 이미 압니다. 남기는 것은 측정값뿐이고 소리는 저장하지 않습니다.

Windows와 브라우저에서도 어떤 플레이어의 소리든 듣습니다. 곡 제목 표시와 컨트롤은 Mac 앱에만 있습니다.

## 프리셋, 그리고 직접 만든 것

<p align="center"><img src="docs/screenshots/presets.jpg" alt="Milkdrop 프리셋 열두 개"></p>

[butterchurn](https://github.com/jberg/butterchurn)에 딸린 프리셋 팩을 전부 합치고 중복을 걸렀습니다. 즐겨찾기에 넣고, 싫은 것은 차단하고, 하나만 고정해 둘 수도 있습니다.

편집기(`D`)는 지금 돌고 있는 프리셋으로 열립니다. 움직임, 화면, 파형, 테두리는 슬라이더로, 나머지는 Milkdrop 수식과 워프·합성 셰이더로 고치고, 음악이 나오는 채로 바로 반영됩니다. 오타가 나면 오류만 알려 주고 화면은 그대로 둡니다. 내 목록에 저장하거나 파일로 내보내 다른 사람에게 보낼 수 있습니다.

## 곡을 영상으로

<p align="center">
  <img src="docs/screenshots/demo.gif" width="432" alt="내보낸 영상: 조용한 인트로가 박에 맞춰 뛰다가 드롭에서 하드컷">
  <br><sub>128 BPM 테스트 곡. 인트로는 숨 쉬듯 움직이고, 드롭에서 하드컷, 그 뒤로는 킥마다 맞습니다.</sub>
</p>

음원 파일을 넣으면 곡 전체를 먼저 듣고 구간마다 장면을 골라, 프레임마다 그 시점의 소리로 렌더링합니다. H.264, 16:9·9:16·1:1, 최대 4K 60프레임. 렌더링은 내 컴퓨터에서 합니다.

## 설치

| | |
|---|---|
| **웹** | [junnnnnw00.github.io/pulsedrop/app](https://junnnnnw00.github.io/pulsedrop/app/). Releases의 `Pulsedrop.html`은 같은 것을 파일 하나로 만든 오프라인용입니다. |
| **macOS** 13+ | [`…-mac-universal.dmg`](https://github.com/junnnnnw00/pulsedrop/releases/latest). 시스템 오디오는 14.2 이상. |
| **Windows** 10/11 | [`…-windows-x64-setup.exe`](https://github.com/junnnnnw00/pulsedrop/releases/latest) 또는 설치 없는 `…-portable.exe`. |

<details>
<summary><b>macOS에서 처음 열 때</b> (공증되지 않은 앱)</summary>

1. Pulsedrop을 응용 프로그램 폴더로 옮기고 엽니다. 처음에는 macOS가 막습니다.
2. **시스템 설정 › 개인정보 보호 및 보안**에서 **그래도 열기**를 누릅니다. 또는 `xattr -dr com.apple.quarantine /Applications/Pulsedrop.app`.
3. **이 Mac에서 나오는 소리**를 고르고 ‘시스템 오디오 녹음’을 허용합니다. Spotify나 Music 접근을 물으면 허용해야 곡 제목과 컨트롤이 됩니다.
</details>

<details>
<summary><b>Windows에서 처음 열 때</b> (서명 없는 exe)</summary>

1. SmartScreen이 막으면 **추가 정보 → 실행**.
2. **이 PC에서 나오는 소리**를 고르면 끝입니다.
</details>

## 더 보기

- [동작 원리](docs/how-it-works.md) (영어): 박자 시계, 박자표 추정, 구간, 장면 디렉터, 엔진 패치, 측정값.
- [같이 만들기](docs/developing.md) (영어): 빌드, 테스트, 코드 구조, 손대기 좋은 곳.
- 아는 곡에서 틀리게 나오면 곡 이름과 기대한 결과를 적어 [이슈](https://github.com/junnnnnw00/pulsedrop/issues)로 알려 주세요.

만든 사람들과 라이선스는 [영어 README의 Credits](README.md#credits)에 있습니다. Pulsedrop의 코드는 MIT입니다.
