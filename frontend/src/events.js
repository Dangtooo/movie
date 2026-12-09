// Shared monotonic microsecond event clock. Ordering metadata only, never playback time.
let lastVersion = 0;
export function eventVersion(floor = 0) {
  lastVersion = Math.max(lastVersion + 1, floor + 1, Math.floor((performance.timeOrigin + performance.now()) * 1000));
  return lastVersion;
}
