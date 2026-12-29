import { toFiniteNumber } from '../../utils/number.js';

function getAngleFromCandidates(...candidates) {
  for (const candidate of candidates) {
    const value = toFiniteNumber(candidate);
    if (Number.isFinite(value)) return value;
  }
  return null;
}

export function getEventAttitudeDeg(event) {
  if (!event || typeof event !== 'object') return { headingDeg: null, pitchDeg: null, rollDeg: null };

  const headingDeg = getAngleFromCandidates(
    event.hdgTrueDeg,
    event.hdg_true_deg,
    event.hdgDeg,
    event.heading,
    event.headingDeg,
    event.context?.hdgTrueDeg,
    event.context?.hdg_true_deg,
    event.context?.hdgDeg,
    event.context?.heading,
    event.context?.headingDeg,
    event.metrics?.hdg_true_deg,
    event.metrics?.hdgDeg,
    event.metrics?.heading,
    event.metrics?.headingDeg,
  );

  const pitchDeg = getAngleFromCandidates(
    event.pitchDeg,
    event.pitch_deg,
    event.pitch,
    event.context?.pitchDeg,
    event.context?.pitch_deg,
    event.context?.pitch,
    event.metrics?.pitchDeg,
    event.metrics?.pitch_deg,
    event.metrics?.pitch,
  );

  const rollDeg = getAngleFromCandidates(
    event.rollDeg,
    event.roll_deg,
    event.roll,
    event.bankDeg,
    event.bank_deg,
    event.bank,
    event.context?.rollDeg,
    event.context?.roll_deg,
    event.context?.roll,
    event.context?.bankDeg,
    event.context?.bank_deg,
    event.context?.bank,
    event.metrics?.rollDeg,
    event.metrics?.roll_deg,
    event.metrics?.roll,
    event.metrics?.bankDeg,
    event.metrics?.bank_deg,
    event.metrics?.bank,
  );

  return { headingDeg, pitchDeg, rollDeg };
}

export function normalizeTimelineTrackPoints(
  timeline,
  {
    isValidCoord,
    getEventPosition,
    getEventAttitude = getEventAttitudeDeg,
  } = {},
) {
  const rawTrack = Array.isArray(timeline?.track) ? timeline.track : [];
  if (rawTrack.length > 0) {
    return rawTrack
      .map((point) => {
        const lat = toFiniteNumber(point?.lat);
        const lon = toFiniteNumber(point?.lon);
        const pitchDeg = getAngleFromCandidates(point?.pitchDeg, point?.pitch_deg, point?.pitch, point?.attitude?.pitchDeg, point?.attitude?.pitch);
        const rollDeg = getAngleFromCandidates(point?.rollDeg, point?.roll_deg, point?.roll, point?.bankDeg, point?.bank_deg, point?.bank, point?.attitude?.bankDeg, point?.attitude?.rollDeg);
        const altFt = toFiniteNumber(point?.altFt ?? point?.alt_indicated_ft ?? point?.alt_msl_ft ?? point?.alt_ft);
        if (typeof isValidCoord !== 'function' || !isValidCoord(lat, lon)) return null;
        return {
          lat,
          lon,
          timestampMs: toFiniteNumber(point?.timestampMs),
          hdgTrueDeg: toFiniteNumber(point?.hdgTrueDeg),
          pitchDeg,
          rollDeg,
          iasKts: toFiniteNumber(point?.iasKts ?? point?.ias_kts),
          altFt,
          mapAltFt: toFiniteNumber(point?.altPlaneFt ?? point?.alt_plane_ft) ?? altFt,
        };
      })
      .filter(Boolean);
  }

  const rawEvents = Array.isArray(timeline?.events) ? timeline.events : [];
  return rawEvents
    .map((event) => {
      const pos = typeof getEventPosition === 'function' ? getEventPosition(event) : null;
      if (!pos) return null;
      const { headingDeg, pitchDeg, rollDeg } = getEventAttitude(event);
      const altFt = toFiniteNumber(event?.alt_indicated_ft ?? event?.alt_msl_ft ?? event?.alt_ft);
      return {
        lat: pos.lat,
        lon: pos.lon,
        timestampMs: toFiniteNumber(event?.timestampMs),
        hdgTrueDeg: toFiniteNumber(headingDeg),
        pitchDeg: toFiniteNumber(pitchDeg),
        rollDeg: toFiniteNumber(rollDeg),
        iasKts: toFiniteNumber(event?.ias_kts),
        altFt,
        mapAltFt: toFiniteNumber(event?.alt_plane_ft) ?? altFt,
      };
    })
    .filter(Boolean);
}
