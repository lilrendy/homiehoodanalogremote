// Runs against Luna.MockEngine: no LUNA needed. `npm test`.
import { describe, expect, it } from 'vitest';
import { Luna } from '@uaudio/luna-builder-sdk';

globalThis.Luna = Luna;
await import('../logic.js');
const logic = globalThis.AddOnLogic;

async function connected() {
  const engine = new Luna.MockEngine();
  engine.addSession('abc', { name: 'Studio Mix', tracks: ['Lead Vox', 'Bass DI', 'Drums Bus'] });
  await engine.settled();
  const luna = await Luna.connect({ port_: engine.port() });
  const session = await luna.session();
  await Promise.all(session.tracks.items.map((t) => t.loadStrip()));
  return { engine, luna, session };
}

describe('Analog Remote', () => {
  it('formats transport state for the analog meter bridge', async () => {
    const { engine, session } = await connected();
    expect(logic.transportState(session.transport)).toMatchObject({
      bar: '001',
      beat: '1',
      tick: '000',
      playing: false,
      recording: false,
    });
    engine.setValue('/sessions/abc', 'location', {
      tick: Luna.TICKS_PER_BEAT * 5,
      bar_beat: { bar: 15, beat: 2, tick: Luna.TICKS_PER_BEAT * 0.04 },
    });
    await engine.settled();
    expect(logic.transportState(session.transport)).toMatchObject({
      bar: '015',
      beat: '2',
      tick: '038',
    });
  });

  it('filters channels by search query and mute/arm mode', async () => {
    const { engine, session } = await connected();
    await session.tracks.byId('Lead Vox').mute.toggle();
    await session.tracks.byId('Bass DI').recordEnabled.set(true);
    await engine.settled();

    expect(logic.filterChannels(session, 'vox', 'all').map((r) => r.name)).toEqual(['Lead Vox']);
    expect(logic.filterChannels(session, '', 'muted').map((r) => r.name)).toEqual(['Lead Vox']);
    expect(logic.filterChannels(session, '', 'armed').map((r) => r.name)).toEqual(['Bass DI']);
  });

  it('unmutes all channels in a single undo transaction', async () => {
    const { engine, session } = await connected();
    await session.tracks.byId('Lead Vox').mute.toggle();
    await session.tracks.byId('Bass DI').mute.toggle();
    await engine.settled();

    await logic.unmuteAll(session);
    await engine.settled();

    expect(logic.filterChannels(session, '', 'muted')).toEqual([]);
    expect(engine.transactions).toEqual(['begin', 'commit']);
  });

  it('classifies FX processors by plugin name and parameter signature', () => {
    expect(logic.classifyEffect('UAD SSL E Channel Strip Legacy', [])).toBe('channel-strip');
    expect(logic.classifyEffect('UAD Hitsville EQ Mastering', [])).toBe('eq');
    expect(logic.classifyEffect('UAD 1176LN Rev E', [])).toBe('compressor');
    expect(logic.classifyEffect('UAD Lexicon 224', [])).toBe('reverb-delay');
    expect(logic.classifyEffect('UAD Studer A800', [])).toBe('saturation');

    const unknownEqParams = [
      { name: { value: 'Low Gain' } },
      { name: { value: 'Low Freq' } },
      { name: { value: 'High Gain' } },
      { name: { value: 'HPF' } },
    ];
    expect(logic.classifyEffect('Custom Unit', unknownEqParams)).toBe('eq');
  });

  it('maps parameters to toggle, segmented, or knob widgets and groups them', () => {
    const toggleParam = { id: 'p1', name: { value: 'Filter' }, isSwitch: true };
    const twoStepParam = { id: 'p2', name: { value: 'L1-Dip/Pk' }, discrete: { value: true }, numSteps: { value: 2 }, displayValues: { value: ['Dip', 'Peak'] } };
    const segParam = { id: 'p3', name: { value: 'CMP Ratio' }, discrete: { value: true }, numSteps: { value: 4 }, displayValues: { value: ['2:1', '4:1', '8:1', '20:1'] } };
    const knobParam = { id: 'p4', name: { value: 'L1-Freq' }, discrete: { value: false }, numSteps: { value: 0 } };

    expect(logic.classifyControlWidget(toggleParam)).toBe('toggle');
    expect(logic.classifyControlWidget(twoStepParam)).toBe('toggle');
    expect(logic.classifyControlWidget(segParam)).toBe('segmented');
    expect(logic.classifyControlWidget(knobParam)).toBe('knob');

    const eqGroups = logic.groupEffectParams('eq', [toggleParam, twoStepParam, knobParam]);
    expect(eqGroups.map((g) => g.id)).toEqual(['global', 'b1']);
    expect(eqGroups[1].items.map((i) => i.name)).toEqual(['L1-Dip/Pk', 'L1-Freq']);

    const stripGroups = logic.groupEffectParams('channel-strip', [
      { id: 'i1', name: { value: 'Input' } },
      segParam,
      { id: 'e1', name: { value: 'HF Gain' } },
    ]);
    expect(stripGroups.map((g) => g.id)).toEqual(['input', 'dyn', 'eq']);
  });
});
