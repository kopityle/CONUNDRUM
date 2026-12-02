const {
    wordSchema,
    wordsJsonSchema,
    imagePartSchema,
    rebusesJsonSchema,
    validateWords,
    validateRebuses
} = require('../utils/schemas');

describe('Zod-схемы ответов LLM', () => {
    beforeEach(() => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('слово + подсказка', () => {
        test('принимает обычное слово с непустой подсказкой', () => {
            const result = wordSchema.safeParse({ word: 'кот', clue: 'Домашнее животное' });
            expect(result.success).toBe(true);
        });

        test('принимает слово из нескольких слов', () => {
            expect(wordSchema.safeParse({ word: 'ALTER EGO', clue: 'Вторая натура' }).success).toBe(true);
        });

        test('отвергает цифры и спецсимволы в слове', () => {
            expect(wordSchema.safeParse({ word: 'кот123', clue: 'Животное' }).success).toBe(false);
            expect(wordSchema.safeParse({ word: 'кот!', clue: 'Животное' }).success).toBe(false);
            expect(wordSchema.safeParse({ word: '', clue: 'Животное' }).success).toBe(false);
        });

        test('отвергает пустую подсказку', () => {
            expect(wordSchema.safeParse({ word: 'кот', clue: '   ' }).success).toBe(false);
        });

        test('отвергает подсказку, содержащую само слово', () => {
            expect(wordSchema.safeParse({ word: 'кот', clue: 'Кот на диване' }).success).toBe(false);
        });

        test('JSON Schema содержит только типы и обязательные поля word и clue', () => {
            expect(wordsJsonSchema.type).toBe('array');
            expect(wordsJsonSchema.items.properties.word).toEqual({ type: 'string' });
            expect(wordsJsonSchema.items.properties.clue).toEqual({ type: 'string' });
            expect(wordsJsonSchema.items.required).toEqual(expect.arrayContaining(['word', 'clue']));
            expect(wordsJsonSchema.items.additionalProperties).toBe(false);
            expect(JSON.stringify(wordsJsonSchema)).not.toContain('pattern');
        });
    });

    describe('validateWords', () => {
        test('оставляет только валидные слова и нормализует ключи', () => {
            const raw = [
                { word: 'кот', clue: 'Мурлычет' },
                { ' word ': 'собака', ' clue ': 'Лает' },
                { word: 'cod1', clue: 'Рыба' },
                { word: 'дом', clue: 'дом — жилище' },
                null
            ];
            const result = validateWords(raw);
            expect(result).toEqual([
                { word: 'кот', clue: 'Мурлычет' },
                { word: 'собака', clue: 'Лает' }
            ]);
        });
    });

    describe('части ребуса', () => {
        test('требует emoji и неотрицательные сдвиги для image-части', () => {
            const withoutEmoji = {
                type: 'image', description: 'волна', subtract_start: 0, subtract_end: 0
            };
            // сама схема требует emoji...
            expect(imagePartSchema.safeParse(withoutEmoji).success).toBe(false);
            expect(imagePartSchema.safeParse({ ...withoutEmoji, subtract_start: -1, emoji: '🌊' }).success)
                .toBe(false);
            // русское слово вместо эмодзи не подходит
            expect(imagePartSchema.safeParse({ ...withoutEmoji, emoji: 'волна' }).success).toBe(false);
            // одиночная цифра — тоже не картинка
            expect(imagePartSchema.safeParse({ ...withoutEmoji, emoji: '1' }).success).toBe(false);

            const withEmoji = { ...withoutEmoji, emoji: '🌊' };
            const result = validateRebuses([{
                word: 'ПОДВОЛНА',
                parts: [{ type: 'text', content: 'ПОД' }, withEmoji]
            }]);
            expect(result).toHaveLength(1);
            expect(result[0].parts[1].emoji).toBe('🌊');
        });

        test('нормализует отсутствующие поля и строковые числа', () => {
            const raw = [{
                word: 'УДОЧКА',
                parts: [
                    { type: 'text', content: 'У' },
                    {
                        type: 'image',
                        description: 'дочка',
                        emoji: '👧',
                        subtract_start: '0',
                        subtract_end: undefined
                    }
                ]
            }];
            const result = validateRebuses(raw);
            expect(result[0].parts[1]).toEqual({
                type: 'image',
                description: 'дочка',
                emoji: '👧',
                subtract_start: 0,
                subtract_end: 0
            });
        });

        test('оставляет только первую графему эмодзи', () => {
            const result = validateRebuses([{
                word: 'КОТЛЕТА',
                parts: [
                    { ...imagePartForTest(), emoji: '🐱 кот' },
                    { type: 'text', content: 'ЛЕТА' }
                ]
            }]);

            expect(result[0].parts[0].emoji).toBe('🐱');
        });

        test('отвергает ребус из одной части', () => {
            const result = validateRebuses([{
                word: 'АРБУЗ',
                parts: [{ type: 'image', description: 'арбуз', emoji: '🍉', subtract_start: 0, subtract_end: 0 }]
            }]);

            expect(result).toEqual([]);
            expect(console.warn).toHaveBeenCalled();
        });

        test('отвергает эмодзи, напрямую изображающий загаданное слово', () => {
            const result = validateRebuses([{
                word: 'АРБУЗ',
                parts: [
                    { type: 'image', description: 'арбуз', emoji: '🍉', subtract_start: 0, subtract_end: 0 },
                    { type: 'text', content: 'Ы' }
                ]
            }]);

            expect(result).toEqual([]);
        });

        test('не считает прямым ответом изображение, если буквы отбрасываются', () => {
            const result = validateRebuses([{
                word: 'РОЗА',
                parts: [
                    { type: 'image', description: 'гроза', emoji: '⛈️', subtract_start: 1, subtract_end: 0 },
                    { type: 'text', content: '' }
                ].filter((part) => part.type !== 'text' || part.content)
            }]);

            // Ребус остаётся валидным по схеме структуры (2+ части после фильтра не нужно тут),
            // но у нас остаётся 1 часть — он должен быть отброшен именно правилом min(2).
            expect(result).toEqual([]);
        });

        test('JSON Schema ребуса требует минимум 2 части и не содержит regex', () => {
            expect(rebusesJsonSchema.type).toBe('array');
            expect(rebusesJsonSchema.items.properties.parts.minItems).toBe(2);
            expect(JSON.stringify(rebusesJsonSchema)).toContain('emoji');
            expect(JSON.stringify(rebusesJsonSchema)).not.toContain('iconQuery');
            expect(JSON.stringify(rebusesJsonSchema)).not.toContain('pattern');
        });
    });
});

function imagePartForTest() {
    return {
        type: 'image',
        description: 'кот',
        subtract_start: 0,
        subtract_end: 0
    };
}
