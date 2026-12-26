/** Trivia duel: 10 seeded questions, 15 s each, score = correct + speed bonus. */
import bank from "@/content/trivia.json";
import { seededOrder } from "@/lib/seeded";

export interface TriviaQuestion {
  id: number;
  category: string;
  q: string;
  options: string[];
  /** Index into options. */
  answer: number;
  /** One factual line (≤ 140 chars) shown under the answer once a question is done. */
  explanation: string;
}

export const TRIVIA_BANK = bank as TriviaQuestion[];
export const ROUND_SIZE = 10;
export const QUESTION_MS = 15_000;
/** How long the answer + explanation stay on screen before the next question. */
export const REVEAL_MS = 4_000;
/** Live mode: "Get ready" countdown between both players joining and question one. */
export const LIVE_COUNTDOWN_MS = 3_000;
const POINTS_CORRECT = 10;
const SPEED_BONUS_MAX = 5;

export function pickQuestionIds(seed: number): number[] {
  return seededOrder(TRIVIA_BANK.length, seed).slice(0, ROUND_SIZE);
}

/** Options shuffled per question per seed so A isn't always right, with the correct index remapped. */
export function shuffledOptions(q: TriviaQuestion, seed: number): { options: string[]; answer: number } {
  const order = seededOrder(q.options.length, seed + q.id);
  const options = order.map((i) => q.options[i]!);
  return { options, answer: order.indexOf(q.answer) };
}

export interface TriviaAnswer {
  /** Chosen (shuffled) index, or -1 for timeout. */
  choice: number;
  /** Milliseconds taken. */
  ms: number;
  correct: boolean;
}

/** A question nobody answered in time (or that this phone never saw). */
const TIMEOUT_ANSWER: TriviaAnswer = { choice: -1, ms: QUESTION_MS, correct: false };

/**
 * Exactly ROUND_SIZE answers, every gap a timeout. A phone that joined late or
 * slept through a question leaves holes, and Firestore refuses `undefined`.
 */
export function completeAnswers(answers: ReadonlyArray<TriviaAnswer | undefined>): TriviaAnswer[] {
  return Array.from({ length: ROUND_SIZE }, (_, i) => answers[i] ?? { ...TIMEOUT_ANSWER });
}

export function pointsFor(a: TriviaAnswer): number {
  if (!a.correct) return 0;
  const bonus = Math.round(SPEED_BONUS_MAX * Math.max(0, 1 - a.ms / QUESTION_MS));
  return POINTS_CORRECT + bonus;
}

export const totalScore = (answers: TriviaAnswer[]) => answers.reduce((s, a) => s + pointsFor(a), 0);
