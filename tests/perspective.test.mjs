import assert from 'node:assert/strict';
import {
  HOT_SEAT_PERSPECTIVE_DELAY_MS,
  HotSeatPerspectiveHandoff,
  boardOrientation,
  usesHotSeatPerspective,
  viewingSide,
} from '../src/perspective.ts';

let checks = 0;
function check(name, run) {
  run();
  checks += 1;
  console.log(`ok ${checks} - ${name}`);
}

const setup = (w, b) => ({ w: { kind: w }, b: { kind: b } });

function fakeScheduler() {
  let nextId = 1;
  const tasks = new Map();
  return {
    scheduler: {
      setTimeout(callback, delayMs) {
        const id = nextId++;
        tasks.set(id, { callback, delayMs });
        return id;
      },
      clearTimeout(id) {
        tasks.delete(id);
      },
    },
    pendingDelays() {
      return [...tasks.values()].map((task) => task.delayMs);
    },
    fireAll() {
      for (const [id, task] of [...tasks]) {
        tasks.delete(id);
        task.callback();
      }
    },
  };
}

check('AI vs AI always keeps the white perspective on both turns', () => {
  const bothAi = setup('ai', 'ai');
  assert.equal(viewingSide(bothAi, 'w'), 'w');
  assert.equal(viewingSide(bothAi, 'b'), 'w');
  assert.equal(boardOrientation(bothAi), 'white');
});

check('one human always sees their own side and orientation', () => {
  const humanWhite = setup('human', 'ai');
  assert.equal(viewingSide(humanWhite, 'w'), 'w');
  assert.equal(viewingSide(humanWhite, 'b'), 'w');
  assert.equal(boardOrientation(humanWhite), 'white');

  const humanBlack = setup('ai', 'human');
  assert.equal(viewingSide(humanBlack, 'w'), 'b');
  assert.equal(viewingSide(humanBlack, 'b'), 'b');
  assert.equal(boardOrientation(humanBlack), 'black');
});

check('two humans follow the side to move for the hot-seat fog view', () => {
  const hotSeat = setup('human', 'human');
  assert.equal(viewingSide(hotSeat, 'w'), 'w');
  assert.equal(viewingSide(hotSeat, 'b'), 'b');
  assert.equal(boardOrientation(hotSeat), 'white');
});

check('the pre-game preview uses white until a game setup is active', () => {
  assert.equal(viewingSide(null, 'b'), 'w');
  assert.equal(boardOrientation(null), 'white');
});

check('only human-vs-human play uses the hot-seat perspective handoff', () => {
  assert.equal(usesHotSeatPerspective(setup('human', 'human')), true);
  assert.equal(usesHotSeatPerspective(setup('human', 'ai')), false);
  assert.equal(usesHotSeatPerspective(setup('ai', 'human')), false);
  assert.equal(usesHotSeatPerspective(setup('ai', 'ai')), false);
  assert.equal(usesHotSeatPerspective(null), false);
});

check('a completed hot-seat move holds the mover view for exactly 800 ms before switching', () => {
  assert.equal(HOT_SEAT_PERSPECTIVE_DELAY_MS, 800);
  const clock = fakeScheduler();
  const handoff = new HotSeatPerspectiveHandoff(clock.scheduler);
  const hotSeat = setup('human', 'human');
  let switches = 0;

  assert.equal(handoff.holdMover(hotSeat, 'w', () => { switches += 1; }), true);
  assert.equal(handoff.switching, true);
  assert.deepEqual(clock.pendingDelays(), [800]);
  assert.equal(handoff.view(hotSeat, 'b'), 'w', 'White must still see the completed move while Black is to move');
  assert.equal(switches, 0);

  clock.fireAll();
  assert.equal(switches, 1);
  assert.equal(handoff.switching, false);
  assert.equal(handoff.view(hotSeat, 'b'), 'b');
  assert.deepEqual(clock.pendingDelays(), []);
});

check('AI games switch immediately and cancellation discards an obsolete handoff', () => {
  const clock = fakeScheduler();
  const handoff = new HotSeatPerspectiveHandoff(clock.scheduler);
  const humanAi = setup('human', 'ai');
  let switches = 0;

  assert.equal(handoff.holdMover(humanAi, 'w', () => { switches += 1; }), false);
  assert.equal(handoff.switching, false);
  assert.equal(handoff.view(humanAi, 'b'), 'w');
  assert.deepEqual(clock.pendingDelays(), []);

  const hotSeat = setup('human', 'human');
  assert.equal(handoff.holdMover(hotSeat, 'w', () => { switches += 1; }), true);
  assert.equal(handoff.holdMover(hotSeat, 'b', () => { switches += 1; }), true);
  assert.deepEqual(clock.pendingDelays(), [800], 'a newer move replaces the previous timer');
  assert.equal(handoff.view(hotSeat, 'w'), 'b');

  handoff.cancel();
  assert.equal(handoff.switching, false);
  assert.deepEqual(clock.pendingDelays(), []);
  clock.fireAll();
  assert.equal(switches, 0);
  assert.equal(handoff.view(hotSeat, 'w'), 'w');
});

console.log(`\n${checks} perspective checks passed`);
