import { describe, expect, it } from 'vitest';
import type { QuizReply } from '../llm/prompts/quiz';
import {
  answerInSentence,
  checkQuizReply,
  clozeQuestions,
  isSupported,
  seededShuffle,
  type QuizCandidate,
} from './generate';

const WEEK = '2026-11-30';

const story = (
  title: string,
  text: string,
  entities: string[] = [],
  id = title,
): QuizCandidate => ({
  clusterId: id,
  title,
  outlet: 'Wire',
  text,
  entities,
});

const stories: QuizCandidate[] = [
  story(
    'Gemini 4 ships with a 2M token context',
    'Google released Gemini 4 on Tuesday. The model reads up to 2 million tokens at once. It costs $2 per million input tokens.',
    ['Google', 'Gemini 4'],
  ),
  story(
    'Soket AI raises $27M for Indian language models',
    'Bengaluru-based Soket AI raised $27 million in a Series A round led by Peak XV. The startup builds models for 22 Indian languages.',
    ['Soket AI', 'Peak XV'],
  ),
];

const q = (
  storyNo: number,
  correct: number,
  sentence: string,
  options = ['2 million', '200,000', '1 million', '10 million'],
): QuizReply['questions'][number] => ({
  story: storyNo,
  question: `About story ${storyNo}: ${sentence.slice(0, 24)}?`,
  options: options.map((text, i) => ({ text, correct: i === correct })),
  explanation: 'Because the article says so.',
  supporting_sentence: sentence,
});

describe('isSupported', () => {
  it('accepts the sentence word for word or with tiny edits, rejects inventions', () => {
    const src = stories[0]!.text;
    expect(isSupported('The model reads up to 2 million tokens at once.', src)).toBe(true);
    expect(isSupported('the model reads up to 2 million tokens at once', src)).toBe(true);
    expect(isSupported('Google released Gemini 4 on Tuesday, the company said.', src)).toBe(false);
    expect(isSupported('It reads 2M tokens.', src)).toBe(false); // too short / paraphrase
  });
});

describe('answerInSentence', () => {
  it('needs a meaningful word or number of the answer in the sentence', () => {
    expect(answerInSentence('2 million', 'reads up to 2 million tokens')).toBe(true);
    expect(answerInSentence('Peak XV', 'a round led by Peak XV')).toBe(true);
    expect(answerInSentence('the', 'the model')).toBe(false);
    expect(answerInSentence('Sequoia', 'a round led by Peak XV')).toBe(false);
  });
});

describe('seededShuffle', () => {
  it('is deterministic per seed and keeps every item', () => {
    const a = seededShuffle([1, 2, 3, 4], 'x');
    expect(seededShuffle([1, 2, 3, 4], 'x')).toEqual(a);
    expect([...a].sort()).toEqual([1, 2, 3, 4]);
  });
});

describe('checkQuizReply', () => {
  it('keeps checked questions, one per story first, and records why others were dropped', () => {
    const reply: QuizReply = {
      questions: [
        q(1, 0, 'The model reads up to 2 million tokens at once.'),
        q(1, 1, 'It costs $2 per million input tokens.', ['$5', '$2', '$10', 'Free']),
        q(2, 2, 'Bengaluru-based Soket AI raised $27 million in a Series A round led by Peak XV.', [
          'Sequoia',
          'Accel',
          'Peak XV',
          'Nexus',
        ]),
        q(2, 0, 'Soket AI was founded in 2019 by two IIT graduates.', [
          '2019',
          '2020',
          '2021',
          '2018',
        ]),
        {
          ...q(1, 0, 'The model reads up to 2 million tokens at once.'),
          options: [
            { text: 'A', correct: true },
            { text: 'B', correct: true },
            { text: 'C', correct: false },
            { text: 'D', correct: false },
          ],
        },
        q(1, 0, 'The model reads up to 2 million tokens at once.', [
          '2 million',
          '2 Million',
          'x',
          'y',
        ]),
        q(3, 0, 'Whatever.'),
      ],
    };
    const { questions, dropped } = checkQuizReply(reply, stories, WEEK);
    // Story 1, story 2, then story 1's second question.
    expect(questions.map((x) => x.clusterId)).toEqual([
      stories[0]!.clusterId,
      stories[1]!.clusterId,
      stories[0]!.clusterId,
    ]);
    for (const x of questions) {
      expect(x.options).toHaveLength(4);
      expect(x.correctIndex).toBeGreaterThanOrEqual(0);
    }
    expect(questions[1]!.options[questions[1]!.correctIndex]).toBe('Peak XV');
    expect(dropped.map((d) => d.reason)).toEqual([
      'supporting sentence not in the story',
      '2 options marked correct',
      'duplicate options',
      'unknown story',
    ]);
  });
});

describe('clozeQuestions', () => {
  it('blanks an entity in the headline and takes wrong options from other stories', () => {
    const many = [
      ...stories,
      story('Nvidia unveils Rubin chips', 'Nvidia unveiled Rubin.', ['Nvidia', 'Rubin']),
      story('Anthropic publishes an encryption paper', 'Anthropic published a paper.', [
        'Anthropic',
      ]),
    ];
    const out = clozeQuestions(many, WEEK, 10);
    expect(out.length).toBe(4);
    const first = out[0]!;
    expect(first.question).toBe(
      "Fill in the blank from this week's headline: “_____ ships with a 2M token context”",
    );
    expect(first.options[first.correctIndex]).toBe('Gemini 4');
    expect(new Set(first.options).size).toBe(4);
    expect(first.supportingSentence).toBe('Gemini 4 ships with a 2M token context');
    // Wrong options never appear in the headline itself.
    for (const x of out) {
      const title = x.supportingSentence.toLowerCase();
      x.options.forEach((o, i) => {
        if (i !== x.correctIndex) expect(title.includes(o.toLowerCase())).toBe(false);
      });
    }
    expect(clozeQuestions(many, WEEK, 10, new Set([stories[0]!.clusterId])).length).toBe(3);
  });
});
