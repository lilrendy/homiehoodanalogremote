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

  it('places the LUNA meter dB scale from 0 dB at the top to ∞ at the bottom', () => {
    const marks = logic.meterScaleMarks();
    expect(marks.map((m) => m.label)).toEqual(['0', '3', '6', '9', '12', '15', '18', '21', '27', '36', '46', '60', '∞']);
    expect(marks[0].top).toBe(0);
    expect(marks[marks.length - 1].top).toBe(100);
    for (let i = 1; i < marks.length; i++) {
      expect(marks[i].top).toBeGreaterThan(marks[i - 1].top);
      expect(marks[i].top - marks[i - 1].top).toBeGreaterThanOrEqual(4.5);
    }
    expect(logic.meterDbToPosition(6)).toBe(1);
    expect(logic.meterDbToPosition(-24)).toBeCloseTo(0.4, 6);
    expect(logic.meterDbToPosition(-60)).toBeCloseTo(0.05, 6);
    expect(logic.meterDbToPosition(-Infinity)).toBe(0);
    for (const db of [0, -3, -12, -24, -46, -60, -100]) {
      expect(logic.meterLevelToDb(logic.meterDbToPosition(db))).toBeCloseTo(db, 6);
    }
    expect(logic.meterLevelToDb(0)).toBe(-Infinity);
    expect(logic.meterLevelToDb(1.5)).toBe(0);
  });

  it('subscribes to channel meters and reads level, peak and clip on each push', async () => {
    const { engine, session } = await connected();
    const track = session.tracks.byId('Lead Vox');
    const bus = session.buses.items[0];
    const pushes = [];
    const capture = (ch) => () => pushes.push({
      path: ch.meter.path,
      level: ch.meter.level.value,
      peak: ch.meter.peak.value,
      clip: ch.meter.clip.value,
    });
    const releases = [track.meter.onChange(capture(track)), bus.meter.onChange(capture(bus))];

    const lastPush = (ch) => pushes.filter((p) => p.path === ch.meter.path).at(-1);

    engine.setValue(track.meter.path, 'level', [0.5]);
    await engine.settled();
    await new Promise((r) => setTimeout(r, 80));
    expect(lastPush(track)).toMatchObject({ level: [0.5] });

    engine.setValue(track.meter.path, 'level', [0.4]);
    engine.setValue(track.meter.path, 'peak', [0.8]);
    engine.setValue(track.meter.path, 'clip', [1]);
    await engine.settled();
    await new Promise((r) => setTimeout(r, 80));
    expect(lastPush(track)).toMatchObject({ level: [0.4], peak: [0.8], clip: [1] });

    engine.setValue(bus.meter.path, 'peak', [0.9, 0.6]);
    engine.setValue(bus.meter.path, 'level', [0.25, 0.75]);
    await engine.settled();
    await new Promise((r) => setTimeout(r, 80));
    expect(lastPush(bus)).toMatchObject({ level: [0.25, 0.75], peak: [0.9, 0.6] });

    for (const release of releases) release();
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
