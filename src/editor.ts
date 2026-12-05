// Preset editor: change a Milkdrop preset while it runs, keep it, pass it on as a file.
//
// A preset is base values (zoom, decay, wave colour…), equations and two shaders. Equations exist in two forms:
// the original Milkdrop language (…_eel, run in WebAssembly) and JavaScript made from it by a converter (…_str).
// Only the first is edited and only the first is ever taken from a file: JavaScript from a file would run with
// the rights of the app. A preset built on a bundled JavaScript preset names it (`base`) and gets its
// equations from the bundle.
import type { Engine, Prepared } from './engine/engine';
import type { Library } from './director/library';
import { deleteUserPreset, saveUserPreset, type UserPreset } from './store';
import { getLang } from './i18n';

export interface EditorHost {
  engine: Engine;
  lib: Library;
  /** index of the preset on screen */
  current(): number;
  /** show a preset of the library */
  select(idx: number): void;
  /** stop automatic scene changes while a preset is being edited */
  hold(on: boolean): void;
  toast(msg: string): void;
  saveFile(name: string, text: string): Promise<void>;
  libraryChanged(): void;
}

const L = (ko: string, en: string) => (getLang() === 'en' ? en : ko);

type Field = [key: string, ko: string, en: string, min: number, max: number, step: number];
interface Group {
  ko: string;
  en: string;
  fields: Field[];
  toggles?: [key: string, ko: string, en: string][];
  colors?: [ko: string, en: string, r: string, g: string, b: string][];
}

const GROUPS: Group[] = [
  {
    ko: '움직임', en: 'Motion',
    fields: [
      ['zoom', '확대', 'zoom', 0.5, 1.5, 0.002],
      ['rot', '회전', 'rotation', -0.5, 0.5, 0.002],
      ['warp', '일렁임', 'warp', 0, 4, 0.01],
      ['warpscale', '일렁임 크기', 'warp scale', 0.1, 6, 0.01],
      ['warpanimspeed', '일렁임 속도', 'warp speed', 0, 4, 0.01],
      ['zoomexp', '확대 곡률', 'zoom exponent', 0.2, 6, 0.01],
      ['cx', '중심 X', 'centre x', 0, 1, 0.005],
      ['cy', '중심 Y', 'centre y', 0, 1, 0.005],
      ['dx', '이동 X', 'drift x', -0.1, 0.1, 0.0005],
      ['dy', '이동 Y', 'drift y', -0.1, 0.1, 0.0005],
      ['sx', '늘림 X', 'stretch x', 0.5, 1.5, 0.002],
      ['sy', '늘림 Y', 'stretch y', 0.5, 1.5, 0.002],
    ],
  },
  {
    ko: '화면', en: 'Image',
    fields: [
      ['decay', '잔상', 'decay', 0.8, 1, 0.001],
      ['gammaadj', '밝기', 'gamma', 0.5, 4, 0.01],
      ['echo_zoom', '에코 확대', 'echo zoom', 0.5, 3, 0.01],
      ['echo_alpha', '에코 세기', 'echo alpha', 0, 1, 0.01],
      ['echo_orient', '에코 뒤집기', 'echo flip', 0, 3, 1],
    ],
    toggles: [
      ['wrap', '가장자리 잇기', 'wrap'], ['darken_center', '가운데 어둡게', 'darken centre'], ['brighten', '밝게', 'brighten'],
      ['darken', '어둡게', 'darken'], ['solarize', '솔라라이즈', 'solarize'], ['invert', '반전', 'invert'],
    ],
  },
  {
    ko: '파형', en: 'Waveform',
    fields: [
      ['wave_mode', '모양', 'mode', 0, 7, 1],
      ['wave_a', '불투명도', 'alpha', 0, 5, 0.01],
      ['wave_scale', '크기', 'scale', 0, 5, 0.01],
      ['wave_smoothing', '부드럽게', 'smoothing', 0, 1, 0.01],
      ['wave_mystery', '변형', 'mystery', -1, 1, 0.01],
      ['wave_x', '위치 X', 'x', 0, 1, 0.005],
      ['wave_y', '위치 Y', 'y', 0, 1, 0.005],
    ],
    toggles: [
      ['additivewave', '더하기 합성', 'additive'], ['wave_dots', '점으로', 'dots'], ['wave_thick', '굵게', 'thick'],
      ['wave_brighten', '색 최대로', 'brighten'], ['modwavealphabyvolume', '음량에 따라 진하게', 'alpha by volume'],
    ],
    colors: [['색', 'colour', 'wave_r', 'wave_g', 'wave_b']],
  },
  {
    ko: '테두리', en: 'Borders',
    fields: [
      ['ob_size', '바깥 두께', 'outer size', 0, 0.5, 0.005],
      ['ob_a', '바깥 불투명도', 'outer alpha', 0, 1, 0.01],
      ['ib_size', '안쪽 두께', 'inner size', 0, 0.5, 0.005],
      ['ib_a', '안쪽 불투명도', 'inner alpha', 0, 1, 0.01],
    ],
    colors: [['바깥 색', 'outer colour', 'ob_r', 'ob_g', 'ob_b'], ['안쪽 색', 'inner colour', 'ib_r', 'ib_g', 'ib_b']],
  },
  {
    ko: '모션 벡터', en: 'Motion vectors',
    fields: [
      ['mv_x', '가로 개수', 'count x', 0, 64, 1],
      ['mv_y', '세로 개수', 'count y', 0, 48, 1],
      ['mv_l', '길이', 'length', 0, 5, 0.01],
      ['mv_a', '불투명도', 'alpha', 0, 1, 0.01],
    ],
    colors: [['색', 'colour', 'mv_r', 'mv_g', 'mv_b']],
  },
];

