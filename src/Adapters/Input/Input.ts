import type { Point } from '#Human/Mouse.js';

export interface Input {
    hover(target: Point): Promise<void>;
    click(target: Point): Promise<void>;
    type(text: string): Promise<void>;
    pressEnter(): Promise<void>;
    /** Колесо на экран вниз; up — вверх. */
    scroll(at: Point, up?: boolean): Promise<void>;
}
