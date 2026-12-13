export class Pace {
    private static readonly MIN_GAP_MS = 120;
    private static readonly MAX_GAP_MS = 280;

    /** Пауза между двумя действиями: нажал, выдохнул, начал печатать. */
    static gapMs(random: () => number = Math.random): number {
        return Pace.MIN_GAP_MS + random() * (Pace.MAX_GAP_MS - Pace.MIN_GAP_MS);
    }
}
