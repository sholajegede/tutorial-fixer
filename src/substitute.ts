import type { CodeBlock } from './extract';
import { extractCodeBlocks } from './extract';

export interface SubstituteResult {
  markdown: string;
  ok: boolean;
  reason: string | null;
}

// Replace one block's code in the article markdown, leaving every other byte
// identical. The new code must not contain fence markers, or the article's
// block structure would change.
export function substituteBlock(markdown: string, blockIndex: number, newCode: string): SubstituteResult {
  if (/^\s*(```|~~~)/m.test(newCode)) {
    return { markdown, ok: false, reason: 'the fixed block contains a code fence marker' };
  }
  const { blocks } = extractCodeBlocks(markdown);
  const block = blocks.find((b) => b.index === blockIndex);
  if (!block) {
    return { markdown, ok: false, reason: `block #${blockIndex + 1} not found` };
  }
  const openingEnd = markdown.indexOf('\n', block.start);
  const openingLine = markdown.slice(block.start, openingEnd);
  const closingStart = markdown.lastIndexOf('\n', block.end - 2) + 1;
  const closingLine = markdown.slice(closingStart, Math.min(block.end, markdown.length)).trimEnd();
  const indent = /^[ \t]*/.exec(openingLine)?.[0] ?? '';
  const indentedCode = indent ? newCode.split('\n').map((l) => (l.length > 0 ? indent + l : l)).join('\n') : newCode;
  const hadTrailingNewline = markdown.slice(0, Math.min(block.end, markdown.length)).endsWith('\n');
  const tail = hadTrailingNewline ? '\n' : '';
  const replaced =
    `${markdown.slice(0, block.start)}${openingLine}\n${indentedCode}\n${closingLine}${tail}` +
    markdown.slice(Math.min(block.end, markdown.length));
  const after = extractCodeBlocks(replaced);
  if (after.blocks.length !== blocks.length) {
    return { markdown, ok: false, reason: 'substitution changed the number of code blocks' };
  }
  return { markdown: replaced, ok: true, reason: null };
}
