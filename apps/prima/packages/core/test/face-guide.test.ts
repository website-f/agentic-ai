// Live face guide on the phone (9 Dec 2026, "much better and faster detecting faces"): the phone only decides when a
// picture is clear enough to take; the match is still judged by the server. Synthetic numbers only, no real faces.
import { describe, expect, it } from 'vitest';
import {
  FACE_DESCRIPTOR_LEN,
  FACE_MIN_LIGHT,
  FACE_MIN_WIDTH_SHARE,
  FACE_PHONE_TURN_MARGIN,
  averageDescriptor,
  faceGuide,
  faceStepMet,
  judgeFaceFrames,
  type FaceStep,
} from '../src';

describe('Live face guide', () => {
  const clear = { faces: 1, widthShare: 0.35, light: 120 };

  it('says what to fix before a picture is taken', () => {
    expect(faceGuide(clear)).toBe('ok');
    expect(faceGuide({ ...clear, faces: 0 })).toBe('none');
    expect(faceGuide({ ...clear, faces: 2 })).toBe('many');
    expect(faceGuide({ ...clear, widthShare: FACE_MIN_WIDTH_SHARE - 0.01 })).toBe('far');
    expect(faceGuide({ ...clear, light: FACE_MIN_LIGHT - 1 })).toBe('dark');
    // Two faces is said before distance or light: the person must be alone first.
    expect(faceGuide({ faces: 2, widthShare: 0.1, light: 10 })).toBe('many');
  });

  it('takes a challenge picture only once the turn is clearly made, so the server agrees with it', () => {
    const m = FACE_PHONE_TURN_MARGIN;
    // Just past the server's line: the server would pass it, the phone waits a little more.
    expect(faceStepMet('left', 0.17)).toBe(true);
    expect(faceStepMet('left', 0.17, m)).toBe(false);
    expect(faceStepMet('left', 0.2, m)).toBe(true);
    expect(faceStepMet('right', -0.2, m)).toBe(true);
    expect(faceStepMet('right', 0.2, m)).toBe(false);
    expect(faceStepMet('centre', 0.05, m)).toBe(true);
    expect(faceStepMet('centre', 0.09, m)).toBe(false);
    // Every picture the phone would take, the server passes.
    const steps: FaceStep[] = ['centre', 'left', 'centre', 'right'];
    for (const turn of [-0.4, -0.2, -0.05, 0, 0.05, 0.2, 0.4])
      for (const step of steps) if (faceStepMet(step, turn, m)) expect(faceStepMet(step, turn)).toBe(true);
    const d = Array.from({ length: FACE_DESCRIPTOR_LEN }, (_, i) => Math.sin(i + 1) / 10);
    const v = judgeFaceFrames(
      steps,
      [0, 0.2, 0, -0.2].map((turn) => ({ descriptor: d, turn, faces: 1 })),
      d,
    );
    expect(v.live).toBe(true);
  });

  it('averages a few clear pictures into steadier face numbers', () => {
    const a = Array.from({ length: FACE_DESCRIPTOR_LEN }, () => 0.1);
    const b = Array.from({ length: FACE_DESCRIPTOR_LEN }, () => 0.3);
    expect(averageDescriptor([a, b])).toEqual(Array.from({ length: FACE_DESCRIPTOR_LEN }, () => 0.2));
    // Broken numbers are left out; nothing usable gives nothing.
    expect(averageDescriptor([a, [1, 2, 3]])).toEqual(a);
    expect(averageDescriptor([])).toEqual([]);
    expect(averageDescriptor([[Number.NaN]])).toEqual([]);
  });
});
