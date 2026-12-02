const RebusGenerator = require('../services/RebusGenerator');

const NOTO = 'https://fonts.gstatic.com/s/e/notoemoji/latest';

function okResponse(content) {
    return {
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({ choices: [{ message: { content } }] })
    };
}

function imagePart(overrides = {}) {
    return {
        type: 'image',
        description: 'волна',
        emoji: '🌊',
        subtract_start: 0,
        subtract_end: 0,
        ...overrides
    };
}

describe('RebusGenerator', () => {
    beforeEach(() => {
        jest.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('строит PNG-URL Noto по эмодзи без запросов в Iconify', async () => {
        const fetchMock = jest.fn()
            .mockResolvedValueOnce(okResponse(JSON.stringify([{
                word: 'ПОДВАЛ',
                parts: [
                    { type: 'text', content: 'ПОД' },
                    imagePart({ description: 'вал', emoji: '🧱' })
                ]
            }])));

        const generator = new RebusGenerator('key', 'https://openrouter.test', {
            models: ['model-1'],
            fetchImpl: fetchMock
        });
        const result = await generator.generateRebus('подвал', 'topic', 1);

        const part = result.rebuses[0].parts[1];
        expect(part.emoji).toBe('🧱');
        expect(part.imageUrl).toBe(`${NOTO}/1f9f1/512.png`);
        expect(result.words).toEqual([{ word: 'ПОДВАЛ', clue: 'Ребус №1' }]);

        // Единственный запрос — к нейросети; иконки больше не ищутся.
        expect(fetchMock).toHaveBeenCalledTimes(1);

        const aiBody = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(aiBody.response_format.type).toBe('json_schema');
        expect(aiBody.messages.at(-1).content).toContain('"emoji"');
        expect(aiBody.messages.at(-1).content).not.toContain('iconQuery');
        expect(aiBody.messages.at(-1).content).toContain('Minimum 2 parts per rebus');
    });

    test('поддерживает составные эмодзи', async () => {
        const fetchMock = jest.fn()
            .mockResolvedValueOnce(okResponse(JSON.stringify([{
                word: 'СЕМЬЯНИН',
                parts: [
                    imagePart({ description: 'семья', emoji: '👨‍👩‍👧' }),
                    { type: 'text', content: 'НИН' }
                ]
            }])));

        const generator = new RebusGenerator('key', 'https://openrouter.test', {
            fetchImpl: fetchMock
        });
        const result = await generator.generateRebus('семьянин', 'topic', 1);

        expect(result.rebuses[0].parts[0].imageUrl)
            .toBe(`${NOTO}/1f468_200d_1f469_200d_1f467/512.png`);
    });

    test('отбрасывает ребус с image-частью без эмодзи', async () => {
        const fetchMock = jest.fn()
            .mockResolvedValueOnce(okResponse(JSON.stringify([{
                word: 'ПОДВАЛ',
                parts: [
                    { type: 'text', content: 'ПОД' },
                    {
                        type: 'image',
                        description: 'вал',
                        subtract_start: 0,
                        subtract_end: 0
                    }
                ]
            }])));

        const generator = new RebusGenerator('key', 'https://openrouter.test', {
            models: ['model-1'],
            fetchImpl: fetchMock
        });

        await expect(generator.generateRebus('подвал', 'topic', 1))
            .rejects.toThrow(/не прошедшие валидацию|валидные ребусы/);
    });

    test('отбрасывает одночастный ребус и прямую картинку-ответ', async () => {
        const fetchMock = jest.fn()
            .mockResolvedValueOnce(okResponse(JSON.stringify([
                {
                    word: 'АРБУЗ',
                    parts: [imagePart({ description: 'арбуз', emoji: '🍉' })]
                },
                {
                    word: 'ДОМ',
                    parts: [
                        imagePart({ description: 'дом', emoji: '🏠', subtract_start: 0, subtract_end: 0 }),
                        { type: 'text', content: 'ИК' }
                    ]
                }
            ])));

        const generator = new RebusGenerator('key', 'https://openrouter.test', {
            models: ['model-1'],
            fetchImpl: fetchMock
        });

        await expect(generator.generateRebus('еда', 'topic', 2))
            .rejects.toThrow(/не прошедшие валидацию|валидные ребусы/);
    });
});
