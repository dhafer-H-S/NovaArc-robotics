/**
 * Wiring-guide helpers (pure, framework-free — safe on client and server).
 *
 * Classifies a connection by what it carries (power / ground / data) from its pin
 * names, and infers the real physical connector/cable to use (XT60 lead, USB-C
 * cable, UART cable, servo signal lead, jumper wire…) so the beginner guide uses
 * correct, build-appropriate language instead of calling everything a "jumper wire".
 */
import type { WiringGuideStep } from './types';

/** Classify a single pin by what it carries. */
export function classifyPin(pin: string): 'power' | 'ground' | 'data' {
  const u = (pin || '').toUpperCase();
  if (/GND|GROUND|\bBAT-\b|\bV-\b|\bVSS\b|\bGND\.\d\b|^[-−]$/.test(u)) return 'ground';
  if (
    /5V|3V3|3\.3V|\bVCC\b|\bVIN\b|\bVDD\b|\bVBAT\b|\bBAT\+?\b|\bV\+\b|\bPWR\d*\b|\bVBUS\b|\bVMOT\b|\bVM\b|XT30|XT60|XT90|\bBEC\b|\d+V_OUT|\bPDB\b|\bPOWER\b|\b12V\b|\b24V\b/.test(
      u,
    )
  )
    return 'power';
  return 'data';
}

/** Classify a whole connection from both endpoints (power/ground win over data). */
export function classifyConnection(fromPin: string, toPin: string): 'power' | 'ground' | 'data' {
  const a = classifyPin(fromPin);
  const b = classifyPin(toPin);
  if (a === 'ground' || b === 'ground') return 'ground';
  if (a === 'power' || b === 'power') return 'power';
  return 'data';
}

/** Infer the physical connector/cable to use for a connection from its pin names. */
export function connectorFor(
  fromPin: string,
  toPin: string,
  kind: 'power' | 'ground' | 'data',
  connectionMap: boolean,
): string {
  const s = `${fromPin} ${toPin}`.toUpperCase();
  if (/XT60/.test(s)) return 'XT60 battery lead';
  if (/XT30/.test(s)) return 'XT30 battery lead';
  if (/XT90/.test(s)) return 'XT90 battery lead';
  if (/USB-?C|TYPE-?C/.test(s)) return 'USB-C cable';
  if (/USB/.test(s)) return 'USB cable';
  if (/\bM\.?2\b|\bNVME\b|KEY-?M|\bPCIE\b|\bSATA\b/.test(s)) return 'M.2 / internal slot';
  if (/HDMI|\bDP\b|DISPLAYPORT/.test(s)) return 'display cable';
  if (/\bCSI\b|MIPI|\bDSI\b|RIBBON/.test(s)) return 'ribbon (CSI) cable';
  if (/\bETH\b|RJ45|ETHERNET/.test(s)) return 'Ethernet cable';
  if (/\bCAN\b|CANH|CANL/.test(s)) return 'CAN cable';
  if (/UART|TELEM|\bTX\b|\bRX\b|\bGPS\d?\b/.test(s)) return 'UART / serial cable';
  if (/\bI2C\b|\bSDA\b|\bSCL\b|QWIIC|STEMMA/.test(s)) return 'I²C (JST) cable';
  if (/\bSPI\b|MOSI|MISO|SCLK|\bCS\b/.test(s)) return 'SPI jumper leads';
  if (/DSHOT|\bMAIN\d\b|SERVO|\bPWM\b|\bSIGNAL\b|\bPPM\b|\bSBUS\b/.test(s)) return 'servo / signal lead';
  if (/\bM[1-8]\b|MOTOR|PHASE/.test(s)) return 'motor lead';
  if (kind === 'power') return connectionMap ? 'power lead' : 'jumper wire (power)';
  if (kind === 'ground') return connectionMap ? 'ground lead' : 'jumper wire (ground)';
  return connectionMap ? 'signal cable' : 'jumper wire';
}

/** A short, plain action verb for the connection, given the connector. */
export function connectAction(connector: string): string {
  if (/cable|lead|ribbon/i.test(connector)) return 'Plug in';
  if (/slot/i.test(connector)) return 'Seat';
  return 'Connect';
}

/** Fill in a step's connector + corrected kind when the model omitted/mis-set them. */
export function enrichStep(step: WiringGuideStep, connectionMap: boolean): WiringGuideStep {
  const kind = step.kind ?? classifyConnection(step.fromPin, step.toPin);
  const connector = step.connector?.trim() || connectorFor(step.fromPin, step.toPin, kind, connectionMap);
  return { ...step, kind, connector };
}
