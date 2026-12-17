/** Compose passes raw database fields separately so punctuation in credentials is URI-safe. */
export function resolveDatabaseUrl(env: NodeJS.ProcessEnv): string {
  if (env.DATABASE_URL?.trim()) return env.DATABASE_URL.trim();
  if (env.RELAYWA_DB_HOST === 'postgres') {
    const { RELAYWA_DB_USER: user, RELAYWA_DB_PASSWORD: password, RELAYWA_DB_NAME: database } = env;
    if (!user || !password || !database) throw Error('Missing Compose PostgreSQL credentials');
    return 'postgresql://' + encodeURIComponent(user) + ':' + encodeURIComponent(password) +
      '@postgres:5432/' + encodeURIComponent(database);
  }
  if (env.RELAYWA_DB_HOST) throw Error('Use DATABASE_URL for external databases');
  return '';
}