const CODE: [key: string, ko: string, en: string, rows: number][] = [
  ['init_eqs', '시작할 때 한 번', 'Once at the start', 3],
  ['frame_eqs', '프레임마다', 'Every frame', 8],
  ['pixel_eqs', '화면 격자 점마다', 'At every mesh point', 5],
];
const SHADERS: [key: 'warp' | 'comp', ko: string, en: string][] = [
  ['warp', '워프 셰이더 (이전 프레임을 비트는 단계)', 'Warp shader (bends the previous frame)'],
  ['comp', '합성 셰이더 (화면에 내보내는 단계)', 'Composite shader (what reaches the screen)'],
];

const TOP = ['init_eqs', 'frame_eqs', 'pixel_eqs'];
const SUB = ['init_eqs', 'frame_eqs', 'point_eqs'];

const nums = (o: any) => {
  const out: Record<string, number> = {};
  if (o && typeof o === 'object') for (const k of Object.keys(o)) if (typeof o[k] === 'number' && isFinite(o[k]) && k !== 'old_wave_mode') out[k] = o[k];
  return out;
};
const str = (v: unknown, max = 200000) => (typeof v === 'string' && v.length <= max ? v : '');

/** A plain copy with nothing but the parts a preset is made of. `js`: keep converted JavaScript equations. */
export function cleanPreset(p: any, js: boolean): any {
  const eel = typeof p?.init_eqs_eel === 'string' || !js;
  const pick = (from: any, to: any, keys: string[]) => {
    for (const k of keys) {
      if (eel) to[`${k}_eel`] = str(from?.[`${k}_eel`]);
      else to[`${k}_str`] = str(from?.[`${k}_str`]);
    }
  };
  const part = (s: any) => {
    const o: any = { baseVals: nums(s?.baseVals) };
    o.baseVals.enabled ??= 0; // the engine takes a missing value for "on"
    pick(s, o, SUB);
    return o;
  };
  // the engine counts on four custom shapes and four custom waves
  const four = (a: any) => Array.from({ length: 4 }, (_, i) => part(Array.isArray(a) ? a[i] : null));
  const o: any = {
    baseVals: nums(p?.baseVals),
    shapes: four(p?.shapes),
    waves: four(p?.waves),
    warp: str(p?.warp),
    comp: str(p?.comp),
  };
  pick(p, o, TOP);
  return o;
}
const isEel = (p: any) => typeof p.init_eqs_eel === 'string';
const hasJs = (p: any) => [p, ...(p?.shapes ?? []), ...(p?.waves ?? [])].some((x) => [...TOP, ...SUB].some((k) => typeof x?.[`${k}_str`] === 'string' && x[`${k}_str`].trim()));

