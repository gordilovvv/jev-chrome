import type { TaskModel } from '#Adapters/Model.js';
import type { Driver } from '#Browser/Driver.js';

/** Чтение страницы по запросу: что относится к делу, выбирает модель, код только режет по бюджету. */
export class Reader {
    private static readonly NO = 0.3;
    // Строки намного слабее лучшей — уже не ответ, а добивка бюджета.
    private static readonly SHARE = 0.1;

    static async find(
        driver: Driver,
        model: TaskModel,
        query: string,
        chars: number,
    ): Promise<string> {
        const lines = (await driver.pageLines()).filter((line) => line.trim());
        if (lines.length === 0) {
            return 'page has no text';
        }
        const found = await model.findLines(query, lines);
        if (found.exists <= Reader.NO) {
            return 'not on the page';
        }
        const picked: number[] = [];
        let left = chars;
        const floor = (found.lines[0]?.p ?? 0) * Reader.SHARE;
        for (const { index, p } of found.lines) {
            const line = lines[index] ?? '';
            if (line.length > left || p < floor) {
                break;
            }
            picked.push(index);
            left -= line.length;
        }
        // Ответ-список модель отдаёт одной строкой: остаток бюджета занимают строки следом за лучшей.
        const [best] = found.lines;
        const after = picked.length > 0 && best ? best.index + 1 : lines.length;
        for (let index = after; index < lines.length; index++) {
            const line = lines[index] ?? '';
            if (line.length > left) {
                break;
            }
            if (!picked.includes(index)) {
                picked.push(index);
                left -= line.length;
            }
        }
        // Лучшая строка длиннее бюджета — отдаём её начало, а не пустой ответ.
        const text =
            picked.length === 0 && best
                ? (lines[best.index] ?? '').slice(0, chars)
                : picked
                      .sort((a, b) => a - b)
                      .map((index) => lines[index])
                      .join('\n');
        return found.searched < lines.length
            ? `${text}\n(searched the first ${found.searched} of ${lines.length} lines)`
            : text;
    }
}
