export const privateEnv = {
  DATABASE_URL: "postgres://unused",
  KEYCLOAK_CLIENT_SECRET: "test-client-secret",
  STASH_FILE_ACCESS_SECRET: "test-stash-secret"
};

export const publicEnv = {
  PUBLIC_KEYCLOAK_REALM: "test-realm",
  PUBLIC_KEYCLOAK_INTERNAL_URL: "http://keycloak.test",
  PUBLIC_KEYCLOAK_EXTERNAL_URL: "http://keycloak.test",
  PUBLIC_KEYCLOAK_CLIENT_ID: "test-client",
  PUBLIC_STASH_URL: "http://stash.test",
  PUBLIC_GIFT_LIMIT: "3",
  PUBLIC_DEMO_GIFT_LIMIT: "2"
};
