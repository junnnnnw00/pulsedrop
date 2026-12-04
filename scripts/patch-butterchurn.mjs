// Copies butterchurn's dist bundle into src/vendor and applies Pulsedrop patches.
// Re-run after upgrading butterchurn: `node scripts/patch-butterchurn.mjs`
//
// Patches
//  1. directCanvas      – render straight into the visible WebGL2 canvas (no OffscreenCanvas → 2D copy per frame)
//  2. deferred shaders  – warp/comp programs can be compiled ahead of time and committed later
//                         (pairs with KHR_parallel_shader_compile → no hitch at transition time)
//  3. program leak fix  – old programs are deleted when replaced
//  4. prepare/commit    – Visualizer.preparePreset() / commitPreset()
//  5. frameHook         – callback after per-frame equations (beat modifiers)
//  6. fixedFps          – exact frame clock for offline video export
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'node_modules/butterchurn/dist/butterchurn.js');
const dst = path.join(root, 'src/vendor/butterchurn.js');
let code = fs.readFileSync(src, 'utf8');

function replaceOnce(haystack, needle, replacement, label) {
  const i = haystack.indexOf(needle);
  if (i < 0) throw new Error(`patch "${label}": anchor not found`);
  if (haystack.indexOf(needle, i + needle.length) >= 0 && !label.endsWith('*')) {
    throw new Error(`patch "${label}": anchor not unique`);
  }
  return haystack.slice(0, i) + replacement + haystack.slice(i + needle.length);
}

function patchClass(className, fn) {
  const start = code.indexOf(`class ${className} {`);
  if (start < 0) throw new Error(`class ${className} not found`);
  const next = code.indexOf('\nclass ', start + 10);
  const end = next < 0 ? code.length : next;
  const block = code.slice(start, end);
  code = code.slice(0, start) + fn(block) + code.slice(end);
}

// ---------- 1. direct canvas ----------
patchClass('Visualizer', (b) => {
  b = replaceOnce(
    b,
    'if (window.OffscreenCanvas) {',
    `if (opts.directCanvas) {
      this.internalCanvas = canvas;
      canvas.width = vizWidth;
      canvas.height = vizHeight;
    } else if (window.OffscreenCanvas) {`,
    'directCanvas'
  );
  b = replaceOnce(
    b,
    'premultipliedAlpha: false,\n    });',
    `premultipliedAlpha: false,
      preserveDrawingBuffer: !!opts.preserveDrawingBuffer,
      powerPreference: "high-performance",
      desynchronized: !!opts.desynchronized,
    });
    this.parallelCompile = this.gl.getExtension("KHR_parallel_shader_compile");`,
    'ctx options'
  );
  b = replaceOnce(
    b,
    "this.outputGl = canvas.getContext('2d', { willReadFrequently: false });\n\n    this.baseValsDefaults",
    "this.outputGl = opts.directCanvas ? null : canvas.getContext('2d', { willReadFrequently: false });\n\n    this.baseValsDefaults",
    'outputGl'
  );
  // ---------- 4. prepare / commit ----------
  b = replaceOnce(b, 'async loadPreset(presetMap, blendTime = 0) {', 'async loadPreset(presetMap, blendTime = 0, prepareOnly = false) {', 'loadPreset sig');
  b = replaceOnce(b, 'await this.loadWASMPreset(preset, blendTime);', 'return await this.loadWASMPreset(preset, blendTime, prepareOnly);', 'loadPreset wasm');
  b = replaceOnce(b, 'this.loadJSPreset(preset, blendTime);\n      } else {', 'return this.loadJSPreset(preset, blendTime, prepareOnly);\n      } else {', 'loadPreset js');
  b = replaceOnce(b, 'async loadWASMPreset(preset, blendTime) {', 'async loadWASMPreset(preset, blendTime, prepareOnly = false) {', 'wasm sig');
  b = replaceOnce(b, 'loadJSPreset(preset, blendTime) {', 'loadJSPreset(preset, blendTime, prepareOnly = false) {', 'js sig');
  // both loaders end with this line; patch both occurrences
  const finalLine = '    this.renderer.loadPreset(preset, blendTime);\n  }';
  const finalRepl = `    if (prepareOnly) {
      this.renderer.prepareShaders(preset);
      return preset;
    }
    this.renderer.loadPreset(preset, blendTime);
    return preset;
  }`;
  let count = 0;
  while (b.includes(finalLine)) { b = b.replace(finalLine, finalRepl); count++; }
  if (count !== 2) throw new Error('expected 2 loader tails, got ' + count);
  b = replaceOnce(
    b,
    '  loadExtraImages(imageData) {',
    `  preparePreset(presetMap) {
    return this.loadPreset(presetMap, 0, true);
  }

  /** true when the prepared preset's GPU programs have finished compiling */
  isPresetReady(prepared) {
    const ext = this.parallelCompile;
    if (!ext || !prepared) return true;
    const progs = [prepared.__pendingWarp, prepared.__pendingComp].filter(Boolean);
    return progs.every((p) => this.gl.getProgramParameter(p.program, ext.COMPLETION_STATUS_KHR));
  }

  commitPreset(prepared, blendTime = 0) {
    this.renderer.loadPreset(prepared, blendTime);
  }

  discardPreset(prepared) {
    this.renderer.discardShaders(prepared);
  }

  loadExtraImages(imageData) {`,
    'visualizer methods'
  );
  return b;
});

