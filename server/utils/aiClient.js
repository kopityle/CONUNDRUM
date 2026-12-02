const {
    callOpenRouter,
    DEFAULT_MODELS,
    REQUEST_TIMEOUT_MS
} = require('./openRouterClient');
const { parseAiJsonArray } = require('./aiResponse');

const PRIMARY_DEFAULT_URL = 'https://api.proxyapi.ru/v1/chat/completions';
const PRIMARY_DEFAULT_MODEL = 'deepseek/deepseek-v4-flash';
const FALLBACK_DEFAULT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const FALLBACK_DEFAULT_MODEL = 'google/gemma-4-31b-it:free';
const AI_TIMEOUT_MS = 30_000;

// Никогда не выводим ключ целиком, даже если провайдер вернул его в тексте ошибки.
function redactSecrets(value) {
    return String(value || '')
        .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '<redacted>')
        .replace(/Bearer\s+[^\s"']+/gi, 'Bearer <redacted>');
}

function providerError(provider, status, body) {
    const error = new Error(`${provider} API error: ${status} - ${redactSecrets(body).slice(0, 500)}`);
    error.status = status;
    error.provider = provider;
    return error;
}

function appendJsonInstruction(prompt, responseKey) {
    const key = responseKey || 'items';
    return `${prompt}\nReturn only a valid JSON object with a single key "${key}" whose value is an array. Do not add Markdown fences or comments.`;
}

function firstNonEmpty(...values) {
    return values.find((value) => typeof value === 'string' && value.trim() !== '') || '';
}

/**
 * Универсальный запрос к OpenAI-совместимому API (ProxyAPI, официальный DeepSeek,
 * локальный прокси). Тело намеренно минимальное: model, messages, temperature,
 * response_format. Без top_k/repetition_penalty/thinking и прочих расширений,
 * чтобы ProxyAPI не отвечал 400.
 */
async function callOpenAiCompatible({
    provider = 'primary',
    apiKey,
    apiUrl,
    model,
    prompt,
    responseKey = 'items',
    validateItems = null,
    temperature = 0.2,
    reasoningEffort = null,
    timeout = AI_TIMEOUT_MS,
    fetchImpl = globalThis.fetch
}) {
    if (!apiKey) throw new Error(`${String(provider).toUpperCase()}_API_KEY is not configured`);
    if (!apiUrl) throw new Error(`${String(provider).toUpperCase()}_API_URL is not configured`);
    if (!model) throw new Error(`${String(provider).toUpperCase()}_MODEL is not configured`);
    if (typeof fetchImpl !== 'function') throw new Error('fetch is not available');

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    const body = {
        model,
        messages: [{ role: 'user', content: appendJsonInstruction(prompt, responseKey) }],
        temperature,
        response_format: { type: 'json_object' }
    };
    // reasoning_effort — стандартное поле OpenAI. Без него deepseek-v4-flash
    // на ProxyAPI уходит в долгие размышления и таймаутит на пачке ребусов.
    if (reasoningEffort) body.reasoning_effort = reasoningEffort;

    try {
        const response = await fetchImpl(apiUrl, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(body),
            signal: controller.signal
        });

        if (!response.ok) {
            const errorText = await response.text().catch(() => '');
            throw providerError(provider, response.status, errorText);
        }

        const data = await response.json();
        const content = data?.choices?.[0]?.message?.content;
        if (!content) throw new Error(`${provider} не сгенерировал текст`);

        let items = parseAiJsonArray(content);
        if (items.length === 0) {
            throw new Error(`${provider} вернул невалидный JSON после очистки`);
        }

        if (typeof validateItems === 'function') {
            const validated = validateItems(items);
            if (!Array.isArray(validated) || validated.length === 0) {
                throw new Error(`${provider} вернул данные, не прошедшие валидацию`);
            }
            items = validated;
        }

        return {
            items,
            data,
            model,
            provider,
            structured: true
        };
    } catch (error) {
        if (error?.name === 'AbortError') {
            const timeoutError = new Error(`${provider} request timeout after ${timeout}ms`);
            timeoutError.provider = provider;
            throw timeoutError;
        }
        throw error;
    } finally {
        clearTimeout(timeoutId);
    }
}

function createOpenAiProvider({
    name = 'primary',
    apiKey,
    apiUrl,
    model,
    reasoningEffort = null,
    timeout = AI_TIMEOUT_MS,
    fetchImpl = globalThis.fetch
}) {
    return {
        name,
        generateJson(options) {
            return callOpenAiCompatible({
                ...options,
                provider: name,
                apiKey,
                apiUrl,
                model,
                reasoningEffort: options?.reasoningEffort ?? reasoningEffort,
                timeout: options?.timeout ?? timeout,
                fetchImpl
            });
        }
    };
}

function resolveModels(models) {
    if (Array.isArray(models) && models.length > 0) return models;
    if (typeof models === 'string') {
        const parsed = models.split(',').map((item) => item.trim()).filter(Boolean);
        if (parsed.length > 0) return parsed;
    }
    return DEFAULT_MODELS;
}

