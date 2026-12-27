/**
 * Robotics simulation — Arduino library resolution for the in-browser compiler.
 *
 * The compile service (hexi.wokwi.com/build) ships the Arduino core plus a base set
 * of libraries, and can install additional ones when the request includes a
 * `libraries.txt` file listing Library Manager names. CRITICAL: an UNKNOWN name
 * fails the whole build ("Library not found"), so we only ever pass names we have
 * VERIFIED resolve. This module maps a sketch's #include headers to those verified
 * names. Pure + framework-free.
 *
 * Every name in HEADER_TO_LIBRARIES was confirmed installable against the service.
 */

/** Headers bundled with the Arduino AVR core — never need a library. */
const CORE_HEADERS = new Set([
  'arduino.h', 'wire.h', 'spi.h', 'eeprom.h', 'softwareserial.h', 'servo.h', 'stepper.h',
  'liquidcrystal.h', 'hardwareserial.h', 'print.h', 'stream.h', 'string.h', 'stdlib.h',
  'stdint.h', 'math.h', 'avr/io.h', 'avr/interrupt.h', 'avr/pgmspace.h', 'avr/sleep.h',
  'avr/wdt.h', 'util/delay.h', 'ctype.h', 'stdio.h', 'time.h',
]);

/**
 * header (lowercased) → verified Arduino Library Manager names (with known deps).
 * Only add a name here after confirming it installs on the compile service.
 */
const HEADER_TO_LIBRARIES: Record<string, string[]> = {
  'adafruit_ssd1306.h': ['Adafruit SSD1306', 'Adafruit GFX Library'],
  'adafruit_gfx.h': ['Adafruit GFX Library'],
  'adafruit_sensor.h': ['Adafruit Unified Sensor'],
  'dht.h': ['DHT sensor library', 'Adafruit Unified Sensor'],
  'dht_u.h': ['DHT sensor library', 'Adafruit Unified Sensor'],
  'liquidcrystal_i2c.h': ['LiquidCrystal I2C'],
  'adafruit_neopixel.h': ['Adafruit NeoPixel'],
  'fastled.h': ['FastLED'],
  'irremote.h': ['IRremote'],
  'irremote.hpp': ['IRremote'],
  'onewire.h': ['OneWire'],
  'dallastemperature.h': ['DallasTemperature', 'OneWire'],
  'rtclib.h': ['RTClib'],
  'keypad.h': ['Keypad'],
  'newping.h': ['NewPing'],
  'mpu6050.h': ['Adafruit MPU6050', 'Adafruit Unified Sensor'],
  'adafruit_mpu6050.h': ['Adafruit MPU6050', 'Adafruit Unified Sensor'],
  'mfrc522.h': ['MFRC522'],
  'adafruit_bme280.h': ['Adafruit BME280 Library', 'Adafruit Unified Sensor'],
};

/** Extract the header names from a sketch's #include directives. */
export function extractIncludes(sketch: string): string[] {
  const out: string[] = [];
  const re = /^\s*#\s*include\s*[<"]([^>"]+)[>"]/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sketch)) !== null) {
    out.push(m[1].trim());
  }
  return out;
}

export interface ResolvedLibraries {
  /** Verified Library Manager names to put in libraries.txt (deduped). */
  libraries: string[];
  /** Non-core headers we couldn't map to a known library (may still be on the service). */
  unresolved: string[];
}

/**
 * Resolve a sketch's includes to verified library names. Core headers are skipped;
 * mapped headers contribute their (verified) library names; unmapped non-core
 * headers are reported as `unresolved` but NOT passed (passing a guess would break
 * the whole build).
 */
export function resolveArduinoLibraries(sketch: string): ResolvedLibraries {
  const includes = extractIncludes(sketch);
  const libraries = new Set<string>();
  const unresolved: string[] = [];

  for (const header of includes) {
    const key = header.toLowerCase();
    if (CORE_HEADERS.has(key)) continue;
    const libs = HEADER_TO_LIBRARIES[key];
    if (libs) {
      for (const l of libs) libraries.add(l);
    } else {
      unresolved.push(header);
    }
  }

  return { libraries: [...libraries], unresolved };
}
