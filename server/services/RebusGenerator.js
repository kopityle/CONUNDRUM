const CrosswordGenerator = require('./CrosswordGenerator');
const { rebusesJsonSchema, validateRebuses } = require('../utils/schemas');
const { emojiToNotoUrl } = require('../utils/emoji');

const ICON_FALLBACK_URL = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='150' height='150'%3E%3Crect width='100%25' height='100%25' fill='%23f0f0f0'/%3E%3C/svg%3E";

class RebusGenerator extends CrosswordGenerator {
    constructor(apiKey, apiUrl, options = {}) {
        super(apiKey, apiUrl, options);
    }

    async generateRebus(text, inputType, totalWords, difficulty = 'normal') {
        const prompt = this.createRebusPrompt(text, inputType, totalWords);

        const { items: rebusData, data: responseData } = await this.aiClient.generateJson({
            prompt,
            jsonSchema: rebusesJsonSchema,
            schemaName: 'rebuses',
            responseKey: 'rebuses',
            validateItems: validateRebuses,
            temperature: 0.2,
            timeout: this.timeout
        });

        // Валидация структуры частей ребуса через Zod + нормализация полей по умолчанию
        // уже выполнена в AiClient; при мусоре он переходит к следующему провайдеру.
        if (rebusData.length === 0) {
            throw new Error('Нейросеть не смогла придумать валидные ребусы.');
        }

        // Модель сама отдаёт эмодзи — никакого поиска иконок и внешних API.
        // URL детерминированный, поэтому генерация не ждёт сеть.
        for (const rebus of rebusData) {
            for (const part of rebus.parts) {
                if (part.type === 'image') {
                    part.imageUrl = emojiToNotoUrl(part.emoji) || ICON_FALLBACK_URL;
                }
            }
        }

        const wordsForCompatibility = rebusData.map((rebus, index) => ({
            word: rebus.word,
            clue: `Ребус №${index + 1}`
        }));

        return {
            rebuses: rebusData,
            words: wordsForCompatibility,
            rawResponse: responseData
        };
    }

    createRebusPrompt(text, inputType, totalWords) {
        const context = inputType === 'topic'
            ? `related to the topic "${text}"`
            : `extracted from the text: "${text}"`;

        return `
Generate ${totalWords} creative and LOGICALLY CORRECT Rebus puzzles ${context}.

A rebus is a puzzle where a word is assembled from parts. Each part is either "text" (letters/syllables) or "image" (an emoji representing a noun, optionally with letters removed from start/end). The solver reads parts left-to-right to get the target word.

Return a JSON array using exactly these fields:
[
    {
        "word": "TARGET_WORD",
        "parts": [
            { "type": "text", "content": "LETTERS" },
            {
                "type": "image",
                "description": "RUSSIAN noun the emoji depicts (e.g. кот, дом)",
                "emoji": "ONE emoji depicting it (e.g. 🐱, 🏠, 🌊)",
                "subtract_start": 0,
                "subtract_end": 0
            }
        ]
    }
]

MANDATORY REBUS RULES:
1. **Minimum 2 parts per rebus.** A single image or a single text is NOT a rebus. Every puzzle MUST combine at least 2 parts (text+image, image+text+image, etc.).
2. **Never depict the target word directly.** The emoji/image must NOT be the answer itself. FORBIDDEN: word "АРБУЗ" -> 🍉, word "ДОМ" -> 🏠, word "КОТ" -> 🐱 as the whole answer. Each image must represent a DIFFERENT noun whose letters (after optional subtraction) form only part of the target word.
3. **DO NOT replace letters inside an image word.** Example: for "КОЗА", DO NOT use "КОСА" and swap letters. FORBIDDEN.
4. **ONLY "subtract_start" and "subtract_end" modify image words.** Remove letters from the beginning or end of the image's Russian name. Always include both numbers (0 if nothing is removed). No letter substitution, no middle removal.
5. **Assembly check is mandatory.** Read parts left-to-right and concatenate: text content as-is, image as (Russian description minus subtract_start letters from start and subtract_end from end). The result MUST equal the target word EXACTLY.
6. Use only simple, concrete, common Russian nouns for images (animals, objects, food, nature). Avoid abstract concepts.
7. Image "description" MUST be in RUSSIAN. "emoji" MUST contain exactly ONE emoji character and nothing else.
8. Choose obvious, unambiguous emoji that clearly read as the noun.
9. Output ONLY a valid JSON array.

Correct examples:
- Target "КОТЛЕТА": image "кот" (🐱, 0,0) + text "ЛЕТА" = КОТ+ЛЕТА. [{"word":"КОТЛЕТА","parts":[{"type":"image","description":"кот","emoji":"🐱","subtract_start":0,"subtract_end":0},{"type":"text","content":"ЛЕТА"}]}]
- Target "НАВЕС": text "НА" + image "весы" (⚖️, 0,1) = НА+ВЕС. [{"word":"НАВЕС","parts":[{"type":"text","content":"НА"},{"type":"image","description":"весы","emoji":"⚖️","subtract_start":0,"subtract_end":1}]}]
- Target "ЗАНОС": text "ЗА" + image "нос" (👃, 0,0) = ЗА+НОС. [{"word":"ЗАНОС","parts":[{"type":"text","content":"ЗА"},{"type":"image","description":"нос","emoji":"👃","subtract_start":0,"subtract_end":0}]}]
`;
    }
}

module.exports = RebusGenerator;