function createOpenRouterProvider({
    apiKey,
    apiUrl,
    models = DEFAULT_MODELS,
    timeout = REQUEST_TIMEOUT_MS,
    fetchImpl = globalThis.fetch
}) {
    return {
        name: 'fallback',
        async generateJson(options) {
            const result = await callOpenRouter({
                ...options,
                apiKey,
                apiUrl,
                models: resolveModels(models),
                timeout: options?.timeout ?? timeout,
                fetchImpl
            });
            return { ...result, provider: 'fallback' };
        }
    };
}

class AiClient {
    constructor(providers = []) {
        this.providers = providers.filter(Boolean);
    }

    async generateJson(options) {
        if (this.providers.length === 0) {
            throw new Error('No AI providers configured. Set PRIMARY_API_KEY or FALLBACK_API_KEY.');
        }

        let lastError;

        for (let index = 0; index < this.providers.length; index += 1) {
            const provider = this.providers[index];
            try {
                return await provider.generateJson(options);
            } catch (error) {
                lastError = error;
                const next = this.providers[index + 1];
                if (next) {
                    const status = error?.status ? ` (${error.status})` : '';
                    console.warn(`AI provider ${provider.name}${status} failed; switching to ${next.name}`);
                }
            }
        }

        throw lastError;
    }
}

function createAiClient({ primary = null, fallback = null, primaryName = 'primary' } = {}) {
    const providers = String(primaryName).toLowerCase() === 'fallback'
        ? [fallback, primary]
        : [primary, fallback];
    return new AiClient(providers);
}

function createAiClientFromEnv(env = process.env) {
    const primaryKey = firstNonEmpty(env.PRIMARY_API_KEY, env.DEEPSEEK_API_KEY);
    const primary = primaryKey
        ? createOpenAiProvider({
            name: 'primary',
            apiKey: primaryKey,
            apiUrl: firstNonEmpty(env.PRIMARY_API_URL, env.DEEPSEEK_API_URL, PRIMARY_DEFAULT_URL),
            model: firstNonEmpty(env.PRIMARY_MODEL, env.DEEPSEEK_MODEL, PRIMARY_DEFAULT_MODEL),
            reasoningEffort: resolvePrimaryReasoningEffort(env)
        })
        : null;

    const fallbackKey = firstNonEmpty(env.FALLBACK_API_KEY, env.OPENROUTER_API_KEY);
    const fallbackModel = firstNonEmpty(env.FALLBACK_MODEL);
    // Явно заданная модель идёт первой, но за ней всё равно остаётся пул
    // DEFAULT_MODELS: если free-модель устарела, цепочка не обрывается.
    const fallbackModels = [...new Set([
        ...(fallbackModel ? [fallbackModel] : []),
        ...(env.OPENROUTER_MODELS ? resolveModels(env.OPENROUTER_MODELS) : []),
        ...DEFAULT_MODELS
    ])];
    const fallback = fallbackKey
        ? createOpenRouterProvider({
            apiKey: fallbackKey,
            apiUrl: firstNonEmpty(env.FALLBACK_API_URL, env.OPENROUTER_API_URL, FALLBACK_DEFAULT_URL),
            models: fallbackModels
        })
        : null;

    return createAiClient({
        primary,
        fallback,
        primaryName: env.AI_PRIMARY_PROVIDER || 'primary'
    });
}

// Обратная совместимость: старые тесты и локальные вызовы создают генератор
// с явными OpenRouter-ключом и URL. Такой клиент работает как раньше.
function createOpenRouterOnlyClient(apiKey, apiUrl, options = {}) {
    return new AiClient([
        {
            name: 'openrouter',
            generateJson(extra) {
                return callOpenRouter({
                    ...extra,
                    apiKey,
                    apiUrl,
                    models: resolveModels(options.models),
                    timeout: extra?.timeout ?? options.timeout ?? REQUEST_TIMEOUT_MS,
                    fetchImpl: options.fetchImpl ?? globalThis.fetch
                });
            }
        }
    ]);
}

/**
 * Reasoning для primary. На ProxyAPI deepseek-v4-flash по умолчанию думает
 * слишком долго (3 ребуса > 90 с), поэтому там включаем reasoning_effort=none.
 * PRIMARY_REASONING_EFFORT=off отключает поле, любое другое значение задаёт
 * свой уровень (low/medium/high).
 */
function resolvePrimaryReasoningEffort(env = process.env) {
    const explicit = String(env.PRIMARY_REASONING_EFFORT || '').trim().toLowerCase();
    if (explicit === 'off' || explicit === 'default') return null;
    if (explicit) return explicit;

    const apiUrl = firstNonEmpty(env.PRIMARY_API_URL, env.DEEPSEEK_API_URL);
    return /proxyapi\.ru/i.test(apiUrl) ? 'none' : null;
}

module.exports = {
    PRIMARY_DEFAULT_URL,
    PRIMARY_DEFAULT_MODEL,
    FALLBACK_DEFAULT_URL,
    FALLBACK_DEFAULT_MODEL,
    AI_TIMEOUT_MS,
    callOpenAiCompatible,
    createOpenAiProvider,
    createOpenRouterProvider,
    createAiClient,
    createAiClientFromEnv,
    createOpenRouterOnlyClient,
    resolvePrimaryReasoningEffort,
    AiClient,
    redactSecrets
};
