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

Break each word into parts: "text" (letters) or "image" (a visual object shown as a colorful emoji).

Return a JSON array using exactly these fields:
[
    {
        "word": "TARGET_WORD",
        "parts": [
            { "type": "text", "content": "LETTERS" },
            {
                "type": "image",
                "description": "RUSSIAN description (e.g. кот, дом)",
                "emoji": "ONE emoji depicting it (e.g. 🐱, 🏠, 🌊)",
                "subtract_start": 0,
                "subtract_end": 0
            }
        ]
    }
]

EXTREMELY IMPORTANT RULES:
1. **DO NOT replace letters inside an image word.** Example: for "КОЗА", DO NOT use image "КОСА" and replace 'C' with 'З'. This is FORBIDDEN.
2. **ONLY use "subtract_start" and "subtract_end" to modify image words.** This is the ONLY allowed modification. Always include both numbers (0 if nothing is removed).
3. **Double-check your logic and letter count!** The parts MUST assemble into the EXACT target word.
4. Use only simple, concrete, easy-to-recognize nouns for images.
5. Image descriptions MUST be in RUSSIAN. The "emoji" field MUST contain exactly ONE emoji character and nothing else: no words, no punctuation, no spaces.
6. Choose the most obvious, unambiguous emoji for the object. Prefer common emoji that clearly read as the noun without extra context.
7. Output ONLY a valid JSON array.

Example:
- Target: "ПОДВАЛ"
- Logic: Text "ПОД" + Image "ВАЛ" (волна).
- Correct JSON: [{"word":"ПОДВАЛ","parts":[{"type":"text","content":"ПОД"},{"type":"image","description":"волна","emoji":"🌊","subtract_start":0,"subtract_end":0}]}]

Example with subtraction:
- Target: "УДОЧКА"
- Logic: Image "ДУДОЧКА" -> remove "Д" from start.
- Correct JSON: [{"word":"УДОЧКА","parts":[{"type":"image","description":"дудочка","emoji":"🪈","subtract_start":1,"subtract_end":0}]}]
`;
    }
}

module.exports = RebusGenerator;
