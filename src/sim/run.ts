import { Shift, type ShiftOptions, type ShiftSnapshot } from './shift.js';

export type {
  TimelineEntry,
  TransportChaos,
  IncidentView,
  ShiftStats as SimulationStats,
} from './shift.js';
export type SimulationOptions = Omit<ShiftOptions, 'onChange'>;
export type SimulationResult = ShiftSnapshot;

/**
 * Runs one scenario end to end on a simulated clock. The result is fully
 * determined by the options, apart from the measured time to explain.
 */
export async function runSimulation(opts: SimulationOptions): Promise<SimulationResult> {
  const shift = new Shift(opts);
  await shift.runToEnd();
  return shift.snapshot();
}
