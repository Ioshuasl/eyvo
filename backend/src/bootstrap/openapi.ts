import { openapi } from "../infra/health/openapi.js";
import { authPaths } from "../packages/auth/adapters/auth_openapi.js";
import { glucosePaths } from "../packages/glucose/adapters/glucose_openapi.js";
import { insulinPaths } from "../packages/insulin/adapters/insulin_openapi.js";
import { nutritionPaths } from "../packages/nutrition/adapters/nutrition_openapi.js";
import { userPaths } from "../packages/user/adapters/user_openapi.js";

export const apiDocument = {
  ...openapi,
  paths: {
    ...openapi.paths,
    ...authPaths,
    ...userPaths,
    ...glucosePaths,
    ...insulinPaths,
    ...nutritionPaths,
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      xdripApiSecret: {
        type: "apiKey",
        in: "header",
        name: "api-secret",
        description:
          "SHA-1 (hex) of the source secret, as sent by xDrip+. Ingestion only.",
      },
    },
  },
};
