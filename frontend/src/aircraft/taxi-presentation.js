// Shared wording for the desktop assistant and the MSFS toolbar.
export const TAXI_COPY = Object.freeze({
  title: 'Pushback & taxi',
  departureIntro: 'Automatic pushback, then manual taxi.',
  arrivalIntro: 'Choose a stand or gate, then follow the route while taxiing manually.',
  departureHelp: 'The runway determines your pushback direction.',
  startHelp: 'Check the path and release the parking brake before starting.',
  guidanceHelp: 'Follow the taxi route manually.',
  start: 'Start pushback',
  showRoute: 'Show taxi route',
  refreshRoute: 'Refresh taxi route',
  hideRoute: 'Hide taxi route',
  complete: 'Pushback complete. Taxi manually along the route to the runway holding point.',
});

/** Caution for a runway route whose hold is not at the start of the runway, or ''. Matches START_BAND_M in backend/autotaxi/route.ts. */
export function runwayEntryCaution(route) {
  if (!route || route.kind === 'stand') return '';
  const atStart = route.departureEnd !== false && route.startFound !== false;
  if (atStart && !(route.entryM > 60)) return '';
  const where = 'This hold joins the runway about ' + route.entryM + ' m along.';
  if (route.departureEnd === false) return 'No route to the start of runway ' + route.runway + ' from here. ' + where;
  if (route.startFound === false) return 'No holding point found near the start of runway ' + route.runway + '. ' + where;
  return where;
}
