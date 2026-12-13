import { openapi } from "../infra/health/openapi.js";
import { authPaths } from "../packages/auth/adapters/auth_openapi.js";
import { userPaths } from "../packages/user/adapters/user_openapi.js";

export const apiDocument = {
  ...openapi,
  paths: { ...openapi.paths, ...authPaths, ...userPaths },
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
    },
  },
};