/** what a saved or imported record becomes in the library: equations of a JavaScript preset come from the bundle */
export function resolveUser(lib: Library, rec: { base: string; preset: any }): any | null {
  if (!rec.base) return cleanPreset(rec.preset, false);
  const b = lib.bundled(rec.base);
  if (!b) return null;
  const out = cleanPreset(b, true);
  const mine = cleanPreset(rec.preset, false);
  out.baseVals = mine.baseVals;
  out.warp = mine.warp;
  out.comp = mine.comp;
  return out;
}

export class PresetEditor {
  private work: any = null;
  private base = '';
  private userIdx = -1;
  private applyN = 0;
  private timer = 0;
  private defaults: Record<string, number>;
  private built = false;
  private inputs = new Map<string, HTMLInputElement>();
  private outs = new Map<string, HTMLOutputElement>();
  private areas = new Map<string, HTMLTextAreaElement>();
  private nameEl!: HTMLInputElement;
  private statusEl!: HTMLElement;
  private jsNote!: HTMLElement;
  private delBtn!: HTMLButtonElement;

  constructor(private root: HTMLElement, private host: EditorHost) {
    this.defaults = host.engine.viz.baseValsDefaults ?? {};
  }

  get open() {
    return !this.root.hidden;
  }

  /** called when the window opens */
  enter() {
    if (!this.built) this.build();
    this.host.hold(true);
    if (!this.work) this.fromCurrent();
  }
  /** called when the window closes */
  leave() {
    this.host.hold(false);
    clearTimeout(this.timer);
  }

  // ---------------------------------------------------------------- the preset being edited
  private fromCurrent() {
    const { lib } = this.host;
    const i = this.host.current();
    const inf = lib.info[i];
    if (!inf) return this.blank();
    const src = lib.presets[i];
    this.work = cleanPreset(src, true);
    if (inf.src === 'user') {
      this.userIdx = i;
      this.base = this.bases.get(inf.name) ?? '';
      this.nameEl.value = inf.name;
    } else {
      this.userIdx = -1;
      this.base = isEel(this.work) ? '' : inf.name;
      this.nameEl.value = this.freeName(`${inf.name.replace(/^[_\s]+/, '').slice(0, 60)} (edit)`);
    }
    this.fill();
    this.status('');
  }
  private blank() {
    this.work = cleanPreset({ init_eqs_eel: '' }, false);
    this.base = '';
    this.userIdx = -1;
    this.nameEl.value = this.freeName(L('새 프리셋', 'New preset'));
    this.fill();
    this.apply();
  }
  /** names of bundled presets that user presets take their equations from */
  readonly bases = new Map<string, string>();

  private freeName(want: string) {
    const taken = new Set(this.host.lib.info.map((x) => x.name));
    let name = want;
    for (let n = 2; taken.has(name); n++) name = `${want} ${n}`;
    return name;
  }

  private val(k: string) {
    return this.work.baseVals[k] ?? this.defaults[k] ?? 0;
  }

