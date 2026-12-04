import type { Pc } from './Pc';

export type QuizKind = 'chest' | 'altar';
export type Question = {
  id: string;
  type: 'choice' | 'match' | 'order';
  prompt: string;
  options: string[];
  answer: number[];
  left?: string[];
};
// The run accepts any provider. A host adapter may supply the App's questions without using its voice UI.
export interface QuizProvider {
  getQuestions(kind: QuizKind, n: number): Promise<Question[]>;
}

export class LocalQuizProvider implements QuizProvider {
  private bank: readonly Question[];
  private rng: Pc;
  private remaining: Question[] = [];
  constructor(bank: readonly Question[], rng: Pc) {
    this.bank = bank;
    this.rng = rng;
  }

  async getQuestions(_kind: QuizKind, n: number): Promise<Question[]> {
    if (!Number.isInteger(n) || n < 1 || n > this.bank.length) throw new Error('本地题量不足');
    const batch = this.remaining.splice(0, n);
    if (batch.length === n) return batch;

    const round = [...this.bank];
    for (let i = 0; i < round.length - 1; i++) {
      const j = i + Math.floor(this.rng.next() * (round.length - i));
      [round[i], round[j]] = [round[j], round[i]];
    }
    // A challenge spanning two rounds must not display the same question twice.
    const shown = new Set(batch.map(question => question.id));
    this.remaining = round.filter(question => !shown.has(question.id))
      .concat(round.filter(question => shown.has(question.id)));
    return batch.concat(this.remaining.splice(0, n - batch.length));
  }
}

export class QuizQueue {
  private pending: Question[];
  readonly total: number;
  constructor(questions: readonly Question[]) {
    this.pending = [...questions];
    this.total = questions.length;
  }
  get current() {
    return this.pending[0];
  }
  get done() {
    return this.pending.length === 0;
  }
  get correct() {
    return this.total - this.pending.length;
  }
  submit(answer: readonly number[]) {
    const q = this.pending.shift();
    if (!q) return false;
    const correct = q.answer.length === answer.length && q.answer.every((v, i) => v === answer[i]);
    if (!correct) this.pending.push(q);
    return correct;
  }
}
