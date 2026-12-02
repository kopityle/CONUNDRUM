const {
    callOpenAiCompatible,
    createAiClient,
    createAiClientFromEnv,
    createOpenAiProvider,
    createOpenRouterProvider,
    resolvePrimaryReasoningEffort,
    redactSecrets
} = require('../utils/aiClient');

function okResponse(content) {
    return {
        ok: true,
        status: 200,
        json: jest.fn().mockResolvedValue({ choices: [{ message: { content } }] })
    };
}

function errorResponse(status, body = 'provider error') {
    return {
        ok: false,
        status,
        text: jest.fn().mockResolvedValue(body)
    };
}

function requestBody(fetchMock, index = 0) {
    return JSON.parse(fetchMock.mock.calls[index][1].body);
}

const words = [{ word: 'кот', clue: 'Домашнее животное' }];

describe('aiClient', () => {
    let fetchMock;

    beforeEach(() => {
        fetchMock = jest.fn();
        jest.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('primary отправляет минимальный OpenAI-совместимый json_object-запрос', async () => {
        fetchMock.mockResolvedValue(okResponse(JSON.stringify({ words })));

        const result = await callOpenAiCompatible({
            provider: 'primary',
            apiKey: 'primary-test-key',
            apiUrl: 'https://api.proxyapi.ru/v1/chat/completions',
            model: 'deepseek/deepseek-v4-flash',
            prompt: 'Придумай слова',
            responseKey: 'words',
            fetchImpl: fetchMock
        });

        expect(result.provider).toBe('primary');
        expect(result.items).toEqual(words);

        const body = requestBody(fetchMock);
        expect(body.model).toBe('deepseek/deepseek-v4-flash');
        expect(body.temperature).toBe(0.2);
        expect(body.response_format).toEqual({ type: 'json_object' });
        expect(body.messages[0].content).toContain('"words"');
        expect(body.top_k).toBeUndefined();
        expect(body.repetition_penalty).toBeUndefined();
        expect(body.thinking).toBeUndefined();
        expect(body.top_p).toBeUndefined();
        expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer primary-test-key');
    });

    test('при 402 первичного провайдера переключается на OpenRouter', async () => {
        const primary = createOpenAiProvider({
            name: 'primary',
            apiKey: 'primary-key',
            apiUrl: 'https://api.proxyapi.ru/v1/chat/completions',
            model: 'deepseek/deepseek-v4-flash',
            fetchImpl: fetchMock
        });
        const fallback = createOpenRouterProvider({
            apiKey: 'fallback-key',
            apiUrl: 'https://openrouter.test/api',
            models: ['google/gemma-3-27b-it:free'],
            fetchImpl: fetchMock
        });

        fetchMock
            .mockResolvedValueOnce(errorResponse(402, 'Insufficient Balance'))
            .mockResolvedValueOnce(okResponse(JSON.stringify(words)));

        const result = await createAiClient({ primary, fallback }).generateJson({
            prompt: 'Придумай слова',
            responseKey: 'words',
            jsonSchema: { type: 'array' }
        });

        expect(result.provider).toBe('fallback');
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(requestBody(fetchMock, 0).response_format).toEqual({ type: 'json_object' });
        expect(requestBody(fetchMock, 1).model).toBe('google/gemma-3-27b-it:free');
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('primary'));
    });

    test.each([401, 429, 500])('при %i первичного провайдера переключается на fallback', async (status) => {
        const primary = createOpenAiProvider({
            name: 'primary',
            apiKey: 'primary-key',
            apiUrl: 'https://api.proxyapi.ru/v1/chat/completions',
            model: 'deepseek/deepseek-v4-flash',
            fetchImpl: fetchMock
        });
        const fallback = createOpenRouterProvider({
            apiKey: 'fallback-key',
            apiUrl: 'https://openrouter.test/api',
            models: ['model-1'],
            fetchImpl: fetchMock
        });

        fetchMock
            .mockResolvedValueOnce(errorResponse(status))
            .mockResolvedValueOnce(okResponse(JSON.stringify(words)));

        const result = await createAiClient({ primary, fallback }).generateJson({
            prompt: 'Придумай слова',
            responseKey: 'words'
        });

        expect(result.provider).toBe('fallback');
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    test('при таймауте первичного провайдера переключается на fallback', async () => {
        const abortError = new Error('aborted');
        abortError.name = 'AbortError';

        const primary = createOpenAiProvider({
            name: 'primary',
            apiKey: 'primary-key',
            apiUrl: 'https://api.proxyapi.ru/v1/chat/completions',
            model: 'deepseek/deepseek-v4-flash',
            fetchImpl: fetchMock
        });
        const fallback = createOpenRouterProvider({
            apiKey: 'fallback-key',
            apiUrl: 'https://openrouter.test/api',
            models: ['model-1'],
            fetchImpl: fetchMock
        });

        fetchMock
            .mockRejectedValueOnce(abortError)
            .mockResolvedValueOnce(okResponse(JSON.stringify(words)));

        const result = await createAiClient({ primary, fallback }).generateJson({
            prompt: 'Придумай слова',
            responseKey: 'words'
        });

        expect(result.provider).toBe('fallback');
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    test('при невалидном JSON первичного провайдера переключается на fallback', async () => {
        const primary = createOpenAiProvider({
            name: 'primary',
            apiKey: 'primary-key',
            apiUrl: 'https://api.proxyapi.ru/v1/chat/completions',
            model: 'deepseek/deepseek-v4-flash',
            fetchImpl: fetchMock
        });
        const fallback = createOpenRouterProvider({
            apiKey: 'fallback-key',
            apiUrl: 'https://openrouter.test/api',
            models: ['model-1'],
            fetchImpl: fetchMock
        });

        fetchMock
            .mockResolvedValueOnce(okResponse('это не JSON'))
            .mockResolvedValueOnce(okResponse(JSON.stringify(words)));

        const result = await createAiClient({ primary, fallback }).generateJson({
            prompt: 'Придумай слова',
            responseKey: 'words'
        });

        expect(result.provider).toBe('fallback');
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    test('если оба провайдера упали — бросает последнюю ошибку', async () => {
        const primary = createOpenAiProvider({
            name: 'primary',
            apiKey: 'primary-key',
            apiUrl: 'https://api.proxyapi.ru/v1/chat/completions',
            model: 'deepseek/deepseek-v4-flash',
            fetchImpl: fetchMock
        });
        const fallback = createOpenRouterProvider({
            apiKey: 'fallback-key',
            apiUrl: 'https://openrouter.test/api',
            models: ['model-1'],
            fetchImpl: fetchMock
        });

        fetchMock
            .mockResolvedValueOnce(errorResponse(500, 'primary down'))
            .mockResolvedValueOnce(errorResponse(503, 'fallback down'));

        await expect(createAiClient({ primary, fallback }).generateJson({
            prompt: 'Придумай слова',
            responseKey: 'words'
        })).rejects.toMatchObject({ status: 503 });
    });

    test('createAiClientFromEnv собирает цепочку primary → fallback из переменных окружения', () => {
        const client = createAiClientFromEnv({
            PRIMARY_API_KEY: 'p-key',
            PRIMARY_API_URL: 'https://api.proxyapi.ru/v1/chat/completions',
            PRIMARY_MODEL: 'deepseek/deepseek-v4-flash',
            FALLBACK_API_KEY: 'f-key',
            FALLBACK_API_URL: 'https://openrouter.ai/api/v1/chat/completions',
            FALLBACK_MODEL: 'google/gemma-3-27b-it:free'
        });

        expect(client.providers.map((provider) => provider.name)).toEqual(['primary', 'fallback']);
    });

    test('createAiClientFromEnv работает только с fallback, если PRIMARY_API_KEY не задан', () => {
        const client = createAiClientFromEnv({
            FALLBACK_API_KEY: 'f-key',
            FALLBACK_API_URL: 'https://openrouter.test/api'
        });

        expect(client.providers.map((provider) => provider.name)).toEqual(['fallback']);
    });

    test('устаревшая FALLBACK_MODEL не отменяет пул моделей по умолчанию', async () => {
        const originalFetch = globalThis.fetch;
        globalThis.fetch = fetchMock;

        try {
            const client = createAiClientFromEnv({
                FALLBACK_API_KEY: 'f-key',
                FALLBACK_API_URL: 'https://openrouter.test/api',
                FALLBACK_MODEL: 'dead/model:free'
            });

            fetchMock
                .mockResolvedValueOnce(errorResponse(404, 'dead/model:free model not found'))
                .mockResolvedValueOnce(okResponse(JSON.stringify(words)));

            const result = await client.generateJson({
                prompt: 'Придумай слова',
                responseKey: 'words',
                jsonSchema: { type: 'array' }
            });

            expect(result.provider).toBe('fallback');
            expect(fetchMock).toHaveBeenCalledTimes(2);
            expect(requestBody(fetchMock, 0).model).toBe('dead/model:free');
            expect(requestBody(fetchMock, 1).model).toBe('google/gemma-4-31b-it:free');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('redactSecrets не пропускает ключи и Bearer-токены в текст ошибки', () => {
        const text = redactSecrets('Authorization: Bearer sk-secret123456789 and Bearer other-token');

        expect(text).not.toContain('secret123456789');
        expect(text).not.toContain('other-token');
        expect(text).toContain('<redacted>');
    });

    test('позволяет задать reasoning_effort в теле запроса', async () => {
        fetchMock.mockResolvedValue(okResponse(JSON.stringify(words)));

        await callOpenAiCompatible({
            provider: 'primary',
            apiKey: 'primary-key',
            apiUrl: 'https://api.proxyapi.ru/v1/chat/completions',
            model: 'deepseek/deepseek-v4-flash',
            prompt: 'Придумай слова',
            responseKey: 'words',
            reasoningEffort: 'none',
            fetchImpl: fetchMock
        });

        expect(requestBody(fetchMock).reasoning_effort).toBe('none');
    });

    test('без reasoningEffort поле не отправляется', async () => {
        fetchMock.mockResolvedValue(okResponse(JSON.stringify(words)));

        await callOpenAiCompatible({
            provider: 'primary',
            apiKey: 'primary-key',
            apiUrl: 'https://api.deepseek.com/chat/completions',
            model: 'deepseek-chat',
            prompt: 'Придумай слова',
            responseKey: 'words',
            fetchImpl: fetchMock
        });

        expect(requestBody(fetchMock).reasoning_effort).toBeUndefined();
    });

    test('для ProxyAPI reasoning выключается автоматически', async () => {
        const originalFetch = globalThis.fetch;
        globalThis.fetch = fetchMock;

        try {
            const client = createAiClientFromEnv({
                PRIMARY_API_KEY: 'primary-key',
                PRIMARY_API_URL: 'https://api.proxyapi.ru/v1/chat/completions',
                PRIMARY_MODEL: 'deepseek/deepseek-v4-flash'
            });

            fetchMock.mockResolvedValue(okResponse(JSON.stringify(words)));

            await client.generateJson({
                prompt: 'Придумай слова',
                responseKey: 'words'
            });

            expect(requestBody(fetchMock).reasoning_effort).toBe('none');
        } finally {
            globalThis.fetch = originalFetch;
        }
    });

    test('PRIMARY_REASONING_EFFORT переопределяет автоматический выбор', () => {
        expect(resolvePrimaryReasoningEffort({
            PRIMARY_API_URL: 'https://api.proxyapi.ru/v1/chat/completions',
            PRIMARY_REASONING_EFFORT: 'low'
        })).toBe('low');

        expect(resolvePrimaryReasoningEffort({
            PRIMARY_API_URL: 'https://api.proxyapi.ru/v1/chat/completions',
            PRIMARY_REASONING_EFFORT: 'off'
        })).toBeNull();

        expect(resolvePrimaryReasoningEffort({
            PRIMARY_API_URL: 'https://api.deepseek.com/chat/completions'
        })).toBeNull();
    });
});
