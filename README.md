# Analog Remote (by Homie Hood)

An analog console-style remote control Add On for **Universal Audio LUNA**, designed for both **Desktop** (`window`) and **Mobile / Tablet QR Remote** (`remote`).

## Features

- **Analog Meter Bridge & Transport:** Real-time `BAR | BEAT | TICK` counter, tempo & time signature readout, record tally LED, and tactile `RTZ`, `STOP`, `PLAY`, `REC`, `LOOP`, `UNDO`, `REDO` hardware buttons.
- **Dual Master Analog VU Meters:** Smooth L/R analog VU meters driven by the Master bus.
- **Channel Strips & Filtering:** Search channels by name or type, filter by `All`, `Armed`, or `Muted`, plus one-click `Clear Arms` and `Unmute All` (single undo step). Each strip features recessed Penny & Giles-style faders, pan controls, dB readout, `R` (Record Arm), `I` (Input Monitor), `MUTE`, `SOLO`, and `FX` access.
- **Smart Hardware FX Rack:** Automatically detects inserted plugin types (**Channel Strip**, **Equalizer**, **Dynamics / Compressor**, **Time / Space**, **Tape / Saturation**) and groups parameters into hardware sections with:
  - **Rotary Knobs** (`SSLish` blue knobs for EQ, `Wedge` black pointer knobs for Dynamics/Comp) with touch-friendly vertical drag & double-tap reset.
  - **Tactile Toggle Buttons** for 2-state switches (`Filter`, `Phase`, `In/Bypass`, `Dip/Peak`, `Link`).
  - **Segmented Mode Selectors** for multi-step parameters (`Ratio`, `Select`, `Meter`, `Speed`).
- **Mobile Landscape Support:** Full-screen FX Rack and vertical scrolling support when rotating your phone to landscape.

## How to Use

1. **Install in LUNA:** Download `analog-remote.lunaaddon` from the [Releases](https://github.com/lilrendy/homiehoodanalogremote/releases) page and double-click it to install into LUNA (or install via LUNA Add On Manager).
2. **Open on Desktop:** Open **Analog Remote** from LUNA's Add Ons menu. Click any channel's `FX (n)` button to open its hardware-style FX Rack drawer.
3. **Use on Phone / Tablet (QR Remote):** Click the mobile/remote icon in the LUNA Add On title bar and scan the QR code with your phone on the same Wi-Fi network. Drag knobs up/down to adjust values and double-tap to reset to default.

## Development & Testing

```sh
npm install
npm test                  # Run Vitest unit tests against Luna.MockEngine
npx ua-builder serve      # Local preview at http://localhost:8790/
npx ua-builder install    # Install into LUNA's Add Ons folder
npx ua-builder pack       # Build analog-remote.lunaaddon
```

## Credits

- Rotary knob sprites from [JSAudioKnobs](https://github.com/ColinBD/JSAudioKnobs) (CC0 Public Domain).
