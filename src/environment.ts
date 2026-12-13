import { z } from 'zod';

const environmentSchema = z.object({
    TYPESAFE_API_KEY: z.string().min(1),
});

/** Ключ нужен только запросам к Jev: без него сервер стартует, а open, look и wait работают. */
export const environment = () => environmentSchema.parse(process.env);

const tuningSchema = z.object({
    JEV_TEXT_CHARS: z.coerce.number().int().min(0).optional(),
    JEV_BEYOND: z.coerce.number().int().min(0).optional(),
});

/** Размер того, что модель видит на шаге: для замеров, без переменных действуют значения из кода. */
export const tuning = () => {
    const { JEV_TEXT_CHARS: textChars, JEV_BEYOND: beyond } = tuningSchema.parse(process.env);
    return {
        ...(textChars === undefined ? {} : { textChars }),
        ...(beyond === undefined ? {} : { beyond }),
    };
};
