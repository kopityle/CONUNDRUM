const { z } = require('zod');
const { firstGrapheme, isEmoji } = require('./emoji');

// Локальные Zod-проверки остаются строгими (regex/refine), но в OpenRouter
// отправляются отдельные JSON Schema только с типами и обязательными полями.
const lettersOnly = /^[\p{L}\s]+$/u;

const baseWordSchema = z.object({
    word: z.string().trim().min(1).regex(lettersOnly, 'word должен содержать только буквы и пробелы'),
    clue: z.string().trim().min(1)
});

/** Слово + подсказка: без цифр/спецсимволов, непустая подсказка, подсказка не содержит ответ. */
const wordSchema = baseWordSchema.refine(
    ({ word, clue }) => !clue.toLocaleLowerCase().includes(word.toLocaleLowerCase()),
    { message: 'clue не должен содержать само слово', path: ['clue'] }
);

const wordsSchema = z.array(baseWordSchema).min(1);

const textPartSchema = z.object({
    type: z.literal('text'),
    content: z.string().trim().min(1)
});

const imagePartSchema = z.object({
    type: z.literal('image'),
    description: z.string().trim().min(1),
    emoji: z.string().trim().min(1).refine(isEmoji, 'emoji должен содержать эмодзи'),
    subtract_start: z.number().int().min(0),
    subtract_end: z.number().int().min(0)
});

function normalizeWord(value) {
    return String(value || '')
        .trim()
        .toLocaleLowerCase('ru')
        .replace(/ё/g, 'е')
        .replace(/[^\p{L}]/gu, '');
}

function assembleRebus(parts) {
    return parts.map((part) => {
        if (part.type === 'text') return normalizeWord(part.content);
        const name = normalizeWord(part.description);
        const start = Math.max(0, part.subtract_start | 0);
        const end = Math.max(0, part.subtract_end | 0);
        const chars = Array.from(name);
        if (start + end >= chars.length) return '';
        return chars.slice(start, chars.length - end).join('');
    }).join('');
}

const rebusPartSchema = z.discriminatedUnion('type', [textPartSchema, imagePartSchema]);
const rebusSchema = z.object({
    word: z.string().trim().min(1),
    parts: z.array(rebusPartSchema)
        .min(2, 'ребус должен содержать минимум 2 части')
        .refine((parts) => {
            // Одна картинка, напрямую изображающая загаданное слово — это не ребус.
            if (parts.length !== 1) return true;
            const [part] = parts;
            return !(part.type === 'image');
        }, 'одна картинка не может быть целым ребусом')
}).superRefine((rebus, ctx) => {
    const imageParts = rebus.parts.filter((part) => part.type === 'image');
    const target = normalizeWord(rebus.word);
    if (!target) return;

    // Запрещаем "ответ картинкой": image-часть без вычитаний,
    // чьё описание совпадает с загаданным словом (АРБУЗ -> 🍉).
    const hasDirectImageAnswer = imageParts.some((part) => {
        const description = normalizeWord(part.description);
        return description
            && description === target
            && part.subtract_start === 0
            && part.subtract_end === 0;
    });

    if (hasDirectImageAnswer) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['parts'],
            message: 'эмодзи не должен напрямую изображать загаданное слово'
        });
    }

    // Настоящий ребус: части, прочитанные слева направо, дают целевое слово.
    const assembled = assembleRebus(rebus.parts);
    if (assembled && assembled !== target) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['parts'],
            message: `части ребуса не складываются в слово "${rebus.word}"`
        });
    }
});
const rebusesSchema = z.array(rebusSchema).min(1);

/**
 * JSON Schema для response_format OpenRouter.
 * Намеренно без pattern/minLength/refine: строгие проверки применяются локально
 * в validateWords/validateRebuses после получения ответа.
 */
const wordsJsonSchema = {
    type: 'array',
    items: {
        type: 'object',
        properties: {
            word: { type: 'string' },
            clue: { type: 'string' }
        },
        required: ['word', 'clue'],
        additionalProperties: false
    }
};

const rebusTextPartJsonSchema = {
    type: 'object',
    properties: {
        type: { type: 'string', enum: ['text'] },
        content: { type: 'string' }
    },
    required: ['type', 'content'],
    additionalProperties: false
};

const rebusImagePartJsonSchema = {
    type: 'object',
    properties: {
        type: { type: 'string', enum: ['image'] },
        description: { type: 'string' },
        emoji: { type: 'string' },
        subtract_start: { type: 'integer' },
        subtract_end: { type: 'integer' }
    },
    required: ['type', 'description', 'emoji', 'subtract_start', 'subtract_end'],
    additionalProperties: false
};

const rebusesJsonSchema = {
    type: 'array',
    items: {
        type: 'object',
        properties: {
            word: { type: 'string' },
            parts: {
                type: 'array',
                minItems: 2,
                items: { anyOf: [rebusTextPartJsonSchema, rebusImagePartJsonSchema] }
            }
        },
        required: ['word', 'parts'],
        additionalProperties: false
    }
};

function normalizeKeys(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const normalized = {};
    for (const [key, item] of Object.entries(value)) {
        const cleanKey = key.trim();
        normalized[cleanKey === 'clues' ? 'clue' : cleanKey] = item;
    }
    return normalized;
}

function toNonNegativeInt(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
}

/** Приводит ответ LLM к массиву валидных слов; битые элементы просто отбрасываются. */
function validateWords(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.reduce((valid, item) => {
        const parsed = wordSchema.safeParse(normalizeKeys(item));
        if (parsed.success) {
            valid.push(parsed.data);
        } else {
            console.warn('Отброшено невалидное слово от LLM:', item, parsed.error.issues);
        }
        return valid;
    }, []);
}

/** Нормализует части ребуса (в том числе fields по умолчанию) и оставляет только валидные. */
function validateRebuses(raw) {
    if (!Array.isArray(raw)) return [];

    return raw.reduce((valid, item) => {
        const normalizedRebus = normalizeKeys(item);
        if (!normalizedRebus) return valid;

        const parts = Array.isArray(normalizedRebus.parts)
            ? normalizedRebus.parts.map((part) => {
                const normalizedPart = normalizeKeys(part);
                if (!normalizedPart) return null;
                if (normalizedPart.type === 'text') {
                    return {
                        type: 'text',
                        content: typeof normalizedPart.content === 'string' ? normalizedPart.content.trim() : ''
                    };
                }
                if (normalizedPart.type === 'image') {
                    const description = typeof normalizedPart.description === 'string'
                        ? normalizedPart.description.trim()
                        : '';
                    const rawEmoji = typeof normalizedPart.emoji === 'string'
                        ? normalizedPart.emoji.trim()
                        : '';
                    return {
                        type: 'image',
                        description,
                        emoji: firstGrapheme(rawEmoji),
                        subtract_start: toNonNegativeInt(normalizedPart.subtract_start),
                        subtract_end: toNonNegativeInt(normalizedPart.subtract_end)
                    };
                }
                return null;
            }).filter(Boolean)
            : [];

        const parsed = rebusSchema.safeParse({ ...normalizedRebus, parts });
        if (parsed.success) {
            valid.push(parsed.data);
        } else {
            console.warn('Отброшен невалидный ребус от LLM:', item, parsed.error.issues);
        }
        return valid;
    }, []);
}

module.exports = {
    baseWordSchema,
    wordSchema,
    wordsSchema,
    textPartSchema,
    imagePartSchema,
    rebusPartSchema,
    rebusSchema,
    wordsJsonSchema,
    rebusesJsonSchema,
    validateWords,
    validateRebuses
};