  /** put the working preset into the controls */
  private fill() {
    const p = this.work;
    for (const [k, el] of this.inputs) {
      if (el.type === 'checkbox') el.checked = this.val(k) !== 0;
      else if (el.type === 'color') {
        const [r, g, b] = el.dataset.rgb!.split(',').map((c) => Math.round(Math.max(0, Math.min(1, this.val(c))) * 255));
        el.value = `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
      } else {
        const v = this.val(k);
        // a value outside the usual range stays reachable
        if (v < +el.min) el.min = String(v);
        if (v > +el.max) el.max = String(v);
        el.value = String(v);
        this.outs.get(k)!.value = fmt(v, +el.step);
      }
    }
    const eel = isEel(p);
    for (const [k] of CODE) {
      const ta = this.areas.get(k)!;
      ta.value = eel ? p[`${k}_eel`] : p[`${k}_str`] ?? '';
      ta.readOnly = !eel;
    }
    for (const [k] of SHADERS) this.areas.get(k)!.value = p[k];
    this.jsNote.hidden = eel;
    this.delBtn.hidden = this.userIdx < 0;
  }

  private status(msg: string, bad = false) {
    this.statusEl.textContent = msg;
    this.statusEl.classList.toggle('warn', bad);
    this.statusEl.hidden = !msg;
  }

  private changed() {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.apply(), 160);
  }

  /** compile the working preset and put it on screen; a preset that does not compile leaves the picture as it was */
  private async apply() {
    const n = ++this.applyN;
    const { engine } = this.host;
    let p: Prepared | null = null;
    try {
      p = await engine.prepare(-1, cleanPreset(this.work, true));
      const t0 = performance.now();
      while (!engine.isReady(p)) {
        if (n !== this.applyN || performance.now() - t0 > 8000) {
          engine.discard(p);
          return;
        }
        await new Promise((r) => requestAnimationFrame(r));
      }
      if (n !== this.applyN) return engine.discard(p);
      if (!engine.linkOk(p)) {
        this.status(`${L('셰이더 오류', 'Shader error')}: ${engine.shaderLog(p)}`, true);
        return engine.discard(p);
      }
      if (!engine.commit(p, 0)) return this.status(L('이 프리셋은 시작하지 못했습니다.', 'This preset could not start.'), true);
      this.status('');
    } catch (e: any) {
      if (p) engine.discard(p);
      if (n === this.applyN) this.status(`${L('수식 오류', 'Equation error')}: ${String(e?.message ?? e).slice(0, 300)}`, true);
    }
  }

  // ---------------------------------------------------------------- keep, pass on, take in
  private async save() {
    const { lib } = this.host;
    const name = this.nameEl.value.trim().slice(0, 120);
    if (!name) return this.status(L('이름을 적어 주세요.', 'Give it a name.'), true);
    const other = lib.info.find((x) => x.name === name);
    if (other && other.i !== this.userIdx) return this.status(L('같은 이름의 프리셋이 이미 있습니다.', 'A preset of that name exists.'), true);
    // renamed: the old one goes
    if (this.userIdx >= 0 && lib.info[this.userIdx].name !== name) await this.remove(this.userIdx);
    const rec: UserPreset = { name, base: this.base, preset: cleanPreset(this.work, false), saved: Date.now() };
    if (this.base) rec.preset = { baseVals: this.work.baseVals, warp: this.work.warp, comp: this.work.comp };
    try {
      await saveUserPreset(rec);
    } catch (e) {
      return this.status(`${L('저장하지 못했습니다', 'Could not save')}: ${e}`, true);
    }
    this.bases.set(name, this.base);
    this.userIdx = lib.putUser(name, cleanPreset(this.work, true));
    this.delBtn.hidden = false;
    this.host.libraryChanged();
    this.host.select(this.userIdx);
    this.host.toast(L(`‘${name}’ 저장. MD 목록 맨 아래에 있습니다.`, `Saved “${name}”. It is at the end of the MD list.`));
  }

  private async remove(i: number) {
    const { lib } = this.host;
    const name = lib.info[i]?.name;
    if (!name || lib.info[i].src !== 'user') return;
    try {
      await deleteUserPreset(name);
    } catch {
      /* nothing kept */
    }
    this.bases.delete(name);
    lib.dropUser(i);
    this.host.libraryChanged();
  }

  private async exportFile() {
    const name = this.nameEl.value.trim() || 'preset';
    const body: any = { pulsedrop: 1, name, base: this.base, preset: cleanPreset(this.work, false) };
    if (this.base) body.preset = { baseVals: this.work.baseVals, warp: this.work.warp, comp: this.work.comp };
    await this.host.saveFile(`${name.replace(/[\\/:*?"<>|]+/g, '_')}.pulsedrop.json`, JSON.stringify(body));
  }

  /** a file made by EXPORT, or a butterchurn preset with Milkdrop equations */
  importText(text: string) {
    let j: any;
    try {
      if (text.length > 2_000_000) throw 0;
      j = JSON.parse(text);
    } catch {
      return this.status(L('프리셋 파일이 아닙니다.', 'Not a preset file.'), true);
    }
    const body = j?.pulsedrop === 1 ? j.preset : j;
    const base = j?.pulsedrop === 1 && typeof j.base === 'string' ? j.base : '';
    if (!body || typeof body !== 'object' || typeof body.baseVals !== 'object') return this.status(L('프리셋 파일이 아닙니다.', 'Not a preset file.'), true);
    if (base) {
      const made = resolveUser(this.host.lib, { base, preset: body });
      if (!made) return this.status(L(`바탕이 된 프리셋 ‘${base}’이 이 앱에 없습니다.`, `The preset it builds on, “${base}”, is not in this app.`), true);
      this.work = made;
    } else if (typeof body.init_eqs_eel !== 'string' && hasJs(body)) {
      return this.status(L('변환된 JavaScript 수식이 든 프리셋은 파일에서 가져오지 않습니다. Milkdrop 수식(…_eel)으로 된 파일만 받습니다.', 'Presets with converted JavaScript equations are not taken from files. Only files with Milkdrop equations (…_eel) are.'), true);
    } else this.work = cleanPreset(body, false);
    this.base = base;
    this.userIdx = -1;
    this.nameEl.value = this.freeName(str(j?.name, 120).trim() || L('가져온 프리셋', 'Imported preset'));
    this.fill();
    this.apply();
  }

  // ---------------------------------------------------------------- controls
  private build() {
    this.built = true;
    const body = this.root.querySelector('.win-body')!;
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text) e.textContent = text;
      return e;
    };
    const btn = (label: string, title: string, fn: () => void) => {
      const b = el('button', 'tb');
      b.title = title;
      b.append(el('span', '', label));
      b.addEventListener('click', fn);
      return b;
    };

    const head = el('div', 'ed-head');
    this.nameEl = el('input');
    this.nameEl.type = 'text';
    this.nameEl.maxLength = 120;
    this.nameEl.setAttribute('aria-label', L('프리셋 이름', 'Preset name'));
    head.append(this.nameEl);
    const acts = el('div', 'pl-foot');
    const pick = el('input');
    pick.type = 'file';
    pick.accept = '.json,application/json';
    pick.hidden = true;
    pick.addEventListener('change', async () => {
      const f = pick.files?.[0];
      pick.value = '';
      if (f) this.importText(await f.text());
    });
    this.delBtn = btn('DEL', L('저장한 이 프리셋 지우기', 'Delete this saved preset'), async () => {
      if (this.userIdx < 0) return;
      await this.remove(this.userIdx);
      this.userIdx = -1;
      this.delBtn.hidden = true;
      this.host.toast(L('지웠습니다. 화면의 프리셋은 그대로 편집할 수 있습니다.', 'Deleted. What is on screen can still be edited.'));
    });
    acts.append(
      btn('COPY', L('지금 화면의 프리셋에서 시작', 'Start from the preset on screen'), () => this.fromCurrent()),
      btn('NEW', L('빈 프리셋에서 시작', 'Start from an empty preset'), () => this.blank()),
      btn('SAVE', L('내 프리셋으로 저장', 'Keep as my preset'), () => this.save()),
      btn('EXPORT', L('파일로 내보내기', 'Write to a file'), () => this.exportFile()),
      btn('IMPORT', L('파일에서 가져오기', 'Read from a file'), () => pick.click()),
      this.delBtn,
      pick,
    );
    this.statusEl = el('p', 'hint ed-status');
    this.statusEl.hidden = true;
    body.append(head, acts, this.statusEl);

    for (const g of GROUPS) {
      const d = el('details', 'ed-group');
      d.append(el('summary', '', L(g.ko, g.en)));
      for (const [k, ko, en, min, max, step] of g.fields) {
        const row = el('label', 'row');
        const name = el('span', '', L(ko, en));
        name.title = k;
        const r = el('input');
        r.type = 'range';
        r.min = String(min);
        r.max = String(max);
        r.step = String(step);
        const out = el('output');
        r.addEventListener('input', () => {
          this.work.baseVals[k] = +r.value;
          out.value = fmt(+r.value, step);
          this.changed();
        });
        // double click: back to Milkdrop's default
        r.addEventListener('dblclick', () => {
          delete this.work.baseVals[k];
          this.fill();
          this.changed();
        });
        this.inputs.set(k, r);
        this.outs.set(k, out);
        row.append(name, r, out);
        d.append(row);
      }
      for (const [ko, en, r, g2, b] of g.colors ?? []) {
        const row = el('label', 'row');
        const c = el('input');
        c.type = 'color';
        c.dataset.rgb = `${r},${g2},${b}`;
        c.addEventListener('input', () => {
          const v = parseInt(c.value.slice(1), 16);
          this.work.baseVals[r] = ((v >> 16) & 255) / 255;
          this.work.baseVals[g2] = ((v >> 8) & 255) / 255;
          this.work.baseVals[b] = (v & 255) / 255;
          this.changed();
        });
        this.inputs.set(`color:${r}`, c);
        row.append(el('span', '', L(ko, en)), c);
        d.append(row);
      }
      if (g.toggles) {
        const box = el('div', 'ed-toggles');
        for (const [k, ko, en] of g.toggles) {
          const lab = el('label', 'check');
          const c = el('input');
          c.type = 'checkbox';
          c.addEventListener('change', () => {
            this.work.baseVals[k] = c.checked ? 1 : 0;
            this.changed();
          });
          this.inputs.set(k, c);
          lab.append(c, el('i', 'led'), document.createTextNode(L(ko, en)));
          lab.title = k;
          box.append(lab);
        }
        d.append(box);
      }
      body.append(d);
    }
    (body.querySelector('details.ed-group') as HTMLDetailsElement).open = true;

    const area = (key: string, label: string, rows: number, set: (v: string) => void) => {
      const lab = el('p', 'label', label);
      const ta = el('textarea', 'ed-code');
      ta.rows = rows;
      ta.spellcheck = false;
      ta.addEventListener('input', () => {
        if (ta.readOnly) return;
        set(ta.value);
        this.changed();
      });
      this.areas.set(key, ta);
      return [lab, ta];
    };
    const eq = el('details', 'ed-group');
    eq.append(el('summary', '', L('수식', 'Equations')));
    eq.append(el('p', 'hint', L(
      'Milkdrop 수식 그대로 씁니다. 예: zoom = 1 + 0.05*bass; rot = 0.02*sin(time); 음악은 bass, mid, treb (평소 1, 세면 커짐)과 bass_att, mid_att, treb_att (느리게 따라오는 값)으로 들어옵니다. 수식이 정하는 값은 위 슬라이더보다 우선합니다.',
      'Plain Milkdrop equations. Example: zoom = 1 + 0.05*bass; rot = 0.02*sin(time); Music comes in as bass, mid, treb (1 is usual, more when strong) and bass_att, mid_att, treb_att (slower). What an equation sets wins over the sliders above.',
    )));
    this.jsNote = el('div', 'ed-js');
    this.jsNote.append(
      el('p', 'hint warn', L(
        '이 프리셋의 수식은 변환된 JavaScript라서 읽기만 됩니다. 값과 셰이더는 바꿀 수 있습니다. 수식을 직접 쓰려면 아래 버튼으로 비우고 Milkdrop 수식으로 새로 쓰세요.',
        'The equations of this preset are converted JavaScript and can only be read. Values and shaders can be changed. To write equations, clear them with the button below and write Milkdrop equations.',
      )),
      btn(L('수식 비우고 새로 쓰기', 'Clear and write my own'), '', () => {
        const keep = this.work;
        this.work = cleanPreset({ baseVals: keep.baseVals, warp: keep.warp, comp: keep.comp, init_eqs_eel: '' }, false);
        this.base = '';
        this.fill();
        this.apply();
      }),
    );
    eq.append(this.jsNote);
    for (const [k, ko, en, rows] of CODE) eq.append(...area(k, L(ko, en), rows, (v) => (this.work[`${k}_eel`] = v)));
    body.append(eq);

    const sh = el('details', 'ed-group');
    sh.append(el('summary', '', L('셰이더', 'Shaders')));
    sh.append(el('p', 'hint', L(
      'GLSL입니다. shader_body { … } 안에서 ret에 색을 넣습니다. 쓸 수 있는 것: uv, sampler_main, time, bass, mid, treb, q1…q32. 비워 두면 Milkdrop 기본 셰이더가 쓰입니다.',
      'GLSL. Inside shader_body { … } put the colour into ret. Available: uv, sampler_main, time, bass, mid, treb, q1…q32. Left empty, Milkdrop’s default shader is used.',
    )));
    for (const [k, ko, en] of SHADERS) sh.append(...area(k, L(ko, en), 8, (v) => (this.work[k] = v)));
    body.append(sh);
    body.append(el('p', 'hint', L(
      '바꾸면 바로 화면에 반영됩니다. 편집하는 동안 자동 장면 전환은 멈춥니다. 슬라이더를 두 번 누르면 기본값으로 돌아갑니다. 커스텀 도형과 파형은 원본 그대로 유지됩니다.',
      'Changes show at once. Automatic scene changes pause while you edit. Double-click a slider for its default. Custom shapes and waves are kept as they are.',
    )));
  }
}

function fmt(v: number, step: number) {
  return step >= 1 ? String(Math.round(v)) : v.toFixed(step >= 0.01 ? 2 : step >= 0.001 ? 3 : 4);
}
