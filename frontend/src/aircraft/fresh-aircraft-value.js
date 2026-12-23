/** A fresh delivery cannot make a cached publication current again. */
export function freshAircraftPublicationTime(state, now = Date.now()) {
  if (state?.sourceStatus !== 'connected' || !Number.isFinite(state.receivedAt)) return null;
  const published = Date.parse(state.updatedAt);
  // Delivery uses the device clock. Both source timestamps use the PC clock.
  const elapsed = now - state.receivedAt;
  const age = now + (state.serverClockOffsetMs ?? 0) - published;
  return elapsed >= 0 && elapsed <= 2000 && age >= -1000 && age <= 2000 ? published : null;
}

export function freshAircraftValue(state, fieldId, now = Date.now()) {
  if (state?.unavailable?.includes(fieldId)) return null;
  const published = freshAircraftPublicationTime(state, now);
  if (published === null) return null;
  const sampled = Date.parse(state.valueUpdatedAt?.[fieldId]);
  const age = now + (state.serverClockOffsetMs ?? 0) - sampled;
  if (!Number.isFinite(age) || sampled > published + 1000 || age < -1000 || age > 2000) return null;
  return state.values?.[fieldId] ?? null;
}
