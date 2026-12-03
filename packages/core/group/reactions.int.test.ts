import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, getDb } from '../db/client';
import { reactions, shares, type Source } from '../db/schema';
import { getStory } from '../feed/story';
import { resetDb } from '../test/db';
import { addSource, addStory } from '../test/fixtures';
import { NotFoundError } from '../util/errors';
import {
  groupPicks,
  purgeByNickname,
  reactionState,
  reactorsOf,
  setReaction,
  shareHistory,
} from './reactions';

const NOW = new Date('2026-12-03T06:30:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const DEV_A = '11111111-1111-4111-8111-111111111111';
const DEV_B = '22222222-2222-4222-8222-222222222222';

let source: Source;

beforeEach(async () => {
  await resetDb();
  source = await addSource({ slug: 'wire' });
});
afterAll(closeDb);

describe('setReaction', () => {
  it('turns reactions on and off idempotently and reports counts and mine', async () => {
    const s = await addStory(source, 'Gemini 4 ships', { now: NOW });
    let tap = 0;
    const react = (deviceId: string, emoji: 'fire' | 'brain', on: boolean, nickname = 'Asha') =>
      setReaction({
        clusterId: s.id,
        deviceId,
        nickname,
        emoji,
        on,
        now: new Date(NOW.getTime() + ++tap * 1000),
      });

    await react(DEV_A, 'fire', true);
    await react(DEV_A, 'fire', true); // a double tap changes nothing
    await react(DEV_A, 'brain', true);
    const state = await react(DEV_B, 'fire', true, 'Ravi');
    expect(state).toEqual({ counts: { fire: 2, brain: 1 }, mine: ['fire'] });
    // The order of `counts` follows REACTION_EMOJIS; only used emoji appear.
    expect(await reactionState(s.id, DEV_A)).toEqual({
      counts: { fire: 2, brain: 1 },
      mine: ['fire', 'brain'],
    });

    expect(await react(DEV_A, 'fire', false)).toEqual({
      counts: { fire: 1, brain: 1 },
      mine: ['brain'],
    });
    expect(await react(DEV_A, 'fire', false)).toEqual({
      counts: { fire: 1, brain: 1 },
      mine: ['brain'],
    });

    // Cards and story pages carry the counts; the story page also lists who reacted.
    const found = await getStory(s.id, NOW);
    expect(found.kind === 'story' && found.story.reactions).toEqual({ fire: 1, brain: 1 });
    expect(
      found.kind === 'story' && found.story.reactors.map((r) => [r.nickname, r.emojis]),
    ).toEqual([
      ['Ravi', ['fire']],
      ['Asha', ['brain']],
    ]);
  });

  it('rejects unknown stories', async () => {
    await expect(
      setReaction({
        clusterId: '00000000-0000-4000-8000-000000000009',
        deviceId: DEV_A,
        nickname: null,
        emoji: 'eyes',
        on: true,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('reactorsOf', () => {
  it('groups by device with the latest nickname, newest first', async () => {
    const s = await addStory(source, 'Story', { now: NOW });
    await getDb()
      .insert(reactions)
      .values([
        {
          clusterId: s.id,
          deviceId: DEV_A,
          nickname: 'A-old',
          emoji: 'eyes',
          createdAt: hoursAgo(5),
        },
        {
          clusterId: s.id,
          deviceId: DEV_A,
          nickname: 'Asha',
          emoji: 'fire',
          createdAt: hoursAgo(1),
        },
        {
          clusterId: s.id,
          deviceId: DEV_B,
          nickname: null,
          emoji: 'brain',
          createdAt: hoursAgo(3),
        },
      ]);
    expect(await reactorsOf(s.id)).toEqual([
      { nickname: 'Asha', emojis: ['fire', 'eyes'], at: hoursAgo(1).toISOString() },
      { nickname: null, emojis: ['brain'], at: hoursAgo(3).toISOString() },
    ]);
  });
});

describe('groupPicks / shareHistory / purge', () => {
  it('ranks stories by reactors in the last 48 h and lists shares newest first', async () => {
    const hot = await addStory(source, 'Most reacted', { now: NOW });
    const warm = await addStory(source, 'Some reactions', { now: NOW });
    const old = await addStory(source, 'Reacted long ago', { now: NOW, hoursOld: 80 });
    await getDb()
      .insert(reactions)
      .values([
        {
          clusterId: hot.id,
          deviceId: DEV_A,
          nickname: 'Asha',
          emoji: 'fire',
          createdAt: hoursAgo(2),
        },
        {
          clusterId: hot.id,
          deviceId: DEV_A,
          nickname: 'Asha',
          emoji: 'brain',
          createdAt: hoursAgo(2),
        },
        {
          clusterId: hot.id,
          deviceId: DEV_B,
          nickname: 'Ravi',
          emoji: 'fire',
          createdAt: hoursAgo(1),
        },
        {
          clusterId: warm.id,
          deviceId: DEV_B,
          nickname: 'Ravi',
          emoji: 'eyes',
          createdAt: hoursAgo(3),
        },
        {
          clusterId: old.id,
          deviceId: DEV_A,
          nickname: 'Asha',
          emoji: 'fire',
          createdAt: hoursAgo(60),
        },
      ]);
    const picks = await groupPicks({ now: NOW });
    expect(picks.map((p) => [p.story.title, p.reactors])).toEqual([
      ['Most reacted', 2],
      ['Some reactions', 1],
    ]);
    expect(picks[0]?.story.reactions).toEqual({ fire: 2, brain: 1 });

    await getDb()
      .insert(shares)
      .values([
        { clusterId: hot.id, nickname: 'Asha', channel: 'whatsapp', sharedAt: hoursAgo(4) },
        { clusterId: warm.id, nickname: null, channel: 'bot', sharedAt: hoursAgo(1) },
      ]);
    const history = await shareHistory();
    expect(history.map((h) => [h.title, h.nickname, h.channel])).toEqual([
      ['Some reactions', null, 'bot'],
      ['Most reacted', 'Asha', 'whatsapp'],
    ]);
    expect((await shareHistory({ before: hoursAgo(2) })).map((h) => h.title)).toEqual([
      'Most reacted',
    ]);

    expect(await purgeByNickname('  asha ')).toEqual({ reactions: 3, shares: 1 });
    expect(await purgeByNickname('')).toEqual({ reactions: 0, shares: 0 });
    expect(await getDb().select().from(reactions)).toHaveLength(2);
  });
});
