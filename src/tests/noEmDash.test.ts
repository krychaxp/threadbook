import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// Pilnuje, żeby w tekstach widocznych dla użytkownika nie było em dashy.
// Komentarze, testy i dokumentacja są pomijane.
// Celowe użycie (np. w regexie parsera) oznacz w tej samej linii lub wyżej: allow-em-dash
const CHECKED =
  /\.(?:[cm]?[jt]sx?|json|html|css|txt|xml|svg|webmanifest|sql|py|sh|ps1|mdx?)$/;
const SKIPPED =
  /(?:^|\/)(?:docs|tests?|__tests__|__mocks__|__screenshots__|e2e|migrations|skills|\.[^/]+)\/|\.(?:test|spec)\.|\.min\.|-lock\./;
const DOC_FILE =
  /(?:^|\/)(?:AGENTS|CLAUDE|README|CONTRIBUTING|SECURITY|CODE_OF_CONDUCT|THIRD_PARTY_NOTICES)[^/]*\.md$/;
const CONTENT_DIR = /(?:^|\/)(?:public|content|src|messages)\//;
const EM_DASH = /\u2014|&mdash;|&#8212;|&#x2014;|\\u2014/i;

// Grupa 1 to string (zostaje bez zmian), grupa 2 to znak przed komentarzem.
function commentPattern(file: string): RegExp | null {
  if (/\.(?:html|svg|xml|mdx?)$/.test(file)) return /()()<!--[\s\S]*?-->/g;
  if (file.endsWith('.sql'))
    return /('[^']*'|"[^"]*")|()(?:--.*$|\/\*[\s\S]*?\*\/)/gm;
  if (/\.(?:py|sh|ps1)$/.test(file))
    return /("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(^|\s)#.*$/gm;
  if (/\.(?:json|txt|webmanifest)$/.test(file)) return null;
  // Cudzysłów po literze to apostrof w tekście, nie początek stringa.
  return /((?<!\w)(?:"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|`(?:\\.|[^`\\])*`|(?:[=(,:!&|?[{};]|\breturn)\s*\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/)|(^|[\s{}()[\],;])(?:\/\*[\s\S]*?\*\/|\/\/.*$)/gm;
}

// Komentarze zamieniamy na spacje, żeby nie przesunąć numerów linii.
function maskComments(file: string, source: string): string {
  const pattern = commentPattern(file);
  if (!pattern) return source;
  return source.replace(
    pattern,
    (match: string, text: string | undefined, prefix: string | undefined) => {
      if (text) return match;
      const kept = prefix ?? '';
      return kept + match.slice(kept.length).replace(/[^\n]/g, ' ');
    }
  );
}

function git(args: string[]) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

function findEmDashes() {
  const root = git(['rev-parse', '--show-toplevel']).trim();
  const files = git([
    '-C',
    root,
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
  ]).split('\0');

  return files.flatMap((file) => {
    if (!CHECKED.test(file) || SKIPPED.test(file)) return [];
    const isDoc = DOC_FILE.test(file) || !CONTENT_DIR.test(file);
    if (/\.mdx?$/.test(file) && isDoc) return [];
    const path = `${root}/${file}`;
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return [];
    const source = readFileSync(path, 'utf8');
    if (!EM_DASH.test(source)) return [];

    const visible = maskComments(file, source);
    const lines = source.split('\n');

    return visible
      .split('\n')
      .flatMap((line, index) =>
        EM_DASH.test(line) &&
        ![lines[index - 1], lines[index]].some((l) =>
          l?.includes('allow-em-dash')
        )
          ? [`${file}:${index + 1}: ${line.trim()}`]
          : []
      );
  });
}

it('brak em dashy w tekstach widocznych dla użytkownika', () => {
  expect(findEmDashes()).toEqual([]);
});

it.each([
  ['b.ts', 'f(/`/);', ' // \u2014 `x`'],
  ['a.ts', 'const a = "x // \u2014";', ' // \u2014'],
  ['a.sql', "select 'x -- \u2014';", ' -- \u2014'],
  ['a.sh', 'echo "x # \u2014"', ' # \u2014'],
])('maskuje komentarz, ale nie string w %s', (file, code, comment) => {
  expect(maskComments(file, code + comment)).toBe(
    code + ' '.repeat(comment.length)
  );
});
