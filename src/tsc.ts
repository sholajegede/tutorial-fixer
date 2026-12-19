export interface TscError {
  file: string;
  line: number;
  col: number;
  code: string;
  message: string;
}

export function parseTscErrors(output: string): TscError[] {
  const errors: TscError[] = [];
  for (const line of output.split('\n')) {
    const m = /^(.+?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.*)$/.exec(line);
    if (m) {
      errors.push({ file: m[1]!, line: Number(m[2]), col: Number(m[3]), code: m[4]!, message: m[5]! });
      continue;
    }
    const m2 = /^error\s+(TS\d+):\s*(.*)$/.exec(line.trim());
    if (m2) errors.push({ file: '', line: 0, col: 0, code: m2[1]!, message: m2[2]! });
  }
  return errors;
}
