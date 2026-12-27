# NovaArc Robotics

> **From idea to a real, working electronics project — brainstormed, visualized, wired, coded, and simulated in your browser.**

NovaArc Robotics is an AI-guided hardware builder. You describe a physical/DIY idea in plain language — even if you know nothing about electronics — and NovaArc walks you through the entire journey: brainstorming the concept, generating a photorealistic visual of the finished product, choosing the exact electronic components, wiring them correctly, writing downloadable firmware, and running a **live, in-browser circuit simulation** so you can watch it work before you buy a single part.

---

## Table of contents

1. [What it does](#what-it-does)
2. [The build journey (phases)](#the-build-journey-phases)
3. [Screenshots](#screenshots)
4. [Full capability list](#full-capability-list)
5. [Supported hardware](#supported-hardware)
6. [Live simulation engine](#live-simulation-engine)
7. [Firmware & compilation](#firmware--compilation)
8. [Interactive experience](#interactive-experience)
9. [Architecture & data model](#architecture--data-model)
10. [API surface](#api-surface)
11. [Persistence & downloads](#persistence--downloads)
12. [Testing](#testing)

---

## What it does

Traditional electronics prototyping requires you to already know *what* to build, *which* parts to buy, *how* to wire them, and *how* to program them. NovaArc Robotics removes every one of those barriers:

- **You bring an idea.** e.g. *"A desk lamp that turns on automatically when it gets dark."*
- **NovaArc asks smart clarifying questions** (board, behavior, power, experience level) as clickable cards — just like the NovaArc capabilities intake — to perfectly match your need.
- **It generates a product visual** — a photorealistic render of the finished device.
- **It produces a Bill of Materials (BOM)** — every component, quantity, spec, purpose, and estimated cost, exportable to CSV.
- **It designs the wiring** and renders it as a real, interactive breadboard/board diagram.
- **It writes the firmware** — clean, commented, ready-to-flash Arduino code.
- **It compiles and simulates** the circuit live in your browser, including a serial monitor.
- **It explains everything with diagrams** — system-flow and firmware-logic flowcharts rendered inline in the chat.

Every Robotics build is backed by a real NovaArc project, so it reuses the platform's files, assets, downloads, and checkpoint infrastructure.

---

## The build journey (phases)

A build progresses through seven showcased phases, shown as a live timeline at the top of the workspace. Completed phases turn green; the system self-heals phase state so a finished step never appears stuck loading.

| # | Phase | What happens |
|---|-------|--------------|
| 1 | **Intake** | Capture the idea, whether it's from scratch or improving an existing project, and the target board (optional). |
| 2 | **Brainstorm** | The AI interviews you with interactive question cards and proposes an approach. |
| 3 | **Product Visual** | A photorealistic concept image of the finished product is generated. |
| 4 | **Components** | A full Bill of Materials with specs, purpose, quantities, and cost. |
| 5 | **Wiring** | A validated wiring diagram rendered as a real board/breadboard layout. |
| 6 | **Firmware** | Downloadable, commented source code targeting the chosen board. |
| 7 | **Package** | Everything bundled — visual, BOM, wiring, and firmware ready to download. |

---

## Screenshots

### Robotics hub
Your builds at a glance, with a one-click **New build** entry point.

![Robotics hub](screenshots/01-robotics-hub.png)

### New build intake
Describe the idea, choose *from scratch* vs *improve existing*, and optionally pick a board (or let NovaArc choose).

![New build intake](screenshots/02-new-build-intake.png)

### Workspace overview
Chat on the left, a live phase timeline across the top, and the concept visual, wiring, and build summary on the right.

![Workspace overview](screenshots/03-workspace-overview.png)

### Interactive clarifying questions
On the first reply of every new build, NovaArc opens with clickable question cards to analyze your need and match the perfect design.

![Interactive questions](screenshots/04-chat-questions.png)

### Product visual
A photorealistic render of the finished device.

![Product visual](screenshots/05-panel-visual.png)

### Components / Bill of Materials
Every part with spec, purpose, quantity, and price — exportable to CSV with a running cost total.

![Components / BOM](screenshots/05-panel-components.png)

### Live wiring simulation
The wired board renders natively (real Arduino Uno, LDR module, resistor, LED, colored jumper wires) and runs a **live simulation** with a serial monitor. "Open in Wokwi" is available for advanced editing.

![Live wiring simulation](screenshots/05-panel-wiring.png)

### Firmware
Clean, commented, ready-to-flash source with syntax highlighting and a one-click **Download ZIP**.

![Firmware](screenshots/05-panel-firmware.png)

---

## Full capability list

**Guided ideation**
- Natural-language idea intake — no electronics knowledge required.
- "From scratch" or "improve an existing personal project" flows.
- Optional board selection, or "help me choose" for AI-driven selection.
- Automatic platform inference from your description.

**Interactive requirement analysis**
- The AI opens each new build with structured clarifying questions.
- Questions render as **clickable chip cards** (single choice per question) plus a "Send answers" action.
- Answers are formatted into the conversation so the AI can match the perfect design to your need.

**Product visualization**
- Generates a photorealistic concept image of the finished product.
- Stored as a project asset and shown in the Visual panel.

**Bill of Materials (BOM)**
- Itemized components: name, quantity, spec, purpose, and estimated unit cost.
- Running **estimated total** cost.
- **Export CSV** for ordering.

**Wiring design & validation**
- Generates a structured wiring diagram (parts + pin-to-pin connections).
- Pin names are normalized to each board's canonical pins (e.g. Arduino digital pins as bare numbers).
- A validator flags wiring issues before simulation.

**Live in-browser simulation**
- Real board and part rendering via Wokwi custom elements.
- Native AVR execution (ATmega328p @ 16 MHz) for Arduino Uno/Nano/Mega.
- Auto-layout of parts and wires from pin metadata.
- Serial monitor for live output.
- Start/Stop controls and "Open in Wokwi."

**Firmware generation & compilation**
- Clean, heavily commented source targeting the chosen board.
- Cloud compilation to a flashable `.hex`.
- Automatic Arduino library resolution (16+ verified libraries).
- Friendly error surfacing when a library can't be resolved.
- "Ask AI to fix firmware" for one-click repair of compile errors.

**Explanatory diagrams**
- Inline **Mermaid** diagrams rendered directly in the chat:
  - **System flow** (sensor → board → actuator).
  - **Firmware logic** flowcharts.
- Rendered browser-side with a strict security profile.

**Chat modes**
- Multiple build modes (e.g. "Agent — build as we go") selectable per conversation.

**Persistence & continuity**
- Conversations, structured state, firmware, and assets persist across sessions.
- Downloadable ZIP of the firmware; CSV of the BOM.

---

## Supported hardware

Target platforms offered at intake:

| Platform | Simulatable | Notes |
|----------|-------------|-------|
| **Arduino (Uno / Nano / Mega)** | ✅ Yes | Full native AVR simulation (ATmega328p). |
| **ESP32** | ⚙️ Build only | Firmware + wiring; live sim not available. |
| **ESP8266** | ⚙️ Build only | Firmware + wiring; live sim not available. |
| **Raspberry Pi Pico** | ⚙️ Build only | Firmware + wiring; live sim not available. |
| **Raspberry Pi (Linux)** | ⚙️ Build only | Firmware + wiring; live sim not available. |
| **micro:bit** | ⚙️ Build only | Firmware + wiring; live sim not available. |

> Live simulation currently targets the AVR family (Arduino Uno/Nano/Mega). Other boards get full guidance, wiring, and downloadable firmware.

Board and part rendering uses **@wokwi/elements** (~50 board/component custom elements). The AVR core is powered by **avr8js**.

---

## Live simulation engine

The simulator runs entirely in the browser — no backend needed to watch your circuit work:

- **Rendering:** `@wokwi/elements` provides real visual components (boards, LEDs, resistors, sensors) with pin metadata (`pinInfo`).
- **Execution:** `avr8js` runs the compiled `.hex` on a virtual ATmega328p at 16 MHz.
- **I/O bridging:** GPIO pin changes drive the visual elements; USART output streams to the serial monitor.
- **Auto-layout:** parts and jumper wires are positioned automatically from each part's pin coordinates.
- **Controls:** auto-run on load, Start/Stop, and an "Open in Wokwi" handoff.

---

## Firmware & compilation

- **Compilation service:** firmware is compiled to a flashable `.hex` via the Wokwi Hexi build service.
- **Library resolution:** `#include` headers are mapped to verified Arduino libraries and installed at build time. Verified mappings include Adafruit SSD1306, Adafruit GFX, Adafruit Unified Sensor, DHT, LiquidCrystal I2C, NeoPixel, FastLED, IRremote, OneWire, DallasTemperature, RTClib, Keypad, NewPing, MPU6050, MFRC522, and BME280.
- **Caching:** compiled hex is cached by a hash of the sketch + resolved libraries.
- **AVR-safe generation:** firmware is generated against real AVR APIs (no ESP32-only calls), keeping simulations accurate.
- **Self-repair:** compile errors surface a friendly message and an "Ask AI to fix firmware" action.

---

## Interactive experience

- **First message reflects your idea.** Whatever you described or selected at intake becomes the first chat message and is sent automatically, so the build starts immediately.
- **Interactive questions.** The AI's first reply presents clarifying questions as clickable cards, so it can analyze your need and produce the perfect match — no guesswork.
- **Explanatory diagrams.** Replies include inline Mermaid diagrams that explain the system and the firmware logic visually.
- **Live timeline.** A phase timeline shows progress; completed phases stay green and self-heal if state drifts.

---

## Architecture & data model

Robotics is implemented as a first-class NovaArc feature:

- **Backing project.** Each build is backed by a real `projects` row (`kind='robotics'`) so it reuses files, assets, downloads, and checkpoints.
- **Satellite tables** (migration `0036_robotics.sql`) hold structured state:
  - `robotics_projects` — the build, its origin, platform, and current phase.
  - `robotics_components` — the Bill of Materials.
  - `robotics_wiring` — the wiring diagram (parts + connections).
  - `robotics_phases` — per-phase status for the timeline.
- **Phase resolution.** A resolver enforces "furthest-done-wins" so earlier phases are marked done once a later phase completes, and a reconcile step self-heals stuck phases on write.

Key modules (under `app/lib/robotics/`): `types.ts`, `service.ts`, `diagram.ts`, `pin-registry.ts`, `avr-runtime.ts`, `arduino-libraries.ts`, `parse-blocks.ts`, `visuals.ts`. The AI protocol lives in `app/lib/.server/llm/skills/robotics.ts`.

---

## API surface

| Route | Purpose |
|-------|---------|
| `GET /robotics` | Robotics hub — list builds. |
| `GET /robotics/new` | New-build intake form. |
| `GET /robotics/:projectId` | The build workspace. |
| `POST /api/robotics/:projectId/chat` | Streamed AI conversation; parses phase/spec/component/wiring blocks and persists state + firmware. |
| `POST /api/robotics/:projectId/compile` | Compiles firmware to `.hex`, resolving libraries; caches the result. |
| `POST /api/robotics/:projectId/visual` | Generates and stores the product concept image. |
| `GET /api/robotics/:projectId/bom.csv` | Exports the Bill of Materials as CSV. |

---

## Persistence & downloads

- **Conversation** is saved to R2 (`projects/{backingProjectId}/robotics-chat.json`), with live-only interactive question/diagram markup stripped from stored content.
- **Firmware files** are persisted to the project's R2 file store and downloadable as a ZIP.
- **BOM** is exportable as CSV.
- **Concept visual** is stored as a project asset.

---

## Testing

The feature is covered by 51 unit tests across three suites:

- `app/tests/robotics.spec.ts` (23) — types, phase resolution, parsing.
- `app/tests/robotics-sim.spec.ts` (21) — diagram/pin normalization and simulation helpers.
- `app/tests/robotics-libraries.spec.ts` (7) — Arduino library resolution.

---

*Screenshots in this folder were captured from the running NovaArc dev environment against a completed "Auto desk lamp" build (Arduino Uno + LDR + LED).*
