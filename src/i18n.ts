// Tiny i18n: the Korean UI text is the message id, English is looked up here.
// Static HTML is translated by walking text nodes and title/aria-label/placeholder attributes;
// code calls t('한국어 {x}', { x }) for anything it writes at runtime.

export type Lang = 'en' | 'ko';
export type LangSetting = 'auto' | Lang;

const EN: Record<string, string> = {
  '프리셋 편집기 (D)': 'Preset editor (D)',
  '프리셋 편집기': 'Preset editor',
  // ---- Apple Music / Spotify
  'Apple Music에서 이 곡에 좋아요': 'Love this song in Apple Music',
  'Apple Music 재생 목록 틀기': 'Play an Apple Music playlist',
  '지금 곡을 Apple Music 재생 목록에 넣기': 'Add this song to an Apple Music playlist',
  '재생 목록 틀기…': 'Play a playlist…',
  'Spotify 링크를 붙여 넣고 Enter': 'Paste a Spotify link and press Enter',
  'Spotify 링크': 'Spotify link',
  '저장한 Spotify 링크': 'Saved Spotify links',
  '이름 바꾸기': 'Rename',
  '목록에서 지우기': 'Remove from the list',
  'Spotify가 이 링크를 틀지 못했습니다.': 'Spotify could not play this link.',
  'Spotify 링크가 아닙니다. Spotify에서 공유 → 링크 복사로 가져온 주소를 넣으세요.': 'Not a Spotify link. Use Share → Copy link in Spotify.',
  '이 곡을 재생 목록에 넣기…': 'Add this song to a playlist…',
  '‘{name}’에 넣었습니다.': 'Added to “{name}”.',
  '넣지 못했습니다. 보관함에 있는 곡만 재생 목록에 넣을 수 있습니다.': 'Could not add it. Only songs in your library can go into a playlist.',
  // ---- bar
  '비주얼라이저': 'Visualizer',
  '끌어서 옮기기': 'Drag to move',
  '스펙트럼, 지금 곡 또는 프리셋, 박자표와 곡 섹션, 마디 안 박자 위치, BPM': 'Spectrum, current song or preset, time signature and song section, beat within the bar, BPM',
  '곡': 'Track',
  '이전 곡 (Z)': 'Previous track (Z)',
  '이전 곡': 'Previous track',
  '재생 (X)': 'Play (X)',
  '재생': 'Play',
  '일시정지 (C)': 'Pause (C)',
  '일시정지': 'Pause',
  '정지 (V)': 'Stop (V)',
  '정지': 'Stop',
  '다음 곡 (B)': 'Next track (B)',
  '다음 곡': 'Next track',
  '프리셋': 'Presets',
  '이전 프리셋 (Backspace)': 'Previous preset (Backspace)',
  '이전 프리셋': 'Previous preset',
  '다음 프리셋, 다음 박에 전환 (Space)': 'Next preset, on the next beat (Space)',
  '다음 프리셋': 'Next preset',
  '하드컷 (H)': 'Hard cut (H)',
  '하드컷': 'Hard cut',
  '자동 전환 켜기/끄기 (K)': 'Auto switching on/off (K)',
  '즐겨찾기 (+)': 'Favorite (+)',
  '즐겨찾기': 'Favorite',
  '다시 안 보기 (−)': 'Never show again (−)',
  '이 프리셋 다시 안 보기': 'Never show this preset again',
  '창': 'Window',
  '플레이리스트 (P)': 'Playlist (P)',
  '플레이리스트': 'Playlist',
  'Milkdrop 프리셋 목록 (L)': 'Milkdrop preset list (L)',
  '설정 (S)': 'Options (S)',
  '단축키 안내 (?)': 'Keys (?)',
  '{app}에서 재생 중인데 Pulsedrop에 소리가 들어오지 않습니다. 휴대폰 같은 다른 기기로 재생 중이거나, 시스템 설정 › 개인정보 보호 및 보안에서 Pulsedrop의 시스템 오디오 녹음 권한이 꺼져 있을 수 있습니다.': '{app} is playing, but no sound is reaching Pulsedrop. It may be playing on another device, such as a phone, or System Audio Recording may be off for Pulsedrop in System Settings › Privacy & Security.',
  '이 단축키 안내': 'This list of keys',
  '영상 만들기 (E)': 'Make a video (E)',
  '항상 위에 (A)': 'Always on top (A)',
  '항상 위에': 'Always on top',
  '전체 화면 (F)': 'Full screen (F)',
  '전체 화면': 'Full screen',
  '재생 위치': 'Position',
  '볼륨': 'Volume',

  // ---- start window
  'Milkdrop 프리셋 {n}개를 박자에 맞춰 돌립니다. 소리를 어디서 가져올까요?': '{n} Milkdrop presets, cut to the beat. Where should the sound come from?',
  '이 컴퓨터에서 나오는 소리': 'Sound playing on this computer',
  '공유 창에서 화면 전체를 고르고 ‘시스템 오디오 공유’를 켜세요. 탭 하나만 골라도 됩니다.':
    'In the share dialog, pick your entire screen and turn on “Share system audio”. A single tab works too.',
  '입력 장치': 'Input device',
  '마이크, 오디오 인터페이스, BlackHole 같은 루프백': 'Microphone, audio interface, or a loopback such as BlackHole',
  '음악 파일 재생 (플레이리스트)': 'Play music files (playlist)',
  '파일이나 폴더를 창에 끌어다 놓아도 됩니다': 'Or drop files and folders onto the window',
  '음악 파일로 영상 만들기': 'Make a video from a song',
  '곡 구조를 분석해 섹션마다 장면을 고르고 MP4로 저장': 'Reads the song’s structure, picks a scene per section, saves an MP4',
  'Space 다음 프리셋, H 하드컷, 화면을 누르거나 끌어 보세요. ? 단축키 전체': 'Space next preset, H hard cut. Tap or drag the visuals. ? for all keys',
  '이 Mac에서 나오는 소리': 'Sound playing on this Mac',
  '공유 창 없이 바로 연결 (macOS 14.2 이상). 처음 한 번 ‘시스템 오디오 녹음’ 권한을 허용하세요. Apple Music, Spotify 곡 제목도 표시합니다.':
    'Connects directly, no share dialog (macOS 14.2+). Allow “System Audio Recording” once. Shows what Apple Music or Spotify is playing.',
  '이 Mac': 'This Mac',
  '이 PC에서 나오는 소리': 'Sound playing on this PC',
  '공유 창 없이 바로 연결 (WASAPI 루프백). 스피커나 헤드폰으로 나가는 소리를 그대로 받습니다.':
    'Connects directly, no share dialog (WASAPI loopback). Hears whatever goes to your speakers or headphones.',
  '이 PC': 'This PC',

  // ---- playlist
  '닫기': 'Close',
  '음악 파일이나 폴더를 여기에 끌어다 놓거나 ADD를 누르세요.': 'Drop music files or folders here, or press ADD.',
  '파일 추가': 'Add files',
  '폴더 추가': 'Add a folder',
  '선택한 곡 빼기 (Delete)': 'Remove selected (Delete)',
  '정렬: 제목 → 아티스트 → 파일 경로': 'Sort: title → artist → file path',
  'M3U로 저장': 'Save as M3U',
  'M3U 불러오기': 'Load an M3U',
  '셔플 (S는 설정이라 여기서만)': 'Shuffle (S opens Options, so it lives here)',
  '반복: 끔 → 전체 → 한 곡': 'Repeat: off → all → one',
  'UP NEXT — Apple Music 재생 목록 순서 (더블클릭하면 그 곡으로)': 'UP NEXT — Apple Music queue (double-click to jump)',
  '정렬: {k}': 'Sorted by {k}',
  '제목': 'title',
  '아티스트': 'artist',
  '파일 경로': 'file path',
  '저장했어요: {p}': 'Saved: {p}',
  '저장하지 못했어요: {e}': 'Couldn’t save: {e}',
  '파일을 다시 불러와야 해요 (브라우저는 새로고침하면 목록의 파일에 접근할 수 없습니다).':
    'Add this file again (after a reload the browser can’t open files from the list).',

  // ---- preset list
  '찾기: geiss, flexi…': 'Search: geiss, flexi…',
  '프리셋 찾기': 'Search presets',
  '{shown} / {total} — 검색으로 좁혀 보세요': '{shown} / {total}, search to narrow it down',

  // ---- options
  '소리': 'Sound',
  '시스템·탭': 'System / tab',
  '파일': 'Files',
  '입력 장치 선택': 'Choose an input device',
  '지금: {label}': 'Now: {label}',
  '이름 없는 장치': 'Unnamed device',
  '장면 고르기': 'Scene selection',
  '음악에 맞춤': 'Match the music',
  '무작위': 'Random',
  '고정': 'Locked',
  '바꾸는 빈도': 'How often',
  '즐겨찾기에서만 고르기': 'Favorites only',
  '전환': 'Transitions',
  '부드럽게': 'Smooth',
  '짧고 세게': 'Punchy',
  'Milkdrop 원본': 'Classic Milkdrop',
  '드롭에서 하드컷': 'Hard cut on drops',
  '비트 반응': 'Beat response',
  '비트 부스트': 'Beat boost',
  '향상된 분석': 'Enhanced',
  '원본 Milkdrop 분석': 'Classic Milkdrop',
  '싱크 보정': 'Sync offset',
  '박 추적: 학습 모델': 'Beats: learned model',
  '내장 분석': 'Built-in',
  'Beat This! Live 모델이 박과 마디를 듣습니다 ({ms} ms/프레임).': 'Beat This! Live listens for beats and bar lines ({ms} ms per frame).',
  'Beat This! Live 모델이 박과 마디를 듣습니다.': 'Beat This! Live listens for beats and bar lines.',
  '모델 파일을 찾지 못해 내장 분석을 씁니다 (HTML 파일 하나만 연 경우).': 'Model files not found, using the built-in analysis (single HTML file opened from disk).',
  '모델을 불러오는 중…': 'Loading the model…',
  '내장 신호처리 분석을 씁니다.': 'Using the built-in signal-processing analysis.',
  '이 기기에서는 모델이 실시간을 따라가지 못해 내장 분석으로 바꿨어요.': 'The model can’t keep up in real time on this device, switched to the built-in analysis.',
  '부스트 0%는 프리셋 원본 움직임 그대로. 화면이 소리보다 늦으면 싱크를 오른쪽으로.':
    'At 0% boost, presets move exactly as written. If the picture lags the sound, slide sync to the right.',
  '미니': 'Mini',
  '작게': 'Small',
  '중간': 'Medium',
  '크게': 'Large',
  '다른 앱을 쓰는 동안에도 위에 떠 있어요 (Mac은 모든 Space에서). M은 미니 크기와 원래 크기를 오갑니다. 창 모서리를 끌어 크기를 마음대로 바꿀 수도 있어요.':
    'Stays above other apps while you work (on every Space on a Mac). M flips between mini and your previous size. Drag the window edges for any size.',
  '화질': 'Quality',
  '자동': 'Auto',
  '높음': 'High',
  '낮음': 'Low',
  '바뀔 때 프리셋 이름 띄우기 (F4)': 'Show preset name on change (F4)',
  'FPS 띄우기 (F5)': 'Show FPS (F5)',
  '언어': 'Language',

  // ---- export
  '음악 파일을 고르거나 여기에 끌어다 놓으세요': 'Choose a music file or drop it here',
  '비율': 'Aspect',
  '해상도': 'Resolution',
  '프레임': 'Frame rate',
  '비트레이트': 'Bitrate',
  '매우 높음': 'Very high',
  '시작할 때 곡 제목 띄우기 (Milkdrop 스타일)': 'Song title at the start (Milkdrop style)',
  '저장 위치를 먼저 고르고 바로 기록 (긴 곡용)': 'Pick the file first and write while rendering (long songs)',
  '긴 곡이에요 ({len}). 영상은 약 {file}이고, 만드는 동안 메모리를 약 {mem} 써요. 저장 위치를 먼저 고르고 디스크에 바로 기록해요.':
    'This is a long song ({len}). The video will be about {file} and rendering uses about {mem} of memory. You pick where to save first, and it is written to disk as it renders.',
  '긴 곡이에요 ({len}). 영상 약 {file}를 메모리에 담아 두어서, 만드는 동안 메모리를 약 {mem} 써요. 해상도나 비트레이트를 낮추거나 곡을 나눠 보세요.':
    'This is a long song ({len}). The video, about {file}, is held in memory, so rendering uses about {mem}. Try a lower resolution or bitrate, or split the song.',
  '전환 스타일, 비트 부스트, 하드컷, 즐겨찾기 설정은 OPTIONS 값을 그대로 씁니다.': 'Transition style, beat boost, hard cuts and favorites come from OPTIONS.',
  '영상 만들기': 'Make video',
  '취소': 'Cancel',
  '다운로드': 'Download',
  '다른 곡': 'Another song',
  '오디오 읽는 중': 'Reading audio',
  '박자와 곡 구조 분석 중': 'Analyzing beats and song structure',
  '렌더링 중': 'Rendering',
  '파일 마무리 중': 'Finishing the file',
  '완료': 'Done',
  '  남은 시간 {t}': '  {t} left',
  '{bpm} BPM {meter}, 구성 {form}, 장면 {p}개 (하드컷 {c}번). {w}×{h} {fps}fps, {codec} + {acodec}.':
    '{bpm} BPM in {meter}, form {form}, {p} ({c}). {w}×{h} {fps} fps, {codec} + {acodec}.',
  ' {p}에 저장했어요.': ' Saved to {p}.',
  '영상 만들기에 실패했어요: {e}': 'Video export failed: {e}',
  '이 브라우저에서 사용할 수 있는 비디오 인코더가 없어요.': 'No video encoder is available in this browser.',

  // ---- help
  'Milkdrop에서 쓰던 키 배치를 그대로 살렸습니다.': 'The classic Milkdrop key layout, kept as it was.',
  '이전 곡 / 재생 / 일시정지 / 정지 / 다음 곡 (Winamp)': 'Previous / play / pause / stop / next (Winamp)',
  '다음 프리셋 (다음 박에 맞춰)': 'Next preset (on the next beat)',
  '지금 프리셋 고정 / 해제': 'Lock / unlock the current preset',
  '음악에 맞춤 ↔ 무작위': 'Match the music ↔ random',
  '플레이리스트 / Milkdrop 프리셋 목록': 'Playlist / Milkdrop preset list',
  '즐겨찾기 / 다시 안 보기': 'Favorite / never show again',
  '비트 부스트 줄이기 / 늘리기': 'Less / more beat boost',
  '곡 제목 애니메이션': 'Song title animation',
  '프리셋 이름 / FPS': 'Preset name / FPS',
  '항상 위에 (앱) / 화면 속 화면 (웹)': 'Always on top (app) / picture-in-picture (web)',
  '항상 위에 (다른 앱 위에 계속 띄우기)': 'Always on top (stay above other apps)',
  '화면 속 화면 (작은 창으로 띄워 다른 창 위에 두기)': 'Picture-in-picture (a small window above everything)',
  '미니 크기 ↔ 원래 크기': 'Mini size ↔ previous size',
  '바까지 전부 숨기기': 'Hide everything, bar included',
  '설정 / 영상 만들기': 'Options / make a video',
  '화면 누르기': 'Touch the visuals',
  '그 자리에서 터지기. 끌면 소용돌이가 따라오고, 두 손가락은 확대·회전, 두 번 탭은 다음 프리셋':
    'Bursts where you touch. Drag and a swirl follows, two fingers zoom and twist, double-tap for the next preset',
  '놓으면 재생합니다': 'Drop to play',

  // ---- toasts
  '시스템 오디오 녹음 권한이 꺼져 있어요. 시스템 설정 › 개인정보 보호 및 보안 › 화면 및 시스템 오디오 녹음 › 시스템 오디오 녹음 전용에서 Pulsedrop을 켠 뒤 다시 시도하세요.':
    'System audio recording is off for Pulsedrop. Turn it on in System Settings › Privacy & Security › Screen & System Audio Recording › System Audio Recording Only, then try again.',
  '시스템 오디오를 바로 받으려면 macOS 14.2 이상이 필요해요. BlackHole 같은 루프백 장치를 ‘입력 장치’로 연결하면 이전 버전에서도 됩니다.':
    'Direct system audio needs macOS 14.2 or later. On older versions, route the sound through a loopback such as BlackHole and pick it under “Input device”.',
  '권한이 막혀 있어요. 시스템 설정 › 개인정보 보호 및 보안 › 화면 및 시스템 오디오 녹음(마이크는 ‘마이크’)에서 브라우저를 켜고 다시 시도하세요.':
    'Permission is blocked. Allow your browser in System Settings › Privacy & Security › Screen & System Audio Recording (or Microphone), then try again.',
  '권한이 거부됐어요. 주소창의 사이트 권한에서 허용한 뒤 다시 시도하세요.': 'Permission denied. Allow it in the site settings next to the address bar, then try again.',
  '소리 공유가 끝났어요. OPT › 소리에서 다시 연결하세요.': 'Audio sharing ended. Reconnect from OPT › Sound.',
  'LOCK: 지금 프리셋에 고정. 수동으로만 바뀝니다.': 'LOCK: staying on this preset until you change it.',
  'AUTO: 음악에 맞춰 자동 전환합니다.': 'AUTO: switching with the music.',
  'SHUFFLE: 무작위로 고릅니다.': 'SHUFFLE: picking at random.',
  'AUTO: 음악에 맞춰 고릅니다.': 'AUTO: picking to match the music.',
  ' (원본 Milkdrop)': ' (classic Milkdrop)',
  '이 프리셋은 자동 선택에서 빠집니다. MD 창의 HID에서 되돌릴 수 있어요.': 'This preset is out of the rotation. Bring it back from HID in the MD window.',
  '항상 위에: 다른 앱을 쓰는 동안에도 이 창이 위에 떠 있어요. (A로 끄기)': 'Always on top: this window stays above other apps. (A to turn off)',
  '항상 위에 꺼짐': 'Always on top: off',
  '항상 위에를 켜지 못했어요: {e}': 'Couldn’t turn on always on top: {e}',
  '화면 속 화면 (A)': 'Picture-in-picture (A)',
  '화면 속 화면': 'Picture-in-picture',
  '화면 속 화면으로 띄웠어요. 작은 창을 닫거나 A를 누르면 돌아옵니다.': 'Now in picture-in-picture. Close the small window or press A to bring it back.',
  '이 브라우저는 화면 속 화면을 지원하지 않아요. Chrome, Edge, Safari에서 쓸 수 있어요.': 'This browser doesn’t do picture-in-picture. Try Chrome, Edge or Safari.',
  '화면 속 화면을 열지 못했어요: {e}': 'Couldn’t open picture-in-picture: {e}',
  'WebGL2를 쓸 수 없는 브라우저예요. 최신 Chrome, Edge, Safari에서 열어 주세요.': 'This browser has no WebGL2. Open Pulsedrop in a current Chrome, Edge or Safari.',
  '이 브라우저는 화면 공유 오디오 캡처를 지원하지 않아요 (Chrome/Edge 권장).': 'This browser can’t capture audio from screen sharing (use Chrome or Edge).',
  '공유 창에서 "오디오 공유"(시스템 오디오/탭 오디오)를 켜야 소리를 받을 수 있어요.': 'Turn on “Share audio” (system or tab audio) in the share dialog to get sound.',
  '시스템 오디오': 'System audio',
  '언어를 바꿨어요.': 'Language changed.',
};

