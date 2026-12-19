export type Lang = 'js' | 'ts' | 'jsx' | 'tsx' | 'json' | 'shell';

export interface CodeBlock {
  index: number;
  lang: Lang;
  fenceInfo: string;
  code: string;
  start: number;
  end: number;
  line: number;
}

export interface ExtractResult {
  blocks: CodeBlock[];
  unsupportedCount: number;
}

const LANG_ALIASES: Record<string, Lang> = {
  js: 'js',
  javascript: 'js',
  mjs: 'js',
  cjs: 'js',
  ts: 'ts',
  typescript: 'ts',
  jsx: 'jsx',
  tsx: 'tsx',
  json: 'json',
  sh: 'shell',
  shell: 'shell',
  bash: 'shell',
  zsh: 'shell',
  console: 'shell',
};

const OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

export function extractCodeBlocks(markdown: string): ExtractResult {
  const lines = markdown.split('\n');
  const blocks: CodeBlock[] = [];
  let unsupportedCount = 0;
  let offset = 0;
  let fence: { char: string; len: number; info: string; start: number; line: number; codeLines: string[] } | null = null;

  const pushBlock = (end: number) => {
    if (!fence) return;
    const infoToken = (fence.info.split(/\s+/)[0] ?? '').toLowerCase();
    const lang = LANG_ALIASES[infoToken];
    if (lang) {
      blocks.push({
        index: blocks.length,
        lang,
        fenceInfo: fence.info,
        code: fence.codeLines.join('\n'),
        start: fence.start,
        end,
        line: fence.line,
      });
    } else {
      unsupportedCount++;
    }
    fence = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lineStart = offset;
    offset += line.length + 1;

    if (!fence) {
      const m = OPEN_RE.exec(line);
      if (m) {
        fence = {
          char: m[1]![0]!,
          len: m[1]!.length,
          info: m[2]!.trim(),
          start: lineStart,
          line: i + 1,
          codeLines: [],
        };
      }
      continue;
    }

    const closeRe = new RegExp(`^ {0,3}${fence.char}{${fence.len},}[ \\t]*$`);
    if (closeRe.test(line)) {
      pushBlock(Math.min(offset, markdown.length));
    } else {
      fence.codeLines.push(line);
    }
  }

  if (fence) pushBlock(markdown.length);

  return { blocks, unsupportedCount };
}
