import { describe, expect, it } from 'vitest';
import { extractIncludes, resolveArduinoLibraries } from '~/lib/robotics/arduino-libraries';

describe('extractIncludes', () => {
  it('extracts angle-bracket and quoted includes', () => {
    const sketch = `#include <Adafruit_SSD1306.h>\n#include "DHT.h"\n  #  include  <Wire.h>\nvoid setup(){}`;
    expect(extractIncludes(sketch)).toEqual(['Adafruit_SSD1306.h', 'DHT.h', 'Wire.h']);
  });

  it('returns [] when there are no includes', () => {
    expect(extractIncludes('void loop(){}')).toEqual([]);
  });
});

describe('resolveArduinoLibraries', () => {
  it('maps the SSD1306 OLED stack to verified library names', () => {
    const { libraries, unresolved } = resolveArduinoLibraries('#include <Adafruit_SSD1306.h>\n#include <Wire.h>');
    expect(libraries).toContain('Adafruit SSD1306');
    expect(libraries).toContain('Adafruit GFX Library');
    expect(unresolved).toEqual([]);
  });

  it('skips core headers (Wire/SPI/Servo/EEPROM)', () => {
    const { libraries, unresolved } = resolveArduinoLibraries(
      '#include <Wire.h>\n#include <SPI.h>\n#include <Servo.h>\n#include <EEPROM.h>',
    );
    expect(libraries).toEqual([]);
    expect(unresolved).toEqual([]);
  });

  it('dedupes shared dependencies across headers', () => {
    const { libraries } = resolveArduinoLibraries('#include <DHT.h>\n#include <Adafruit_Sensor.h>');
    // Adafruit Unified Sensor appears once despite two headers needing it.
    expect(libraries.filter((l) => l === 'Adafruit Unified Sensor')).toHaveLength(1);
  });

  it('reports unknown non-core headers as unresolved (never guessed)', () => {
    const { libraries, unresolved } = resolveArduinoLibraries('#include <SomeVendorLib.h>');
    expect(libraries).toEqual([]);
    expect(unresolved).toEqual(['SomeVendorLib.h']);
  });

  it('handles a realistic multi-sensor sketch', () => {
    const sketch = `#include <Wire.h>
#include <Adafruit_SSD1306.h>
#include <DHT.h>
#include <Adafruit_NeoPixel.h>
void setup(){}`;
    const { libraries } = resolveArduinoLibraries(sketch);
    expect(libraries).toEqual(
      expect.arrayContaining(['Adafruit SSD1306', 'Adafruit GFX Library', 'DHT sensor library', 'Adafruit NeoPixel']),
    );
  });
});
