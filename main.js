// Analog Remote: DOM & LUNA SDK wiring. Supports both LUNA desktop window and LAN remote device.

const $ = (id) => document.getElementById(id);

(async () => {
  const statusEl = $('conn-status');
  const setStatus = (text, state = 'ok') => {
    statusEl.textContent = text;
    statusEl.dataset.state = state;
  };
  const report = (e) => setStatus(String(e?.message || e), 'err');

  if (Luna.addOnTarget?.() === 'remote') {
    document.body.classList.add('is-remote');
  }

  let luna;
  for (;;) {
    try {
      luna = await Luna.connect();
      break;
    } catch (e) {
      setStatus(e instanceof Luna.NotRunning ? 'Waiting for LUNA…' : String(e?.message || e), 'warn');
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  Luna.bindShortcuts(luna, { onError: report });

  luna.status.onChange(() => {
    const ok = luna.status.value === 'connected';
    setStatus(ok ? 'ONLINE' : 'RECONNECTING…', ok ? 'ok' : 'warn');
  });

  let page = new Luna.Bindings();
  let strips = new Luna.Bindings();
  let fxBindings = new Luna.Bindings();
  let builtSession = null;
  let currentSession = null;
  let selectedFxChannelId = null;
  let searchQuery = '';
  let filterMode = 'all';

  const shortcuts = new Luna.Shortcuts(luna);
  $('btn-undo').onclick = () => shortcuts.run('undo').catch(report);
  $('btn-redo').onclick = () => shortcuts.run('redo').catch(report);

  $('search-input').oninput = (e) => {
    searchQuery = e.target.value;
    void strips.whenIdle(renderMixer);
  };

  for (const btn of document.querySelectorAll('.filter-pill[data-filter]')) {
    btn.onclick = () => {
      filterMode = btn.dataset.filter;
      for (const b of document.querySelectorAll('.filter-pill[data-filter]')) {
        b.classList.toggle('active', b === btn);
      }
      void strips.whenIdle(renderMixer);
    };
  }

  $('fx-close').onclick = () => {
    selectedFxChannelId = null;
    $('fx-drawer').classList.remove('open');
    fxBindings.clear();
    updateFxHighlights();
  };

  function updateFxHighlights() {
    for (const el of document.querySelectorAll('.strip')) {
      el.classList.toggle('fx-selected', el.dataset.channelId === selectedFxChannelId);
    }
  }

  function renderTransport(t) {
    const st = AddOnLogic.transportState(t);
    $('seg-bar').textContent = st.bar;
    $('seg-beat').textContent = st.beat;
    $('seg-tick').textContent = st.tick;
    $('tempo-readout').textContent = `${st.bpm} · ${st.timeSig}`;
    $('btn-play').dataset.on = String(st.playing);
    $('btn-rec').dataset.on = String(st.recording);
    $('btn-loop').dataset.on = String(st.looping);
    $('tally-rec').dataset.on = String(st.recording);
  }

  async function openFxDrawer(ch) {
    selectedFxChannelId = ch.id;
    updateFxHighlights();
    const drawer = $('fx-drawer');
    const body = $('fx-list');
    $('fx-channel-name').textContent = `${ch.name.value ?? ch.id} — FX RACK`;
    drawer.classList.add('open');

    if (fxBindings.busy) {
      void fxBindings.whenIdle(() => openFxDrawer(ch));
      return;
    }
    fxBindings.clear();

    const slots = AddOnLogic.insertedEffects(ch);
    if (slots.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'fx-empty';
      empty.textContent = 'No plugins inserted on this channel.';
      body.replaceChildren(empty);
      return;
    }

    await Promise.all(slots.map((fx) => fx.controls.load().catch(() => undefined)));
    if (selectedFxChannelId !== ch.id) return;

    const cards = slots.map((fx) => {
      const info = AddOnLogic.effectSummary(fx, luna);
      const params = fx.params ?? [];
      const category = AddOnLogic.classifyEffect(info.name, params);
      const catMeta = AddOnLogic.effectCategoryMeta(category);

      const card = document.createElement('div');
      card.className = 'fx-card';
      card.innerHTML = `
        <div class="fx-card-head">
          <div class="fx-title-wrap">
            <div class="fx-meta-row">
              <span class="fx-slot-tag">${info.slot}</span>
              <span class="fx-cat-badge ${catMeta.badgeClass}">${catMeta.label}</span>
            </div>
            <span class="fx-name"></span>
          </div>
          <button class="sw fx-bypass">IN</button>
        </div>
        <div class="fx-params"></div>
      `;
      card.querySelector('.fx-name').textContent = info.name;

      const bypBtn = card.querySelector('.fx-bypass');
      const paintBypass = () => {
        const bypassed = fx.bypassed?.value === true;
        bypBtn.textContent = bypassed ? 'BYPASS' : 'IN';
        bypBtn.dataset.bypassed = String(bypassed);
      };
      paintBypass();
      fxBindings.on(fx.bypassed, paintBypass);
      bypBtn.onclick = () => fx.setBypassed(!(fx.bypassed?.value === true)).catch(report);

      const paramsEl = card.querySelector('.fx-params');
      if (params.length === 0) {
        const none = document.createElement('div');
        none.className = 'fx-no-params';
        none.textContent = 'No automatable parameters exposed.';
        paramsEl.append(none);
      } else {
        const sections = AddOnLogic.groupEffectParams(category, params.slice(0, 48));
        for (const sec of sections) {
          const secEl = document.createElement('div');
          secEl.className = 'fx-section';
          const titleEl = document.createElement('div');
          titleEl.className = 'fx-section-title';
          titleEl.textContent = sec.title;
          secEl.append(titleEl);

          const toggles = sec.items.filter((i) => i.widget === 'toggle');
          const segs = sec.items.filter((i) => i.widget === 'segmented');
          const knobs = sec.items.filter((i) => i.widget === 'knob');

          if (toggles.length > 0) {
            const tGrid = document.createElement('div');
            tGrid.className = 'fx-toggle-grid';
            for (const { param: p, name: pName } of toggles) {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'fx-toggle-btn';
              btn.innerHTML = `<span class="fx-toggle-lbl"></span><span class="fx-toggle-val"></span>`;
              btn.querySelector('.fx-toggle-lbl').textContent = pName;
              const valSpan = btn.querySelector('.fx-toggle-val');
              const paintToggle = () => {
                const norm = p.normalized?.value ?? 0;
                const isOn = p.isSwitch ? p.on : norm >= 0.5;
                btn.dataset.on = String(Boolean(isOn));
                valSpan.textContent = p.display?.value || (isOn ? 'ON' : 'OFF');
              };
              paintToggle();
              fxBindings.on(p.normalized, paintToggle);
              fxBindings.on(p.display, paintToggle);
              btn.onclick = () => {
                if (p.isSwitch) {
                  p.real.set(!p.on).catch(report);
                } else {
                  const next = (p.normalized?.value ?? 0) >= 0.5 ? 0 : 1;
                  p.normalized.set(next).catch(report);
                }
              };
              tGrid.append(btn);
            }
            secEl.append(tGrid);
          }

          for (const { param: p, name: pName } of segs) {
            const row = document.createElement('div');
            row.className = 'fx-seg-row';
            const lbl = document.createElement('span');
            lbl.className = 'fx-seg-label';
            lbl.textContent = pName;
            const grp = document.createElement('div');
            grp.className = 'fx-seg-group';

            const labels = p.displayValues?.value?.length
              ? p.displayValues.value
              : Array.from({ length: p.numSteps?.value || 3 }, (_, idx) => String(idx + 1));
            const realVals = p.realValues?.value;

            const btns = labels.map((optLabel, idx) => {
              const b = document.createElement('button');
              b.type = 'button';
              b.className = 'fx-seg-btn';
              b.textContent = optLabel;
              b.onclick = () => {
                if (realVals && realVals[idx] !== undefined) {
                  p.real.set(realVals[idx]).catch(report);
                } else {
                  const norm = labels.length > 1 ? idx / (labels.length - 1) : 0;
                  p.normalized.set(norm).catch(report);
                }
              };
              grp.append(b);
              return b;
            });

            const paintSeg = () => {
              const curDisp = p.display?.value;
              const norm = p.normalized?.value ?? 0;
              const activeIdx = labels.indexOf(curDisp) >= 0
                ? labels.indexOf(curDisp)
                : Math.round(norm * Math.max(1, labels.length - 1));
              btns.forEach((b, idx) => { b.dataset.active = String(idx === activeIdx); });
            };
            paintSeg();
            fxBindings.on(p.normalized, paintSeg);
            fxBindings.on(p.display, paintSeg);
            row.append(lbl, grp);
            secEl.append(row);
          }

          if (knobs.length > 0) {
            const kGrid = document.createElement('div');
            kGrid.className = 'fx-knob-grid';
            const spriteType =
              category === 'eq' || (category === 'channel-strip' && sec.id === 'eq') ? 'sslish'
              : category === 'compressor' || (category === 'channel-strip' && sec.id === 'dyn') ? 'wedge'
              : (category === 'saturation' || category === 'reverb-delay') ? 'vintage'
              : 'silver';

            for (const { param: p, name: pName } of knobs) {
              const cell = document.createElement('div');
              cell.className = 'fx-knob-cell';
              cell.innerHTML = `
                <span class="fx-knob-label"></span>
                <div class="fx-knob-wrap"></div>
                <span class="fx-knob-val"></span>
              `;
              cell.querySelector('.fx-knob-label').textContent = pName;
              cell.querySelector('.fx-knob-label').title = pName;
              const knobEl = cell.querySelector('.fx-knob-wrap');
              knobEl.dataset.sprite = spriteType;
              const valEl = cell.querySelector('.fx-knob-val');

              Luna.bindDrag(knobEl, p, {
                bindings: fxBindings,
                label: pName,
                axis: 'y',
                pixelsPerUnit: 160,
                onError: report,
                render: (v) => {
                  const frame = Math.max(0, Math.min(50, Math.round(v * 50)));
                  knobEl.style.backgroundPosition = `0% ${(frame / 50) * 100}%`;
                },
              });
              const paintVal = () => { valEl.textContent = p.display?.value ?? ''; };
              paintVal();
              fxBindings.on(p.display, paintVal);
              kGrid.append(cell);
            }
            secEl.append(kGrid);
          }

          paramsEl.append(secEl);
        }
      }
      return card;
    });

    body.replaceChildren(...cards);
  }

  async function renderMixer() {
    if (!currentSession) return;
    const list = AddOnLogic.allChannels(currentSession);
    await Promise.all(list.map((ch) => ch.loadStrip().catch(() => undefined)));
    if (currentSession !== builtSession) return;
    if (strips.busy) {
      void strips.whenIdle(renderMixer);
      return;
    }
    strips.clear();

    const filteredIds = new Set(
      AddOnLogic.filterChannels(currentSession, searchQuery, filterMode).map((r) => r.id),
    );
    const visible = list.filter((ch) => filteredIds.has(ch.id));
    const consoleEl = $('console-strips');

    if (visible.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-console';
      empty.textContent = 'No channels match the current filter.';
      consoleEl.replaceChildren(empty);
      return;
    }

    consoleEl.replaceChildren(...visible.map((ch) => buildStrip(ch, strips)));
    updateFxHighlights();

    if (selectedFxChannelId) {
      const activeCh = list.find((c) => c.id === selectedFxChannelId);
      if (activeCh) void openFxDrawer(activeCh);
    }
  }

  function buildStrip(ch, group) {
    const row = AddOnLogic.channelRow(ch);
    const el = document.createElement('div');
    el.className = `strip ${row.isTrack ? 'track' : 'bus'} ${row.kind === 'MASTER' ? 'master' : ''}`;
    el.dataset.channelId = ch.id;
    el.style.setProperty('--strip-color', row.color);

    const pans = ['pan', 'pan_left', 'pan_right']
      .filter((n) => ch.main.controls.byId(n))
      .map((n) => ch.main.controls.get(n));

    el.innerHTML = `
      <div class="scribble" title=""></div>
      <div class="strip-kind">${row.kind}</div>
      <button class="sw sw-fx" title="Open Channel FX Rack">FX (${row.fxCount})</button>
      <div class="pan-section">
        <div class="pan-wrap ${pans.length > 1 ? 'stereo' : ''}"></div>
        <div class="pan-readout"></div>
      </div>
      <div class="fader-bay">
        <div class="scale-ticks">
          <span>+12</span><span>+6</span><span>0</span><span>-6</span><span>-12</span><span>-24</span><span>-∞</span>
        </div>
        <div class="fader-track-wrap">
          <input class="fader" type="range" min="0" max="1000" step="1" aria-label="Fader">
        </div>
        <div class="luna-meter">
          <div class="meter" role="img" aria-label="Level meter" title="Level meter — click to clear clip"></div>
          <div class="meter-scale" aria-hidden="true"></div>
        </div>
      </div>
      <div class="db-led"></div>
      <div class="switch-box">
        <div class="switch-row top-switches">
          ${row.isTrack ? '<button class="sw sw-arm" title="Record Arm">R</button><button class="sw sw-mon" title="Input Monitor">I</button>' : '<span class="sw-spacer"></span>'}
        </div>
        <div class="switch-row">
          <button class="sw sw-mute" title="Mute">MUTE</button>
          <button class="sw sw-solo" title="Solo">SOLO</button>
        </div>
      </div>
    `;

    const scribble = el.querySelector('.scribble');
    const paintName = () => {
      const n = ch.name.value ?? ch.id;
      scribble.textContent = n;
      scribble.title = n;
    };
    paintName();
    group.on(ch.name, paintName);

    const fxBtn = el.querySelector('.sw-fx');
    const paintFxCount = () => {
      const count = AddOnLogic.insertedEffects(ch).length;
      fxBtn.textContent = `FX (${count})`;
      fxBtn.dataset.hasFx = String(count > 0);
    };
    paintFxCount();
    group.on(ch.effects, paintFxCount);
    fxBtn.onclick = () => void openFxDrawer(ch);

    // Pan sliders
    const panWrap = el.querySelector('.pan-wrap');
    const panReadout = el.querySelector('.pan-readout');
    const paintPan = () => {
      panReadout.textContent = pans.map((c) => c.display.value ?? '').join(' · ') || 'C';
    };
    for (const c of pans) {
      const s = document.createElement('input');
      s.type = 'range';
      s.min = '0';
      s.max = '1000';
      s.step = '1';
      s.className = 'pan-slider';
      Luna.bindRange(s, c, { bindings: group, onError: report });
      group.on(c.display, paintPan);
      panWrap.append(s);
    }
    paintPan();

    // Fader + dB LED
    const fader = el.querySelector('.fader');
    const dbLed = el.querySelector('.db-led');
    Luna.bindRange(fader, ch.gain, { bindings: group, onError: report });
    const paintDb = () => {
      dbLed.textContent = ch.gain.display.value ?? '0.0';
    };
    paintDb();
    group.on(ch.gain.display, paintDb);

    // Live LUNA-style dB meter: full-height gradient window moved by transforms only
    // (docs/DRAWING.md), LUNA's peak-hold line and clip flag, plus the dB scale ticks.
    const meterEl = el.querySelector('.meter');
    const meterScaleEl = el.querySelector('.meter-scale');
    for (const mark of AddOnLogic.meterScaleMarks()) {
      const tick = document.createElement('span');
      tick.className = 'meter-tick';
      tick.dataset.db = String(mark.db);
      tick.style.top = `${mark.top}%`;
      tick.textContent = mark.label;
      meterScaleEl.append(tick);
    }

    const streams = [];
    const unlit = (level) => `${((1 - Math.min(1, Math.max(0, Number(level) || 0))) * 100).toFixed(1)}%`;
    const drawBar = (s, level) => {
      const off = unlit(level);
      s.i.style.transform = `translateY(${off})`;
      s.u.style.transform = `translateY(-${off})`;
    };
    const drawPeak = (idx, level) => {
      streams[idx].b.style.transform = `translateY(${unlit(level)})`;
    };
    const ensureStreams = (count) => {
      const n = Math.max(1, Math.min(8, Math.round(count) || 1));
      if (streams.length === n) return;
      meterEl.replaceChildren();
      streams.length = 0;
      for (let idx = 0; idx < n; idx++) {
        const s = document.createElement('div');
        s.className = 'stream';
        const i = document.createElement('i');
        const u = document.createElement('u');
        const b = document.createElement('b');
        i.append(u);
        s.append(i, b);
        meterEl.append(s);
        streams.push({ i, u, b });
      }
    };
    ensureStreams(ch.meter ? (ch.meter.numStreams?.value ?? ch.meter.level?.value?.length ?? 1) : 1);
    if (ch.meter) {
      // Meter.onChange passes no arguments: read the meter's props inside each listener.
      group.on(ch.meter, () => {
        const levels = ch.meter.level.value ?? [];
        ensureStreams(ch.meter.numStreams?.value ?? (levels.length || 1));
        for (let idx = 0; idx < streams.length; idx++) drawBar(streams[idx], levels[idx] ?? 0);
      }, { now: true });
      group.on(ch.meter.peak, () => {
        const peaks = ch.meter.peak.value ?? [];
        for (let idx = 0; idx < streams.length; idx++) drawPeak(idx, peaks[idx] ?? 0);
      }, { now: true });
      // LUNA holds the clip flag and the wire cannot reset it, so a click only hides
      // the light until the flags change again.
      group.on(ch.meter.clip, () => {
        meterEl.classList.toggle('clip', (ch.meter.clip.value ?? []).some(Boolean));
      }, { now: true });
      group.on(ch.meter.numStreams, () => {
        ensureStreams(ch.meter.numStreams.value ?? 1);
      });
      meterEl.onclick = () => meterEl.classList.remove('clip');
    }

    // Mute / Solo / Arm / Input Monitor
    const muteBtn = el.querySelector('.sw-mute');
    const soloBtn = el.querySelector('.sw-solo');
    muteBtn.onclick = () => ch.mute.toggle().catch(report);
    soloBtn.onclick = () => ch.solo.toggle().catch(report);
    const paintMS = () => {
      muteBtn.dataset.on = String(ch.mute.on);
      soloBtn.dataset.on = String(ch.solo.on);
    };
    paintMS();
    group.on(ch.mute.real, paintMS);
    group.on(ch.solo.real, paintMS);

    if (row.isTrack) {
      const armBtn = el.querySelector('.sw-arm');
      const monBtn = el.querySelector('.sw-mon');
      armBtn.onclick = () => ch.recordEnabled.set(!(ch.recordEnabled.value === true)).catch(report);
      monBtn.onclick = () => ch.inputMonitor.set(!(ch.inputMonitor.value === true)).catch(report);
      const paintTrackSwitches = () => {
        armBtn.dataset.on = String(ch.recordEnabled.value === true);
        monBtn.dataset.on = String(ch.inputMonitor.value === true);
      };
      paintTrackSwitches();
      group.on(ch.recordEnabled, paintTrackSwitches);
      group.on(ch.inputMonitor, paintTrackSwitches);
    }

    return el;
  }

  async function bindSession() {
    const s = luna.sessions.current();
    if (s && s === builtSession) return;
    builtSession = s;
    currentSession = s;
    selectedFxChannelId = null;
    $('fx-drawer').classList.remove('open');
    page.dispose();
    strips.dispose();
    fxBindings.dispose();
    page = new Luna.Bindings();
    strips = new Luna.Bindings();
    fxBindings = new Luna.Bindings();

    if (!s) {
      $('session-name').textContent = 'No session open';
      $('console-strips').replaceChildren();
      return;
    }

    await s.ready();
    if (s !== builtSession) return;

    $('session-name').textContent = s.name.value ?? s.uid;
    setStatus('ONLINE', 'ok');

    const t = s.transport;
    renderTransport(t);
    page.on(t.location, () => renderTransport(t));
    page.on(t.playing, () => renderTransport(t));
    page.on(t.recordEnabled, () => renderTransport(t));
    page.on(t.looping, () => renderTransport(t));
    page.on(t.tempo, () => renderTransport(t));
    page.on(t.timeSignature, () => renderTransport(t));

    $('btn-rtz').onclick = () => t.returnToZero().catch(report);
    $('btn-stop').onclick = () => t.stop().catch(report);
    $('btn-play').onclick = () => t.play().catch(report);
    $('btn-rec').onclick = () => t.toggleRecord().catch(report);
    $('btn-loop').onclick = () => t.looping.set(!(t.looping.value === true)).catch(report);
    $('btn-disarm-all').onclick = () => AddOnLogic.clearAllArms(s).catch(report);
    $('btn-unmute-all').onclick = () => AddOnLogic.unmuteAll(s).catch(report);

    page.on(s.tracks, () => void strips.whenIdle(renderMixer));
    page.on(s.buses, () => void strips.whenIdle(renderMixer));
    await strips.whenIdle(renderMixer);

    // Drive the left Master Analog VU needles from the master bus meter
    const master = s.buses.items.find((b) => b.isMaster) ?? s.buses.items[0];
    const needleL = $('vu-needle-l');
    const needleR = $('vu-needle-r');
    if (master?.meter && needleL && needleR && !document.body.classList.contains('is-remote')) {
      page.on(master.meter, () => {
        const levels = master.meter.level.value ?? [];
        const l = Math.max(0, Math.min(1, levels[0] ?? 0));
        const r = Math.max(0, Math.min(1, levels[1] ?? l));
        needleL.style.transform = `rotate(${(-42 + l * 84).toFixed(1)}deg)`;
        needleR.style.transform = `rotate(${(-42 + r * 84).toFixed(1)}deg)`;
      });
    }
  }

  await luna.sessions.ready();
  luna.sessions.focused.onChange(() => { void bindSession(); });
  luna.sessions.onChange(() => { void bindSession(); });
  await bindSession();
})();
