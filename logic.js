// Analog Remote: pure engine/data logic (no DOM), exercised by Vitest against Luna.MockEngine.

const AddOnLogic = {
  /** LUNA-style channel meter dB scale, top to bottom, ending at -∞ (-144 dB). */
  METER_SCALE_DB: [0, -3, -6, -9, -12, -15, -18, -21, -27, -36, -46, -60, -144],

  /**
   * Where a dB value sits on the meter, 0 (bottom) to 1 (top).
   * Like LUNA's strip meter: the top 60% carries 0..-24 dB, the next 35% carries -24..-60 dB
   * and the bottom 5% is below -60 dB (the ∞ mark).
   */
  meterDbToPosition(db) {
    if (!Number.isFinite(db) || db <= -144) return 0;
    if (db >= 0) return 1;
    if (db >= -24) return 1 - (-db / 24) * 0.6;
    if (db >= -60) return 0.4 - ((-db - 24) / 36) * 0.35;
    return 0.05 - ((-db - 60) / 84) * 0.05;
  },

  /** dB value at a 0..1 meter level (the meter's 0..1 display taper). */
  meterLevelToDb(level) {
    const l = Math.max(0, Math.min(1, Number(level) || 0));
    if (l <= 0) return -Infinity;
    if (l >= 1) return 0;
    if (l >= 0.4) return -((1 - l) / 0.6) * 24;
    if (l >= 0.05) return -24 - ((0.4 - l) / 0.35) * 36;
    return -60 - ((0.05 - l) / 0.05) * 84;
  },

  /** Tick marks for the LUNA-style meter: dB value, label (no minus sign, as in LUNA) and top offset in %. */
  meterScaleMarks() {
    return AddOnLogic.METER_SCALE_DB.map((db) => ({
      db,
      label: db <= -144 ? '∞' : String(Math.abs(db)),
      top: Math.round((1 - AddOnLogic.meterDbToPosition(db)) * 10000) / 100,
    }));
  },

  /** Format transport state for the console meter bridge. */
  transportState(transport) {
    const loc = transport.location.value;
    const barBeat = loc?.bar_beat;
    const parts = barBeat ? Luna.formatBarBeat(barBeat).split('|') : null;
    return {
      bar: parts ? parts[0].padStart(3, '0') : '---',
      beat: parts ? parts[1] : '-',
      tick: parts ? parts[2] : '---',
      bpm: transport.tempo.value ? `${Math.round(transport.tempo.value * 10) / 10} BPM` : '-- BPM',
      timeSig: transport.timeSignature.value
        ? Luna.formatTimeSignature(transport.timeSignature.value)
        : '-/-',
      playing: transport.playing.value === true,
      recording: transport.recordEnabled.value === true,
      looping: transport.looping.value === true,
    };
  },

  /** Convert engine ARGB integer to CSS hex color. */
  cssColor(argb) {
    return typeof argb === 'number' ? `#${(argb & 0xffffff).toString(16).padStart(6, '0')}` : '#c49347';
  },

  /** Return all user-visible tracks followed by buses. */
  allChannels(session) {
    if (!session) return [];
    return [...session.visibleTracks, ...session.buses.items];
  },

  /** Return loaded insert/effect slots on a channel. */
  insertedEffects(ch) {
    if (!ch?.effects?.items) return [];
    return ch.effects.items.filter((fx) => Boolean(fx.pluginId?.value));
  },

  /** Summarize an effect slot for UI or testing. */
  effectSummary(fx, luna) {
    const id = fx.pluginId?.value ?? '';
    const catalogName = luna?.plugins?.byId?.(id)?.name;
    return {
      id: fx.id,
      pluginId: id,
      name: fx.pluginName?.value || catalogName || id || 'Plugin',
      slot: fx.insertType?.value ?? fx.id,
      bypassed: fx.bypassed?.value === true,
      preset: fx.presetName?.value ?? '',
    };
  },

  /** Summarize one track or bus into a plain object for rendering or testing. */
  channelRow(ch) {
    const isBus = ch instanceof Luna.Bus;
    const kind = isBus
      ? (ch.isMaster ? 'MASTER' : (ch.busType.value ?? 'BUS').toUpperCase())
      : (ch.trackType.value ?? 'AUDIO').toUpperCase();
    return {
      id: ch.id,
      name: ch.name.value ?? ch.id,
      kind,
      isTrack: !isBus,
      color: AddOnLogic.cssColor(ch.color.value),
      gainDisplay: ch.gain?.display.value ?? '0.0',
      muted: Boolean(ch.mute?.on),
      soloed: Boolean(ch.solo?.on),
      armed: !isBus && ch.recordEnabled?.value === true,
      inputMon: !isBus && ch.inputMonitor?.value === true,
      fxCount: AddOnLogic.insertedEffects(ch).length,
    };
  },

  /** Filter channels by search text and mode ('all' | 'armed' | 'muted'). */
  filterChannels(session, query = '', mode = 'all') {
    const q = query.trim().toLowerCase();
    return AddOnLogic.allChannels(session)
      .map((ch) => AddOnLogic.channelRow(ch))
      .filter((row) => {
        if (q && !row.name.toLowerCase().includes(q) && !row.kind.toLowerCase().includes(q)) {
          return false;
        }
        if (mode === 'armed') return row.armed;
        if (mode === 'muted') return row.muted;
        return true;
      });
  },

  /** Clear all active record arms in one undo step. */
  async clearAllArms(session) {
    await session.transaction('Disarm all tracks', async () => {
      for (const t of session.visibleTracks) {
        if (t.recordEnabled.value === true) await t.recordEnabled.set(false);
      }
    });
  },

  /** Clear all active mutes in one undo step. */
  async unmuteAll(session) {
    await session.transaction('Unmute all channels', async () => {
      for (const ch of AddOnLogic.allChannels(session)) {
        if (ch.mute?.on) await ch.mute.real.set(false);
      }
    });
  },

  /** Detect FX processor category from plugin name and parameter names. */
  classifyEffect(name = '', params = []) {
    const n = String(name).toLowerCase();
    const pNames = params.map((p) => String(p?.name?.value ?? p?.id ?? '').toLowerCase());
    const joined = pNames.join(' | ');

    if (/channel\s*strip|ssl\s*e|api\s*vision|88rs|neve\s*88|avalon|vt-?737|voxbox|omni\s*channel/.test(n)) {
      return 'channel-strip';
    }
    const hasDyn = /\b(cmp|comp|dyn|gate|exp|thresh|ratio)\b/.test(joined);
    const hasEq = /\b(eq|hp\s*freq|lp\s*freq|lf|lmf|hmf|hf|bell|shelf|dip|peak)\b/.test(joined);
    if (hasDyn && hasEq && pNames.length >= 8) {
      return 'channel-strip';
    }

    if (/\beq\b|equaliz|hitsville|pultec|eqp-?1|meq-?5|1073|1081|550|560|cambridge|massive\s*passive|baxandall/.test(n)) {
      return 'eq';
    }
    if (/comp|limit|1176|la-?2a|la-?3a|fairchild|distressor|2500|dbx\s*160|ssl\s*g|bus\s*comp|vari-?mu|shadow\s*hills|tube-?tech|cl\s*1b|puigchild/.test(n)) {
      return 'compressor';
    }
    if (/verb|delay|echo|space|plate|hall|room|chamber|spring|lexicon|224|480|galaxy|ep-?34|re-?201|brigade|dimension/.test(n)) {
      return 'reverb-delay';
    }
    if (/tape|studer|atr|ampex|oxide|saturat|preamp|console|drive|tube|thermionic|vulture|verve|decapi/.test(n)) {
      return 'saturation';
    }

    // Fallback: infer from parameter distribution.
    const eqHits = pNames.filter((p) => /\b(freq|gain|q|dip|pk|peak|shelf|bell|hpf|lpf|hp|lp|low|mid|high)\b|^[lr]\d+-/.test(p)).length;
    const dynHits = pNames.filter((p) => /\b(thresh|ratio|attack|release|makeup|knee|reduction|gate|comp|cmp|dyn)\b/.test(p)).length;
    const timeHits = pNames.filter((p) => /\b(decay|pre-?delay|predelay|feedback|size|damping|time|mix|wet|dry)\b/.test(p)).length;
    const satHits = pNames.filter((p) => /\b(drive|bias|ips|cal|sat|harmonics|preamp)\b/.test(p)).length;

    if (eqHits >= 3 && eqHits >= dynHits) return 'eq';
    if (dynHits >= 3) return 'compressor';
    if (timeHits >= 3) return 'reverb-delay';
    if (satHits >= 2) return 'saturation';
    return 'fx';
  },

  /** Return display metadata for an FX category. */
  effectCategoryMeta(category) {
    const map = {
      'channel-strip': { label: 'CHANNEL STRIP', badgeClass: 'cat-strip' },
      eq: { label: 'EQUALIZER', badgeClass: 'cat-eq' },
      compressor: { label: 'DYNAMICS / COMP', badgeClass: 'cat-comp' },
      'reverb-delay': { label: 'TIME / SPACE', badgeClass: 'cat-space' },
      saturation: { label: 'TAPE / SAT', badgeClass: 'cat-sat' },
      fx: { label: 'PROCESSOR', badgeClass: 'cat-fx' },
    };
    return map[category] ?? map.fx;
  },

  /** Decide best hardware widget ('toggle' | 'segmented' | 'knob') for a Control. */
  classifyControlWidget(param) {
    if (!param) return 'knob';
    if (param.isSwitch === true) return 'toggle';
    const disp = param.displayValues?.value;
    const steps = param.numSteps?.value ?? 0;
    const discrete = param.discrete?.value === true;

    if (Array.isArray(disp) && disp.length === 2) return 'toggle';
    if (discrete && steps === 2) return 'toggle';

    if (Array.isArray(disp) && disp.length >= 3 && disp.length <= 5) return 'segmented';
    if (discrete && steps >= 3 && steps <= 5) return 'segmented';

    return 'knob';
  },

  /** Group effect parameters into logical hardware sections based on FX category. */
  groupEffectParams(category, params = []) {
    const items = params.map((param) => ({
      param,
      name: String(param?.name?.value ?? param?.id ?? ''),
      widget: AddOnLogic.classifyControlWidget(param),
    }));

    const makeBuckets = (defs) => {
      const buckets = defs.map((d) => ({ id: d.id, title: d.title, items: [] }));
      const fallback = buckets[buckets.length - 1];
      for (const item of items) {
        const target = defs.slice(0, -1).find((d) => d.match.test(item.name));
        (target ? buckets.find((b) => b.id === target.id) : fallback).items.push(item);
      }
      return buckets.filter((b) => b.items.length > 0);
    };

    if (category === 'channel-strip') {
      return makeBuckets([
        { id: 'input', title: 'INPUT & FILTERS', match: /\b(input|in\s*gain|trim|phase|polarity|pad|hp|lp|hpf|lpf|filter|pre)\b/i },
        { id: 'dyn', title: 'DYNAMICS / COMP & GATE', match: /\b(cmp|comp|dyn|exp|gate|thresh|ratio|attack|release|link|select|sc|makeup)\b/i },
        { id: 'eq', title: 'EQ SECTION', match: /\b(eq|lf|lmf|hmf|hf|low|mid|high|freq|q|bell|shelf|dip|pk|peak|byp)\b/i },
        { id: 'other', title: 'OUTPUT & MISC', match: /.*/ },
      ]);
    }

    if (category === 'eq') {
      return makeBuckets([
        { id: 'global', title: 'GLOBAL & FILTERS', match: /\b(ctrl|link|byp|bypass|speed|filter|hp|lp|hpf|lpf|in|out|output|trim)\b/i },
        { id: 'b1', title: 'BAND 1 / LOW', match: /^(l1|r1|b1)\b|\b(lf|low|band\s*1)\b/i },
        { id: 'b2', title: 'BAND 2 / LO-MID', match: /^(l2|r2|b2)\b|\b(lmf|lo-?mid|band\s*2)\b/i },
        { id: 'b3', title: 'BAND 3 / HI-MID', match: /^(l3|r3|b3)\b|\b(hmf|hi-?mid|band\s*3)\b/i },
        { id: 'b4', title: 'BAND 4 / HIGH', match: /^(l4|r4|b4)\b|\b(hf|high|band\s*4)\b/i },
        { id: 'other', title: 'ADDITIONAL BANDS', match: /.*/ },
      ]);
    }

    if (category === 'compressor') {
      return makeBuckets([
        { id: 'main', title: 'LEVEL & THRESHOLD', match: /\b(input|thresh|peak|reduction|makeup|output|gain|mix|wet|dry)\b/i },
        { id: 'timing', title: 'RATIO & TIMING', match: /\b(ratio|attack|release|knee|auto|sc|link|mode|bypass|in)\b/i },
        { id: 'other', title: 'OTHER CONTROLS', match: /.*/ },
      ]);
    }

    if (category === 'reverb-delay') {
      return makeBuckets([
        { id: 'time', title: 'TIME & DECAY', match: /\b(time|decay|size|predelay|pre-delay|feedback|tempo|sync)\b/i },
        { id: 'tone', title: 'TONE & MIX', match: /\b(mix|wet|dry|damp|hi|lo|eq|mod|depth|rate|output|bypass|in)\b/i },
        { id: 'other', title: 'OTHER CONTROLS', match: /.*/ },
      ]);
    }

    if (category === 'saturation') {
      return makeBuckets([
        { id: 'drive', title: 'DRIVE & CHARACTER', match: /\b(input|drive|sat|ips|bias|cal|eq|tone|harmonics)\b/i },
        { id: 'out', title: 'OUTPUT & MIX', match: /\b(output|trim|mix|bypass|in|link)\b/i },
        { id: 'other', title: 'OTHER CONTROLS', match: /.*/ },
      ]);
    }

    // Generic fallback: separate switches/modes from continuous knobs
    const switches = items.filter((i) => i.widget !== 'knob');
    const knobs = items.filter((i) => i.widget === 'knob');
    const groups = [];
    if (switches.length > 0) groups.push({ id: 'switches', title: 'SWITCHES & MODES', items: switches });
    if (knobs.length > 0) groups.push({ id: 'knobs', title: 'PARAMETERS', items: knobs });
    return groups;
  },
};

globalThis.AddOnLogic = AddOnLogic;
