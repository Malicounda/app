import { beforeEach, describe, expect, it } from "vitest";
import {
  __resetTrustedClockForTests,
  checkDeviceClockIntegrity,
  getTrustedNowIsoDate,
  getTrustedNowMs,
  syncTrustedClockFromServerTimestamp,
} from "../trustedClock";

describe("trustedClock - Protection anti-falsification de l'horloge appareil", () => {
  beforeEach(() => {
    __resetTrustedClockForTests();
  });

  it("1. Accepte une horloge cohérente avec le serveur", () => {
    const base = Date.parse("2027-01-02T14:00:00Z");
    syncTrustedClockFromServerTimestamp(base, base);
    const res = checkDeviceClockIntegrity(base + 10_000, base + 30_000);
    expect(res.ok).toBe(true);
    expect(res.reason).toBeUndefined();
  });

  it("2. Refuse immédiatement si l'utilisateur recule l'horloge sous la dernière heure serveur connue", () => {
    const serverMs = Date.parse("2027-05-05T12:00:00Z");
    syncTrustedClockFromServerTimestamp(serverMs, serverMs);

    // L'utilisateur recule l'horloge de 3 jours (2 mai au lieu du 5 mai)
    const rolledBackClientMs = Date.parse("2027-05-02T12:00:00Z");
    const res = checkDeviceClockIntegrity(null, rolledBackClientMs);
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("rolled_back");
    expect(res.userMessage).toContain("date et l'heure automatiques");
    // L'horloge de confiance ne recule jamais dans le passé
    expect(getTrustedNowMs(rolledBackClientMs)).toBeGreaterThanOrEqual(serverMs);
    expect(getTrustedNowIsoDate(rolledBackClientMs)).toBe("2027-05-05");
  });

  it("3. Refuse si l'horloge de l'appareil a un décalage important par rapport au serveur", () => {
    const serverMs = Date.parse("2027-01-02T14:00:00Z");
    // Téléphone en avance de 2 heures par rapport au serveur
    const skewedClientMs = serverMs + 2 * 60 * 60 * 1000;
    syncTrustedClockFromServerTimestamp(serverMs, skewedClientMs);

    const res = checkDeviceClockIntegrity(null, skewedClientMs + 5_000);
    expect(res.ok).toBe(false);
    expect(["session_jump", "offset_skew"]).toContain(res.reason);
  });

  it("4. Refuse si le timestamp du fix GPS diverge de plus de 15 minutes de l'horloge système", () => {
    const gpsMs = Date.parse("2027-01-02T14:00:00Z");
    const tamperedDeviceMs = gpsMs - 45 * 60 * 1000; // -45 min
    const res = checkDeviceClockIntegrity(gpsMs, tamperedDeviceMs);
    expect(res.ok).toBe(false);
    expect(res.reason).toBe("gps_skew");
    expect(res.userMessage).toContain("paramètres de votre appareil");
  });
});
