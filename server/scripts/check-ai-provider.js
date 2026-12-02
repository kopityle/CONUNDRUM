/**
 * Проверка первичного AI-провайдера одним запросом.
 *
 * Запуск из корня репозитория:
 *   node server/scripts/check-ai-provider.js
 *
 * Скрипт читает server/.env, печатает только статус/модель/время и никогда
 * не выводит ключ. Если PRIMARY_API_KEY не задан — завершается с подсказкой.
 */
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const {
    callOpenAiCompatible,
    redactSecrets,
    PRIMARY_DEFAULT_URL,
    PRIMARY_DEFAULT_MODEL
} = require('../utils/aiClient');

const apiKey = process.env.PRIMARY_API_KEY || process.env.DEEPSEEK_API_KEY;

if (!apiKey) {
    console.error('PRIMARY_API_KEY не задан в server/.env. Добавь ключ ProxyAPI и повтори.');
    process.exit(1);
}

const apiUrl = process.env.PRIMARY_API_URL || process.env.DEEPSEEK_API_URL || PRIMARY_DEFAULT_URL;
const model = process.env.PRIMARY_MODEL || process.env.DEEPSEEK_MODEL || PRIMARY_DEFAULT_MODEL;
const startedAt = Date.now();

console.log(`Проверяю primary: ${apiUrl} / ${model} (ключ скрыт)`);

callOpenAiCompatible({
    provider: 'primary',
    apiKey,
    apiUrl,
    model,
    prompt: 'Придумай два простых русских существительных с короткими подсказками.',
    responseKey: 'words',
    temperature: 0.2,
    timeout: 30_000
})
    .then((result) => {
        console.log(JSON.stringify({
            ok: true,
            provider: result.provider,
            model: result.model,
            words: result.items.length,
            ms: Date.now() - startedAt
        }, null, 2));
    })
    .catch((error) => {
        console.error(JSON.stringify({
            ok: false,
            provider: error.provider || 'primary',
            status: error.status || null,
            ms: Date.now() - startedAt,
            message: redactSecrets(error.message)
        }, null, 2));
        process.exitCode = 1;
    });
