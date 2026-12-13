export interface Point {
    x: number;
    y: number;
}

export interface MouseMove extends Point {
    delayMs: number;
}

export class Mouse {
    private static readonly MIN_POINTS = 6;
    private static readonly MAX_POINTS = 24;
    private static readonly PIXELS_PER_POINT = 40;
    private static readonly CURVE = 0.2;
    private static readonly MIN_DELAY_MS = 4;
    private static readonly MAX_DELAY_MS = 16;
    private static readonly CLICK_HOLD_MIN_MS = 40;
    private static readonly CLICK_HOLD_MAX_MS = 110;

    static path(from: Point, to: Point, random: () => number = Math.random): MouseMove[] {
        const distance = Math.hypot(to.x - from.x, to.y - from.y);
        const count = Math.min(
            Mouse.MAX_POINTS,
            Math.max(Mouse.MIN_POINTS, Math.round(distance / Mouse.PIXELS_PER_POINT)),
        );
        const bend = (random() - 0.5) * 2 * distance * Mouse.CURVE;
        const control = {
            x: (from.x + to.x) / 2 - ((to.y - from.y) / (distance || 1)) * bend,
            y: (from.y + to.y) / 2 + ((to.x - from.x) / (distance || 1)) * bend,
        };

        return Array.from({ length: count }, (_, index) => {
            const linear = (index + 1) / count;
            const t = linear * linear * (3 - 2 * linear);
            const rest = 1 - t;
            return {
                x: rest * rest * from.x + 2 * rest * t * control.x + t * t * to.x,
                y: rest * rest * from.y + 2 * rest * t * control.y + t * t * to.y,
                delayMs: Mouse.MIN_DELAY_MS + random() * (Mouse.MAX_DELAY_MS - Mouse.MIN_DELAY_MS),
            };
        });
    }

    static holdMs(random: () => number = Math.random): number {
        return (
            Mouse.CLICK_HOLD_MIN_MS + random() * (Mouse.CLICK_HOLD_MAX_MS - Mouse.CLICK_HOLD_MIN_MS)
        );
    }
}
