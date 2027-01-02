import { expect, test } from 'vitest';
import { moveOf, walkInput, walkStep } from './walk-input';

test('pohyb se při přerušení vstupu zastaví celý a směr odpovídá pohledu', () => {
  let calls = 0;
  const off = walkInput.subscribe(() => calls++);
  walkInput.press(moveOf('KeyW')!);
  walkInput.press('turnLeft');
  const s = walkStep(walkInput.held, 90, 1.4, 0.1);
  expect(s.delta.x).toBeCloseTo(0, 9);
  expect(s.delta.y).toBeCloseTo(140, 9);
  expect(s.turnDeg).toBeCloseTo(-7.5, 9);
  walkInput.stop();
  expect(walkInput.held.size).toBe(0);
  expect(walkStep(walkInput.held, 90, 1.4, 0.1).delta).toEqual({ x: 0, y: 0 });
  expect(calls).toBe(3);
  off();
  // šikmo se nechodí rychleji
  const d = walkStep(new Set(['forward', 'right'] as const), 0, 1, 1).delta;
  expect(Math.hypot(d.x, d.y)).toBeCloseTo(1000, 6);
});
