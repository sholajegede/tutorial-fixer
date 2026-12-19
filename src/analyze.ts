import { extractCodeBlocks, type CodeBlock } from './extract';
import { resolveBlockPath, type PathSource } from './paths';
import { collectPackages, extractImports, hasInstallCommand, type PkgRef, type ImportInfo } from './packages';

export const CODE_LANGS = ['js', 'ts', 'jsx', 'tsx'] as const;

export interface PlacedFile {
  block: CodeBlock;
  path: string;
  source: PathSource;
}

export interface Analysis {
  blocks: CodeBlock[];
  unsupportedCount: number;
  placed: PlacedFile[];
  unplacedCode: CodeBlock[];
  unplacedOther: CodeBlock[];
  codeBlockTotal: number;
  hasInstallCommand: boolean;
  pkgRefs: Map<string, PkgRef>;
  importsByBlockIndex: Map<number, ImportInfo[]>;
}

export function isCodeBlock(b: CodeBlock): boolean {
  return (CODE_LANGS as readonly string[]).includes(b.lang);
}

export function analyzeArticle(bodyMarkdown: string): Analysis {
  const { blocks, unsupportedCount } = extractCodeBlocks(bodyMarkdown);
  const placed: PlacedFile[] = [];
  const unplacedCode: CodeBlock[] = [];
  const unplacedOther: CodeBlock[] = [];
  for (const b of blocks) {
    const r = resolveBlockPath(b, bodyMarkdown);
    if (r.path) placed.push({ block: b, path: r.path, source: r.source! });
    else if (isCodeBlock(b)) unplacedCode.push(b);
    else unplacedOther.push(b);
  }
  const importsByBlockIndex = new Map<number, ImportInfo[]>();
  for (const b of blocks) {
    if (isCodeBlock(b)) importsByBlockIndex.set(b.index, extractImports(b.code));
  }
  return {
    blocks,
    unsupportedCount,
    placed,
    unplacedCode,
    unplacedOther,
    codeBlockTotal: blocks.filter(isCodeBlock).length,
    hasInstallCommand: blocks.some((b) => b.lang === 'shell' && hasInstallCommand(b.code)),
    pkgRefs: collectPackages(blocks),
    importsByBlockIndex,
  };
}
