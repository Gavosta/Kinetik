import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface NativePedometerRolloverItem {
  dateYmd: string;
  steps: number;
  elapsedSec: number;
}

export interface NativePedometerState {
  available: boolean;
  sensorType: 'step_counter' | 'step_detector' | 'none';
  enabled: boolean;
  running: boolean;
  serviceAlive?: boolean;
  steps: number;
  elapsedSec: number;
  dailyGoal: number;
  dateYmd: string;
  gaitConfirmed?: boolean;
  pendingSteps?: number;
  rejectedCount?: number;
  inTransit?: boolean;
  transitType?: 'vehicle' | 'bicycle' | 'none';
  batteryOptimizationIgnored?: boolean;
  customStrideM?: number;
  pendingRollovers?: NativePedometerRolloverItem[];
  activityPermissionGranted?: boolean;
  notificationPermissionGranted?: boolean;
  error?: string;
}

export interface NativePedometerConfig {
  dailyGoal?: number;
  heightCm?: number;
  weightKg?: number;
  strideM?: number;
}

export interface KinetikPedometerPlugin {
  getState(): Promise<NativePedometerState>;
  requestPermissions(): Promise<NativePedometerState>;
  start(config?: NativePedometerConfig): Promise<NativePedometerState>;
  resetToday(): Promise<NativePedometerState>;
  restoreToday(payload: {
    dateYmd: string;
    steps: number;
    elapsedSec: number;
    dailyGoal?: number;
    strideM?: number;
  }): Promise<NativePedometerState>;
  clearTransit(): Promise<NativePedometerState>;
  updateConfig(config: NativePedometerConfig): Promise<NativePedometerState>;
  requestIgnoreBatteryOptimizations(): Promise<NativePedometerState>;
  ackRollovers(payload: { dates: string[] }): Promise<NativePedometerState>;
  addListener(
    eventName: 'stepsUpdated',
    listenerFunc: (state: NativePedometerState) => void
  ): Promise<PluginListenerHandle>;
}

const nativePlugin = registerPlugin<KinetikPedometerPlugin>('KinetikPedometer');

export function isNativeAndroidPedometer(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function getNativePedometerPlugin(): KinetikPedometerPlugin | null {
  return isNativeAndroidPedometer() ? nativePlugin : null;
}
