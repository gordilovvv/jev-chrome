import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { Paths } from '#Paths.js';

const lessonSchema = z.object({
    id: z.string(),
    /** Хост сайта или '*' — для любого. */
    scope: z.string(),
    /** Наблюдение на английском, одним предложением: его читает модель, а не код. */
    text: z.string(),
    /** Из какого эпизода выведено. */
    source: z.string(),
    status: z.enum(['proposed', 'active', 'retired']),
    /** Сколько раз показано модели и сколько из этих задач завершились без вопросов. */
    shown: z.number(),
    clean: z.number(),
});

const episodeSchema = z.object({
    id: z.string(),
    at: z.number(),
    host: z.string(),
    task: z.string(),
    /** Ключи значений без самих значений: в журнал не попадают личные данные. */
    keys: z.array(z.string()),
    steps: z.array(z.string()),
    /** Каждый вопрос сервера и ответ большой модели — это место, где модель шага ошиблась. */
    turns: z.array(z.object({ asked: z.string(), answered: z.string() })),
    outcome: z.string(),
});

export type Lesson = z.infer<typeof lessonSchema>;
export type Episode = z.infer<typeof episodeSchema>;

/**
 * Накопление опыта. Не подключено: ни один модуль это пока не вызывает.
 * Опыт хранится как данные для модели, а не как ветки в коде. Схема — в docs/Lessons.md.
 */
export class Lessons {
    private static readonly LESSONS = join(Paths.KNOWLEDGE, 'lessons.jsonl');
    private static readonly EPISODES = join(Paths.KNOWLEDGE, 'episodes.jsonl');

    /** Действующие уроки для сайта: их кладут в состояние запроса к модели. */
    static for(host: string): string[] {
        return Lessons.read(Lessons.LESSONS, lessonSchema)
            .filter(({ scope, status }) => status === 'active' && (scope === '*' || scope === host))
            .map(({ text }) => text);
    }

    static record(episode: Episode): void {
        Lessons.append(Lessons.EPISODES, episodeSchema.parse(episode));
    }

    static episodes(): Episode[] {
        return Lessons.read(Lessons.EPISODES, episodeSchema);
    }

    /** Урок сначала только предложен: действующим он становится после проверки на записанных кадрах. */
    static propose(lesson: Omit<Lesson, 'status' | 'shown' | 'clean'>): void {
        Lessons.append(
            Lessons.LESSONS,
            lessonSchema.parse({ ...lesson, status: 'proposed', shown: 0, clean: 0 }),
        );
    }

    private static read<T>(file: string, schema: z.ZodType<T>): T[] {
        if (!existsSync(file)) {
            return [];
        }
        return readFileSync(file, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => schema.parse(JSON.parse(line)));
    }

    private static append(file: string, row: unknown): void {
        mkdirSync(Paths.KNOWLEDGE, { recursive: true });
        appendFileSync(file, `${JSON.stringify(row)}\n`);
    }
}
