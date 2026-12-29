// The value of the public `generator` meta tag (ADR-033). It holds the major version
// only, never the exact version. Third-party counters read the tag to detect a site
// that uses TinaCMS. Raise the number with each major release.
export const TINA_GENERATOR = 'TinaCMS 4';
