// When this server process started (the admin panel uses it to tell when a restart has finished).
export const STARTED_AT = (globalThis.__cbStartedAt ??= new Date().toISOString());
