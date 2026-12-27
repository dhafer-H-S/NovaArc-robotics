/**
 * Robotics simulation — AVR runtime (avr8js).
 *
 * Loads a compiled Arduino program (Intel HEX) into a simulated ATmega328p
 * (Uno/Nano) and runs it in real time. Exposes GPIO pin-state changes and Serial
 * output so the renderer can light LEDs, update displays, etc. This is the same
 * MIT engine Wokwi uses; here it's wired to OUR generated firmware + diagram.
 *
 * Browser-only (uses performance.now + rAF via the caller's loop).
 */
import {
  CPU,
  avrInstruction,
  AVRTimer,
  timer0Config,
  timer1Config,
  timer2Config,
  AVRIOPort,
  portBConfig,
  portCConfig,
  portDConfig,
  AVRUSART,
  usart0Config,
  PinState,
} from 'avr8js';

const FLASH_SIZE = 0x8000; // 32KB (ATmega328p)
const MHZ = 16_000_000; // 16 MHz

/** Arduino Uno/Nano digital pin (0-13) + analog (A0-A5) → AVR port + bit. */
interface PinMap {
  port: 'B' | 'C' | 'D';
  bit: number;
}

// Arduino Uno/Nano pin NAME (matching the normalized diagram: digital pins are
// bare numbers "0".."13", analog "A0".."A5") → AVR port + bit.
// D0-D7 → PORTD 0-7 ; D8-D13 → PORTB 0-5 ; A0-A5 → PORTC 0-5
const ARDUINO_PINS: Record<string, PinMap> = {
  '0': { port: 'D', bit: 0 }, '1': { port: 'D', bit: 1 }, '2': { port: 'D', bit: 2 },
  '3': { port: 'D', bit: 3 }, '4': { port: 'D', bit: 4 }, '5': { port: 'D', bit: 5 },
  '6': { port: 'D', bit: 6 }, '7': { port: 'D', bit: 7 },
  '8': { port: 'B', bit: 0 }, '9': { port: 'B', bit: 1 }, '10': { port: 'B', bit: 2 },
  '11': { port: 'B', bit: 3 }, '12': { port: 'B', bit: 4 }, '13': { port: 'B', bit: 5 },
  A0: { port: 'C', bit: 0 }, A1: { port: 'C', bit: 1 }, A2: { port: 'C', bit: 2 },
  A3: { port: 'C', bit: 3 }, A4: { port: 'C', bit: 4 }, A5: { port: 'C', bit: 5 },
};

export type PinChangeListener = (arduinoPin: string, high: boolean) => void;
export type SerialListener = (text: string) => void;

/** Parse an Intel HEX string into a Uint16Array program image for avr8js. */
export function loadHex(hex: string, target: Uint8Array): void {
  for (const line of hex.split('\n')) {
    if (line[0] !== ':') continue;
    const byteCount = parseInt(line.slice(1, 3), 16);
    const addr = parseInt(line.slice(3, 7), 16);
    const recordType = parseInt(line.slice(7, 9), 16);
    if (recordType !== 0) continue; // only data records
    for (let i = 0; i < byteCount; i++) {
      target[addr + i] = parseInt(line.slice(9 + i * 2, 11 + i * 2), 16);
    }
  }
}

export interface AvrRuntimeOptions {
  hex: string;
  onPinChange?: PinChangeListener;
  onSerial?: SerialListener;
}

export class AvrRuntime {
  readonly cpu: CPU;
  private portB: AVRIOPort;
  private portC: AVRIOPort;
  private portD: AVRIOPort;
  private timers: AVRTimer[];
  private usart: AVRUSART;
  private running = false;
  private prevState: Record<string, boolean> = {};
  private onPinChange?: PinChangeListener;

  constructor(opts: AvrRuntimeOptions) {
    const program = new Uint8Array(FLASH_SIZE);
    loadHex(opts.hex, program);
    // avr8js CPU wants a Uint16Array view of program memory.
    this.cpu = new CPU(new Uint16Array(program.buffer));

    this.portB = new AVRIOPort(this.cpu, portBConfig);
    this.portC = new AVRIOPort(this.cpu, portCConfig);
    this.portD = new AVRIOPort(this.cpu, portDConfig);
    this.timers = [
      new AVRTimer(this.cpu, timer0Config),
      new AVRTimer(this.cpu, timer1Config),
      new AVRTimer(this.cpu, timer2Config),
    ];
    this.usart = new AVRUSART(this.cpu, usart0Config, MHZ);
    this.onPinChange = opts.onPinChange;

    // Serial (Serial.print) → onSerial
    if (opts.onSerial) {
      this.usart.onByteTransmit = (value: number) => {
        opts.onSerial?.(String.fromCharCode(value));
      };
    }

    // GPIO listeners → normalize to Arduino pin names and emit only on change.
    const bind = (port: AVRIOPort, portName: 'B' | 'C' | 'D') => {
      port.addListener(() => {
        for (const [pin, map] of Object.entries(ARDUINO_PINS)) {
          if (map.port !== portName) continue;
          const high = port.pinState(map.bit) === PinState.High;
          if (this.prevState[pin] !== high) {
            this.prevState[pin] = high;
            this.onPinChange?.(pin, high);
          }
        }
      });
    };
    bind(this.portB, 'B');
    bind(this.portC, 'C');
    bind(this.portD, 'D');
  }

  /** Read the current logic level of an Arduino pin (for initial paint). */
  pinIsHigh(arduinoPin: string): boolean {
    const map = ARDUINO_PINS[arduinoPin.toUpperCase()];
    if (!map) return false;
    const port = map.port === 'B' ? this.portB : map.port === 'C' ? this.portC : this.portD;
    return port.pinState(map.bit) === PinState.High;
  }

  start(): void {
    this.running = true;
  }

  stop(): void {
    this.running = false;
  }

  isRunning(): boolean {
    return this.running;
  }

  /**
   * Execute roughly `millis` milliseconds of CPU time. Called from a rAF loop.
   * Returns early if stopped. Guards a cycle budget so a tight loop can't hang.
   */
  runFor(millis: number): void {
    if (!this.running) return;
    const cyclesToRun = this.cpu.cycles + Math.min(millis, 50) * (MHZ / 1000);
    while (this.cpu.cycles < cyclesToRun) {
      avrInstruction(this.cpu);
      this.cpu.tick();
    }
  }
}
