import { z } from 'zod';
import { environment } from '#environment.js';

export interface JevRequest {
    model: string;
    state: unknown;
    questions: Record<string, unknown>;
}

export interface JevReply {
    answers: Record<string, unknown>;
    tokens: number;
    ms: number;
}

const responseSchema = z.looseObject({
    answers: z.record(z.string(), z.unknown()),
    usage: z.looseObject({ input_tokens: z.number() }),
});

export class JevClient {
    private static readonly ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
    private static readonly TIMEOUT_MS = 15_000;

    // Обрезка текста может разрезать эмодзи пополам: половинку API не принимает.
    // JSON записывает такую половинку как \\udXXX — заменяем её знаком замены.
    private static body(request: JevRequest): string {
        return JSON.stringify(request).replace(
            /(\\\\)|\\ud[89a-f][0-9a-f]{2}/g,
            (_, escaped) => escaped ?? '\\ufffd',
        );
    }

    static async ask(request: JevRequest): Promise<JevReply> {
        const startedAt = performance.now();
        const response = await fetch(JevClient.ENDPOINT, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${environment().TYPESAFE_API_KEY}`,
                'Content-Type': 'application/json',
            },
            body: JevClient.body(request),
            signal: AbortSignal.timeout(JevClient.TIMEOUT_MS),
        });
        const text = await response.text();
        const ms = performance.now() - startedAt;
        if (!response.ok) {
            throw new Error(`Jev request failed: ${response.status} ${text.slice(0, 300)}`);
        }
        const { answers, usage } = responseSchema.parse(JSON.parse(text));
        return { answers, tokens: usage.input_tokens, ms };
    }
}
