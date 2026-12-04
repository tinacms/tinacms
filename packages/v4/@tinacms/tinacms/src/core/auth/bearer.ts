// ADR-023 §4: the session credential travels as `Authorization: Bearer`. The
// scheme is case-insensitive.
const BEARER = /^Bearer\s+(\S+)$/i;

export const bearerTokenOf = (request: Request): string | undefined =>
  BEARER.exec(request.headers.get('authorization') ?? '')?.[1];
