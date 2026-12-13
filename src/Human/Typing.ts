export interface Keystroke {
    char: string;
    delayMs: number;
}

export class Typing {
    private static readonly MIN_DELAY_MS = 40;
    private static readonly MAX_DELAY_MS = 120;
    private static readonly WORD_PAUSE_MS = 80;

    static keystrokes(text: string, random: () => number = Math.random): Keystroke[] {
        return Array.from(text, (char) => ({
            char,
            delayMs:
                Typing.MIN_DELAY_MS +
                random() * (Typing.MAX_DELAY_MS - Typing.MIN_DELAY_MS) +
                (char === ' ' ? Typing.WORD_PAUSE_MS : 0),
        }));
    }
}