let lang: Lang = 'ko';

export function resolveLang(setting: LangSetting): Lang {
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'en' || q === 'ko') return q;
  if (setting === 'en' || setting === 'ko') return setting;
  const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
  return langs.some((l) => /^ko\b/i.test(l)) ? 'ko' : 'en';
}

export function setLang(l: Lang) {
  lang = l;
  document.documentElement.lang = l;
}
export const getLang = () => lang;

/** English counts: 1 section, 2 sections (Korean has no plural, so the number goes in as is) */
export function count(n: number, one: string, many = one + 's') {
  return lang === 'en' ? `${n} ${n === 1 ? one : many}` : String(n);
}

/** translate a Korean message id; {name} placeholders are filled from vars */
export function t(ko: string, vars?: Record<string, string | number>): string {
  let s = lang === 'en' ? (EN[ko] ?? ko) : ko;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

const HANGUL = /[가-힣]/;
const textOrig = new WeakMap<Text, string>();
const ATTRS = ['title', 'aria-label', 'placeholder'] as const;

/** translate static text and attributes under root (remembers the Korean originals, so it can switch back) */
export function localizeDom(root: HTMLElement = document.body) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    let orig = textOrig.get(n);
    if (orig === undefined) {
      if (!HANGUL.test(n.data)) continue;
      orig = n.data;
      textOrig.set(n, orig);
    }
    const key = orig.replace(/\s+/g, ' ').trim();
    const lead = orig.match(/^\s*/)![0];
    const trail = orig.match(/\s*$/)![0];
    n.data = lead + t(key) + trail;
  }
  root.querySelectorAll<HTMLElement>('*').forEach((el) => {
    for (const a of ATTRS) {
      const store = `i18n${a.replace(/(^|-)(\w)/g, (_m, _d, c) => c.toUpperCase())}`; // i18nTitle, i18nAriaLabel…
      let orig = el.dataset[store];
      if (orig === undefined) {
        const v = el.getAttribute(a);
        if (!v || !HANGUL.test(v)) continue;
        orig = v;
        el.dataset[store] = v;
      }
      el.setAttribute(a, t(orig));
    }
  });
}

/** set an element's text from a Korean message id (re-translated by localizeDom on a language switch) */
export function setText(el: Element, ko: string) {
  const n = document.createTextNode(ko);
  textOrig.set(n, ko);
  n.data = t(ko);
  el.replaceChildren(n);
}

/** set an attribute from a Korean message id */
export function setAttrT(el: HTMLElement, attr: (typeof ATTRS)[number], ko: string) {
  const store = `i18n${attr.replace(/(^|-)(\w)/g, (_m, _d, c) => c.toUpperCase())}`;
  el.dataset[store] = ko;
  el.setAttribute(attr, t(ko));
}
