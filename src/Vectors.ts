export interface VectorItem {
    id: number;
    text: string;
}

/** Первая версия без внешнего сервиса: вектор из триграмм букв, смысл слов не учитывается. */
export class Vectors {
    private static readonly SIZE = 2048;
    private static readonly GRAM = 3;

    static shortlist(query: string, items: VectorItem[], limit: number): VectorItem[] {
        const target = Vectors.embed(query);
        return items
            .map((item) => ({ item, score: Vectors.cosine(target, Vectors.embed(item.text)) }))
            .sort((a, b) => b.score - a.score)
            .slice(0, limit)
            .map(({ item }) => item);
    }

    private static embed(text: string): Float32Array {
        const vector = new Float32Array(Vectors.SIZE);
        const padded = ` ${text.toLowerCase()} `;
        for (let index = 0; index + Vectors.GRAM <= padded.length; index++) {
            const slot = Vectors.hash(padded.slice(index, index + Vectors.GRAM));
            vector[slot] = (vector[slot] ?? 0) + 1;
        }
        return vector;
    }

    private static hash(gram: string): number {
        let hash = 0;
        for (const char of gram) {
            hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % Vectors.SIZE;
        }
        return hash;
    }

    private static cosine(a: Float32Array, b: Float32Array): number {
        let dot = 0;
        let normA = 0;
        let normB = 0;
        for (let index = 0; index < a.length; index++) {
            const left = a[index] ?? 0;
            const right = b[index] ?? 0;
            dot += left * right;
            normA += left * left;
            normB += right * right;
        }
        return normA && normB ? dot / Math.sqrt(normA * normB) : 0;
    }
}