// ---------- 2/3. deferred shaders + leak fix (Warp & Comp) ----------
for (const cls of ['WarpShader', 'CompShader']) {
  patchClass(cls, (b) => {
    b = replaceOnce(
      b,
      'createShader(shaderText = "") {',
      `createShader(shaderText = "", deferred = false) {
    const __prevProgram = this.shaderProgram;
    const __prevUserTextures = this.userTextures;`,
      cls + ' sig'
    );
    b = replaceOnce(
      b,
      'this.gl.linkProgram(this.shaderProgram);\n',
      `this.gl.linkProgram(this.shaderProgram);
    this.gl.deleteShader(vertShader);
    this.gl.deleteShader(fragShader);

    if (deferred) {
      const pending = {
        program: this.shaderProgram,
        userTextures: this.userTextures,
        text: shaderText,
      };
      this.shaderProgram = __prevProgram;
      this.userTextures = __prevUserTextures;
      return pending;
    }
    this.__locate(__prevProgram);
    return null;
  }

  commitShader(pending) {
    const prev = this.shaderProgram;
    this.shaderProgram = pending.program;
    this.userTextures = pending.userTextures;
    this.__locate(prev);
  }

  __locate(prevProgram) {
    if (prevProgram && prevProgram !== this.shaderProgram) {
      this.gl.deleteProgram(prevProgram);
    }
`,
      cls + ' link'
    );
    return b;
  });
}

// ---------- Renderer: commit prepared shaders, frame hook, fixed fps ----------
patchClass('Renderer', (b) => {
  b = replaceOnce(
    b,
    '    this.warpShader.updateShader(warpText);\n    this.compShader.updateShader(compText);',
    `    const pw = preset.__pendingWarp;
    const pc = preset.__pendingComp;
    preset.__pendingWarp = null;
    preset.__pendingComp = null;
    if (pw && pw.text === warpText) {
      this.warpShader.commitShader(pw);
    } else {
      if (pw) this.gl.deleteProgram(pw.program);
      this.warpShader.updateShader(warpText);
    }
    if (pc && pc.text === compText) {
      this.compShader.commitShader(pc);
    } else {
      if (pc) this.gl.deleteProgram(pc.program);
      this.compShader.updateShader(compText);
    }`,
    'renderer commit'
  );
  b = replaceOnce(
    b,
    '  loadExtraImages(imageData) {',
    `  prepareShaders(preset) {
    preset.__pendingWarp = this.warpShader.createShader(preset.warp.trim(), true);
    preset.__pendingComp = this.compShader.createShader(preset.comp.trim(), true);
  }

  discardShaders(preset) {
    if (!preset) return;
    for (const k of ["__pendingWarp", "__pendingComp"]) {
      if (preset[k]) {
        this.gl.deleteProgram(preset[k].program);
        preset[k] = null;
      }
    }
  }

  loadExtraImages(imageData) {`,
    'renderer prepare'
  );
  b = replaceOnce(
    b,
    'const mdVSFrame = this.presetEquationRunner.runFrameEquations(globalVars);',
    `const mdVSFrame = this.presetEquationRunner.runFrameEquations(globalVars);
    if (this.frameHook) this.frameHook(mdVSFrame, false);`,
    'frame hook'
  );
  b = replaceOnce(
    b,
    `this.prevMDVSFrame = this.prevPresetEquationRunner.runFrameEquations(
        prevGlobalVars
      );`,
    `this.prevMDVSFrame = this.prevPresetEquationRunner.runFrameEquations(
        prevGlobalVars
      );
      if (this.frameHook) this.frameHook(this.prevMDVSFrame, true);`,
    'frame hook prev'
  );
  b = replaceOnce(
    b,
    '  calcTimeAndFPS(elapsedTime) {',
    `  calcTimeAndFPS(elapsedTime) {
    if (this.fixedFps) {
      this.fps = this.fixedFps;
      this.time += 1.0 / this.fixedFps;
      if (this.blending) {
        this.blendProgress = (this.time - this.blendStartTime) / this.blendDuration;
        if (this.blendProgress > 1.0) this.blending = false;
      }
      return;
    }`,
    'fixed fps'
  );
  return b;
});

fs.mkdirSync(path.dirname(dst), { recursive: true });
fs.writeFileSync(
  dst,
  '// @ts-nocheck\n/* Butterchurn 3.0.0-beta (MIT, Jordan Berg) — patched for Pulsedrop by scripts/patch-butterchurn.mjs */\n' + code
);
console.log('patched →', path.relative(root, dst), (code.length / 1024).toFixed(0) + ' KB');
