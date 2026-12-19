export interface DtsFile {
  path: string;
  content: string;
}

// Pull the declarations from a package's .d.ts files that mention the symbols
// named in the errors, with a little context, capped so prompts stay small.
export function relevantTypeExcerpts(files: DtsFile[], symbols: string[], limitChars = 12_000): string {
  const wanted = new Set(symbols.map((s) => s.trim()).filter((s) => s.length >= 3));
  const excerpts: string[] = [];
  let used = 0;
  for (const f of files) {
    const lines = f.content.split('\n');
    const taken = new Set<number>();
    for (let i = 0; i < lines.length; i++) {
      if (taken.has(i)) continue;
      const words = new Set(lines[i]!.split(/[^A-Za-z0-9_$]+/).filter(Boolean));
      let hit = false;
      for (const w of wanted) {
        if (words.has(w)) {
          hit = true;
          break;
        }
      }
      if (!hit) continue;
      const from = Math.max(0, i - 4);
      const to = Math.min(lines.length, i + 10);
      for (let j = from; j < to; j++) taken.add(j);
    }
    if (taken.size === 0) continue;
    const body: string[] = [];
    let last = -2;
    for (const i of [...taken].sort((a, b) => a - b)) {
      if (i > last + 1) body.push('    …');
      body.push(lines[i]!);
      last = i;
    }
    const text = `--- ${f.path} ---\n${body.join('\n')}`;
    if (used + text.length > limitChars) continue;
    excerpts.push(text);
    used += text.length;
  }
  return excerpts.join('\n\n');
}

// Symbols worth looking up: identifiers of length >= 3 mentioned in the errors.
export function symbolsFromErrors(errorTexts: string[]): string[] {
  const out = new Set<string>();
  for (const t of errorTexts) {
    for (const w of t.split(/[^A-Za-z0-9_$]+/)) {
      if (w.length >= 3 && !/^\d+$/.test(w)) out.add(w);
    }
  }
  return [...out];
}
