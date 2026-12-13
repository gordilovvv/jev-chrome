import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { Input } from '#Adapters/Input/Input.js';
import { Mouse, type Point } from '#Human/Mouse.js';
import { Typing } from '#Human/Typing.js';
import { sleep } from '#Lib/Sleep.js';
import { Paths } from '#Paths.js';

const replySchema = z.looseObject({ error: z.string().optional() });
const pointSchema = z.object({ x: z.number(), y: z.number() });

/** Системные события macOS: курсор настоящий, окно Chrome должно быть сверху. */
export class MacInput implements Input {
    private static readonly BINARY = join(Paths.CACHE, 'mac-input');
    private static readonly SCROLL_PIXELS = 400;

    private readonly replies: ((line: string) => void)[] = [];

    private constructor(
        private readonly helper: ChildProcessWithoutNullStreams,
        private readonly origin: () => Promise<Point>,
    ) {
        createInterface({ input: helper.stdout }).on('line', (line) => {
            this.replies.shift()?.(line);
        });
    }

    /** origin — левый верхний угол страницы на экране: элементы приходят в координатах окна. */
    static async start(origin: () => Promise<Point>): Promise<MacInput> {
        await MacInput.build();
        return new MacInput(spawn(MacInput.BINARY), origin);
    }

    async hover(target: Point): Promise<void> {
        await this.moveTo(await this.onScreen(target));
    }

    async click(target: Point): Promise<void> {
        const point = await this.onScreen(target);
        await this.moveTo(point);
        await this.send({ op: 'down', ...point });
        await sleep(Mouse.holdMs());
        await this.send({ op: 'up', ...point });
    }

    async type(text: string): Promise<void> {
        for (const { char, delayMs } of Typing.keystrokes(text)) {
            await this.send({ op: 'char', text: char });
            await sleep(delayMs);
        }
    }

    async pressEnter(): Promise<void> {
        await this.send({ op: 'enter' });
    }

    async scroll(at: Point, up = false): Promise<void> {
        await this.moveTo(await this.onScreen(at));
        const pixels = up ? MacInput.SCROLL_PIXELS : -MacInput.SCROLL_PIXELS;
        await this.send({ op: 'wheel', pixels });
    }

    close(): void {
        this.helper.stdin.end();
    }

    private async moveTo(point: Point): Promise<void> {
        const from = pointSchema.parse(await this.send({ op: 'position' }));
        if (Math.hypot(point.x - from.x, point.y - from.y) < 1) {
            return;
        }
        for (const { x, y, delayMs } of Mouse.path(from, point)) {
            await this.send({ op: 'move', x, y });
            await sleep(delayMs);
        }
    }

    private async onScreen({ x, y }: Point): Promise<Point> {
        const origin = await this.origin();
        return { x: origin.x + x, y: origin.y + y };
    }

    private async send(command: Record<string, unknown>): Promise<unknown> {
        const line = await new Promise<string>((resolve) => {
            this.replies.push(resolve);
            this.helper.stdin.write(`${JSON.stringify(command)}\n`);
        });
        const reply = replySchema.parse(JSON.parse(line));
        if (reply.error) {
            throw new Error(`MacInput: ${reply.error}`);
        }
        return reply;
    }

    private static async build(): Promise<void> {
        const source = Paths.SWIFT;
        if (!source) {
            throw new Error('MacInputHelper.swift not found');
        }
        const fresh =
            existsSync(MacInput.BINARY) &&
            statSync(MacInput.BINARY).mtimeMs > statSync(source).mtimeMs;
        if (fresh) {
            return;
        }
        mkdirSync(dirname(MacInput.BINARY), { recursive: true });
        await promisify(execFile)('swiftc', ['-O', source, '-o', MacInput.BINARY]);
    }
}
