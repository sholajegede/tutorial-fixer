import { AppError } from './errors';

const FIREWORKS_URL = 'https://api.fireworks.ai/inference/v1/chat/completions';
const MODEL = 'auto';

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

export interface CompletionResult {
  content: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
}

export interface FireworksOptions {
  timeoutMs?: number;
}

export class FireworksModel {
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(apiKey: string, opts: FireworksOptions = {}) {
    this.apiKey = apiKey;
    this.timeoutMs = opts.timeoutMs ?? 120_000;
  }

  // One tiny call so the user can see which model answers before any repair work.
  async testCall(): Promise<string> {
    const r = await this.complete([
      { role: 'user', content: 'Reply with the single word: OK' },
    ]);
    const model = r.model;
    if (!model) throw new AppError('model-error', 'Fireworks test call returned no model id.');
    return model;
  }

  async complete(messages: ChatMessage[]): Promise<CompletionResult> {
    let res: Response;
    try {
      res = await fetch(FIREWORKS_URL, {
        method: 'POST',
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ model: MODEL, messages, temperature: 0 }),
      });
    } catch (e) {
      throw new AppError('model-error', `Fireworks request failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new AppError('model-error', `Fireworks returned HTTP ${res.status}${body ? `: ${body.slice(0, 300)}` : ''}`);
    }
    const json = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      throw new AppError('model-error', 'Fireworks returned no message content.');
    }
    return {
      content,
      model: json.model ?? '',
      promptTokens: json.usage?.prompt_tokens ?? 0,
      completionTokens: json.usage?.completion_tokens ?? 0,
    };
  }
}
