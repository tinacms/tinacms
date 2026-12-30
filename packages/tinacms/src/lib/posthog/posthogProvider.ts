import type { TelemetryMode } from '@tinacms/schema-tools';
import type { PostHog } from 'posthog-js';

export type { TelemetryMode };

let posthogClient: PostHog | null = null;
let isInitialized = false;
let telemetryMode: TelemetryMode = 'anonymous';
let initializationPromise: Promise<PostHog | null> | null = null;

interface PostHogConfigResponse {
  api_key?: string;
  host?: string;
}

const POSTHOG_CONFIG_ENDPOINT =
  'https://identity-v2.tinajs.io/v2/posthog-token';

/**
 * Fetch PostHog configuration from the TinaCloud identity service.
 */
async function fetchPostHogConfig(): Promise<PostHogConfigResponse> {
  try {
    const response = await fetch(POSTHOG_CONFIG_ENDPOINT, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      console.warn(`Failed to fetch PostHog config: ${response.statusText}`);
      return {};
    }

    return await response.json();
  } catch (error) {
    console.warn(
      'Failed to fetch PostHog config:',
      error instanceof Error ? error.message : 'Unknown error'
    );
    return {};
  }
}

/**
 * Get the current telemetry mode.
 */
export function getTelemetryMode(): TelemetryMode {
  return telemetryMode;
}

/**
 * Check if telemetry is enabled (anonymous mode).
 * In anonymous mode, events are captured but without user/project identification.
 */
export function isAnonymousMode(): boolean {
  return telemetryMode === 'anonymous';
}

/**
 * Initialize PostHog client for browser-side analytics.
 * Fetches config from TinaCloud identity service.
 * Call this once at app startup (e.g., in TinaCloudProvider or TinaAdmin).
 *
 * @param mode - The telemetry mode from user config. Defaults to 'anonymous'.
 */
export async function initializePostHog(
  mode: TelemetryMode = 'anonymous'
): Promise<PostHog | null> {
  // Return early if already initialized (either enabled, disabled, or failed)
  // We only initialize once per session - the first call determines the mode
  if (isInitialized) {
    return posthogClient;
  }

  // Return existing promise if initialization is in progress
  if (initializationPromise) {
    return initializationPromise;
  }

  // Store the telemetry mode for use by other functions
  telemetryMode = mode;

  // If telemetry is disabled, mark as initialized but don't set up PostHog
  if (mode === 'disabled') {
    isInitialized = true;
    return null;
  }

  // Skip in dev mode
  if (process.env.TINA_DEV === 'true') {
    isInitialized = true;
    return null;
  }

  initializationPromise = (async () => {
    const config = await fetchPostHogConfig();

    if (!config.api_key) {
      console.warn(
        'PostHog API key not found. PostHog tracking will be disabled.'
      );
      isInitialized = true;
      return null;
    }

    let posthog: PostHog;
    try {
      posthog = (await import('posthog-js')).default;
    } catch (error) {
      if (error instanceof Error) {
        console.warn('Failed to load PostHog:', error.message);
      } else {
        console.warn('Failed to load PostHog:', 'Unknown error');
      }
      isInitialized = true;
      return null;
    }

    posthog.init(config.api_key, {
      api_host: config.host || 'https://us.i.posthog.com',
      persistence: 'localStorage',
      autocapture: false,
      capture_pageview: false,
      disable_session_recording: true,
      disable_compression: true,
    });

    posthogClient = posthog;
    isInitialized = true;

    return posthogClient;
  })();

  return initializationPromise;
}

/**
 * Get the PostHog client instance.
 * Returns null if not initialized.
 */
export function getPostHogClient(): PostHog | null {
  return posthogClient;
}

/**
 * Identify a user in PostHog.
 * Call this after authentication.
 */
export function identifyUser(
  userId: string,
  properties?: Record<string, any>
): void {
  if (posthogClient) {
    posthogClient.identify(userId, properties);
  }
}

/**
 * Reset PostHog identity.
 * Call this on logout.
 */
export function resetPostHog(): void {
  if (posthogClient) {
    posthogClient.reset();
  }
}

/**
 * Capture an event in PostHog.
 */
export function captureEvent(
  event: string,
  properties?: Record<string, any>
): void {
  if (!posthogClient) {
    return;
  }

  try {
    posthogClient.capture(event, {
      ...properties,
      system: 'tinacms/tinacms',
    });
  } catch (error) {
    console.error('Error capturing PostHog event:', error);
  }
}
