import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const SRC = join(ROOT, 'src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

function imports(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/(?:import|export)[^'"]*from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]!);
}

function resolvedImports(file: string): string[] {
  return imports(file)
    .filter((s) => s.startsWith('.'))
    .map((s) => relative(SRC, resolve(file, '..', s)));
}

describe('dependency boundaries', () => {
  it('shared core imports nothing outside core', () => {
    for (const f of files(join(SRC, 'core'))) {
      for (const target of resolvedImports(f)) {
        expect(target.startsWith('core'), `${relative(ROOT, f)} imports ${target}`).toBe(true);
      }
      expect(imports(f).filter((s) => !s.startsWith('.')), `${relative(ROOT, f)} has external imports`).toEqual([]);
    }
  });

  it('shared core does not touch DOM, canvas, audio or network APIs', () => {
    const banned = /\b(document|window|HTMLElement|CanvasRenderingContext2D|AudioContext|navigator|fetch|XMLHttpRequest|WebSocket|localStorage)\b/;
    for (const f of files(join(SRC, 'core'))) {
      // Strip comments and plain string literals: content text (e.g. "out of a window") isn't code.
      const code = readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
        .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");
      expect(banned.test(code), `${relative(ROOT, f)} uses a host API`).toBe(false);
    }
  });

  it('shared communication does not depend on any character or host', () => {
    for (const f of files(join(SRC, 'communication'))) {
      for (const target of resolvedImports(f)) {
        expect(/^(characters|hosts|laboratory|habitat)/.test(target), `${relative(ROOT, f)} imports ${target}`).toBe(false);
      }
    }
  });

  it('shared perception is host- and character-independent', () => {
    const banned = /\b(document|window|navigator|AudioContext|AnalyserNode|MediaStream|fetch|XMLHttpRequest|WebSocket|localStorage)\b/;
    for (const f of files(join(SRC, 'perception'))) {
      for (const target of resolvedImports(f)) {
        expect(/^(characters|hosts|laboratory|habitat|app)/.test(target), `${relative(ROOT, f)} imports ${target}`).toBe(false);
      }
      // Strip comments and plain string literals: content text (e.g. "out of a window") isn't code.
      const code = readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
        .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");
      expect(banned.test(code), `${relative(ROOT, f)} uses a host API`).toBe(false);
    }
  });

  it('shared cognition is host- and character-independent', () => {
    const banned = /\b(document|window|navigator|fetch|XMLHttpRequest|WebSocket|localStorage|eval|Function)\b/;
    for (const f of [...files(join(SRC, 'cognition')), ...files(join(SRC, 'knowledge')), ...files(join(SRC, 'creative')), ...files(join(SRC, 'culture')), ...files(join(SRC, 'capabilities')), ...files(join(SRC, 'familiarity'))]) {
      for (const target of resolvedImports(f)) {
        expect(/^(characters|hosts|laboratory|habitat|app)/.test(target), `${relative(ROOT, f)} imports ${target}`).toBe(false);
      }
      // Strip comments and plain string literals: content text (e.g. "out of a window") isn't code.
      const code = readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
        .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");
      expect(banned.test(code), `${relative(ROOT, f)} uses a host API`).toBe(false);
    }
  });

  it('shared play and travel logic is host- and character-independent', () => {
    const banned = /\b(document|window|navigator|fetch|XMLHttpRequest|WebSocket|localStorage|Date\.now|performance\.now)\b/;
    for (const f of [...files(join(SRC, 'play')), ...files(join(SRC, 'travel'))]) {
      for (const target of resolvedImports(f)) {
        expect(/^(characters|hosts|laboratory|habitat|app)/.test(target), `${relative(ROOT, f)} imports ${target}`).toBe(false);
      }
      const code = readFileSync(f, 'utf8')
        .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
        .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, "''");
      expect(banned.test(code), `${relative(ROOT, f)} uses a host API or an unseeded clock`).toBe(false);
    }
  });

  it('the laboratory is character-independent (wired by the composition root)', () => {
    for (const f of files(join(SRC, 'laboratory'))) {
      for (const target of resolvedImports(f)) {
        expect(target.startsWith('characters'), `${relative(ROOT, f)} imports ${target}`).toBe(false);
      }
    }
  });

  it("Mote's body and performances are headless (no DOM), so they run in tests", () => {
    const dir = join(SRC, 'characters', 'mote');
    for (const f of files(dir).filter((f) => !f.endsWith('render-canvas.ts'))) {
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect(/\b(document|window|CanvasRenderingContext2D)\b/.test(code), relative(ROOT, f)).toBe(false);
    }
  });
});
